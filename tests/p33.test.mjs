import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { rename, readFile, writeFile, stat, utimes } from 'node:fs/promises'
import { normalizePath } from 'vite'
import { BuildClock } from '../dist/timing.js'
import { fixture, componentFixture, sizes } from './fixtures.mjs'

test('stage clock separates nested and overlapping work, snapshots and repeated outputs', () => {
  let now = 10
  const c = new BuildClock(now, () => now)
  const a = c.enter('transform')
  now = 12
  const b = c.enter('transform')
  now = 13
  const d = c.enter('imageRequests')
  now = 14
  assert.equal(c.snapshot().pending, 3)
  now = 15
  a()
  a()
  c.next('modules')
  now = 16
  b()
  now = 18
  d()
  now = 19
  c.next('output')
  now = 20
  c.next('report')
  now = 22
  c.next('output')
  now = 25
  const r = c.snapshot()
  assert.equal(r.elapsedMs, 15)
  assert.deepEqual(r.phases, { setup: 5, modules: 4, output: 4, report: 2 })
  assert.deepEqual(r.stages.transform, { calls: 2, peak: 2, totalMs: 9, wallMs: 6 })
  assert.equal(r.stages.imageRequests.wallMs, 5)
  assert.equal(r.trackedWallMs, 8)
  assert.equal(r.overlappingMs, 4)
  assert.equal(r.pending, 0)
})

test('rejected timed operations keep receiver, error and release their spans', async () => {
  let now = 0
  const c = new BuildClock(0, () => now)
  const error = new Error('rejected')
  const o = {
    name: 'test',
    run: c.wrap('imageRequests', async function (n) {
      assert.equal(this.name, 'test')
      now += n
      throw error
    }),
  }
  await assert.rejects(o.run(3), (e) => e === error)
  const r = c.snapshot()
  assert.equal(r.pending, 0)
  assert.equal(r.trackedWallMs, 3)
})

function check(report) {
  const t = report.timings
  assert.ok(t.elapsedMs > 0)
  assert.equal(t.pending, 0)
  assert.ok(Math.abs(Object.values(t.phases).reduce((a, b) => a + b, 0) - t.elapsedMs) < 0.001)
  assert.ok(t.trackedWallMs <= t.elapsedMs + 0.001)
  assert.ok(t.overlappingMs <= t.trackedWallMs + 0.001)
  for (const s of Object.values(t.stages)) {
    assert.ok(s.totalMs >= s.wallMs - 0.001)
    assert.ok(s.wallMs <= t.trackedWallMs + 0.001)
    assert.ok(s.calls >= s.peak && s.peak > 0)
  }
}

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' detailed attribution does not alter output or leak across builds', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const first = await f.run()
    const warm = await f.run()
    check(first)
    check(warm)
    assert.equal(warm.buildId, first.buildId)
    assert.ok(first.timings.stages.imageRequests.calls > 0)
    assert.equal(warm.encoded, 0)
    const uncached = await f.run({ cache: false })
    assert.equal(uncached.projectCache, undefined)
    assert.equal(uncached.buildId, first.buildId)
  })

for (const kind of ['vue', 'react'])
  test(kind + ' reuses only inert native sites and checks actual transformed source', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const vue = kind === 'vue'
    const file = vue ? 'App.vue' : 'main.tsx'
    const code = vue
      ? '<script setup>const remote=()=>"/hero.png"</script><template>\n<img :src="remote()"><img src="https://example.org/private.jpg"></template>'
      : 'const remote=()=>"/hero.png"; export default function App(){return <div>\n<img src={remote()} /></div>}'
    const active = vue
      ? '<template><img src="/hero.png"></template>'
      : 'export default function App(){return <img src="/hero.png" />}'
    await f.put(file, code)
    await f.put('bg.css', '')
    const opts = { images: { ...sizes, components: false } }
    const run = (extra = {}) => f.run(opts, { cacheDir: 'cache', ...extra })
    const first = await run()
    const warm = await run()
    assert.ok(warm.projectCache.nativeHits > 0)
    assert.ok(warm.projectCache.skippedSites > 0)
    assert.deepEqual(warm.references, first.references)
    assert.equal(warm.buildId, first.buildId)
    const index = join(f.root, 'cache/assettally/analysis-v1.json')
    assert.ok(!(await readFile(index, 'utf8')).includes('example.org/private'))
    const target = normalizePath(join(f.root, file))
    let rewrites = 0
    const rewritten = await run({
      plugins: [
        {
          name: 'rewrite',
          enforce: 'pre',
          transform(c, id) {
            if (id !== target) return
            rewrites++
            return active
          },
        },
        ...f.plugins(),
        (await import('../dist/index.js')).default({ ...opts, report: 'detailed' }),
      ],
    })
    assert.equal(rewrites, 1)
    assert.ok(
      rewritten.references.some((row) => row.asset === 'public/hero.png' && row.status === 'optimized'),
    )
    await writeFile(index, 'truncated')
    assert.equal((await run()).projectCache.nativeHits, 0)
    assert.ok((await run()).projectCache.nativeHits > 0)
    assert.equal((await run({ mode: 'other' })).projectCache.nativeHits, 0)
  })

test('direct preflight uses current directory membership and content even when size and mtime match', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.orig'))
  await f.put('bg.css', '')
  await f.put('App.vue', '<template><img src="/hero.png"></template>')
  for (let i = 0; i < 16; i++) await f.put('Label' + i + '.vue', '<template>label</template>')
  await f.put('api.ts', 'const data=fetch("/data.text")')
  const first = await f.run({ images: {} })
  assert.equal(first.buildTier, 'direct')
  const warm = await f.run({ images: {} })
  assert.ok(warm.projectCache.preflightHits >= 16)
  const path = join(f.root, 'api.ts'),
    time = await stat(path)
  await f.put('api.ts', 'const data=fetch("/data.json")')
  await utimes(path, time.atime, time.mtime)
  const changed = await f.run({ images: {} })
  assert.equal(changed.buildTier, 'graph')
  assert.ok(changed.projectCache.changed > 0)
  await rename(path, path + '.off')
  assert.equal((await f.run({ images: {} })).buildTier, 'direct')
  await f.put(
    'Added.vue',
    '<script setup>defineProps({src:String})</script><template><img :src="src"></template>',
  )
  assert.equal((await f.run({ images: {} })).buildTier, 'graph')
})

test('unchanged Vue parent cannot hide a child change or an alias remap', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await componentFixture(f, 'vue')
  const original = await f.read('Card.vue')
  await f.put('Alias.vue', original)
  await f.put('App.vue', (await f.read('App.vue')).replace('./Card.vue', '@/card'))
  const run = (name) => f.run({}, { resolve: { alias: { '@/card': join(f.root, name) } } })
  const first = await run('Card.vue')
  assert.ok(first.componentImages.traced > 0)
  const warm = await run('Card.vue')
  assert.ok(warm.projectCache.graphHits >= 2)
  await f.put('Alias.vue', '<template><span>text</span></template>')
  assert.equal((await run('Alias.vue')).componentImages.traced, 0)
  await f.put('Card.vue', '<template><div>new</div></template>')
  const changed = await run('Card.vue')
  assert.equal(changed.componentImages.traced, 0)
  assert.ok(changed.projectCache.changed > 0)
})
