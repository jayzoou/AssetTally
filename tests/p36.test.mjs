import test from 'node:test'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { mkdir, rename, stat, utimes, writeFile, readFile } from 'node:fs/promises'
import { fixture, markup } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { Encoder, resourceBudget } from '../dist/images.js'
import { componentPreflight } from '../dist/cost.js'
import { configure } from '../dist/config.js'
import assetTally from '../dist/index.js'

const mib = 1024 ** 2
test('unknown and constrained memory have explicit admission boundaries', () => {
  const normal = { pixels: 20000000, bytes: 24 * mib, plans: 3, large: 2 }
  const low = { pixels: 10000000, bytes: 12 * mib, plans: 2, large: 1 }
  assert.deepEqual(resourceBudget(0, 0), normal)
  assert.deepEqual(resourceBudget(512 * mib, 1024 * mib + 1), normal)
  assert.deepEqual(resourceBudget(512 * mib - 1, 0), low)
  assert.deepEqual(resourceBudget(1500 * mib, 1024 * mib), low)
})
test('low memory keeps one large permit, releases failures and yields identical candidates', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const policy = configure({}).decide({
    kind: 'img',
    importer: 'App.tsx',
    asset: 'public/a.png',
    public: true,
  }).p
  const inputs = []
  for (let i = 0; i < 3; i++) {
    const path = join(f.root, 'public', i + '.png')
    await writeFile(path, i === 1 ? Buffer.alloc(81920) : await screenshot(2200, 1100, 0.12 + i / 100))
    inputs.push(path)
  }
  const limited = t.mock.method(process, 'availableMemory', () => 128 * mib)
  const enc = new Encoder(join(f.root, 'limited'), true)
  limited.mock.restore()
  await enc.coordinate()
  assert.equal(enc.stats.limitedMemory, true)
  assert.equal(enc.canSpeculate(), false)
  const run = (e, path) => e.optimize(path, policy, cover, false, undefined, true)
  const rows = await Promise.allSettled(inputs.map((path) => run(enc, path)))
  assert.deepEqual(
    rows.map((r) => r.status),
    ['fulfilled', 'rejected', 'fulfilled'],
  )
  assert.equal(enc.stats.imageWorker, false)
  assert.ok(enc.stats.peakPlans <= 2 && enc.stats.peakSharedBytes <= 12 * mib)
  assert.equal(
    enc.active + enc.large + enc.sharedBytes + enc.surfacePixels + enc.waiting.length + enc.queue.length,
    0,
  )
  const serial = new Encoder(join(f.root, 'serial'), false)
  for (const i of [0, 2]) {
    const expected = await run(serial, inputs[i])
    const pixels = (r) => Promise.all(r.variants.map((v) => readFile(v.path)))
    assert.ok(expected.variants.length)
    assert.deepEqual(await pixels(rows[i].value), await pixels(expected))
  }
})
async function mapped(t) {
  const f = await fixture('react')
  t.after(f.clean)
  await mkdir(join(f.root, 'node_modules/tailwindcss'), { recursive: true })
  await f.put(
    'node_modules/tailwindcss/package.json',
    JSON.stringify({ name: 'tailwindcss', main: 'index.css', style: 'index.css' }),
  )
  await f.put(
    'node_modules/tailwindcss/index.css',
    '*{box-sizing:border-box}body{margin:0}.w-full{width:100%}.p-8{padding:2rem}.pl-4{padding-left:1rem}.object-cover{object-fit:cover}.max-h-80{max-height:20rem}',
  )
  await f.put('bg.css', '@import "tailwindcss";')
  const cards = {}
  for (let i = 0; i < 4; i++) {
    cards['c' + i] = { photo: '/c' + i + '.png' }
    await f.put('public/c' + i + '.png', await screenshot(1520, 800, 0.11 + 0.01 * i))
  }
  await f.put(
    'index.html',
    markup +
      '<div id="app" class="w-full md:w-3/4"></div><script type="module" src="/main.tsx"></script></body></html>',
  )
  await f.put('items.ts', 'export const cards=' + JSON.stringify(cards))
  await f.put(
    'main.tsx',
    `import {createRoot} from 'react-dom/client'
       import './bg.css'
       import Grid from './Grid'
       import {cards} from './items'
       createRoot(document.getElementById('app')!).render(<div className="flex flex-col p-8"><Grid items={cards}/></div>)`,
  )
  await f.put(
    'Grid.tsx',
    `export default function Grid({items}){return <div className="w-full">{Object.entries(items).map(([key,row])=>
      <div key={key} className="pl-4">{row.photo&&<img src={row.photo} className="w-full max-h-80 object-cover hover:scale-[1.02]"/>}</div>)}</div>}`,
  )

  return f
}
test('native React covers start during the cold graph and rejoin live image plans', async (t) => {
  const f = await mapped(t)
  const run = (options = {}) => f.run({ images: {}, ...options })
  const cold = await run()
  const eligible = availableParallelism() >= 4 && !cold.limitedMemory
  assert.equal(cold.earlyCovers, eligible ? 4 : 0)
  assert.equal(cold.imageWorker, eligible)
  assert.equal(cold.workerFallbacks, 0)
  assert.equal(cold.timings.pending, 0)
  assert.ok(cold.reusedPlans >= cold.earlyCovers)
  assert.equal(cold.dataImages.responsive, 4)
  const warm = await run()
  assert.equal(warm.buildId, cold.buildId)
  assert.equal(warm.earlyCovers + warm.encoded, 0)
  assert.equal(warm.imageWorker, false)
  const direct = await run({ cache: false })
  assert.equal(direct.earlyCovers, 0)
  assert.equal(direct.buildId, cold.buildId)
  const path = join(f.root, 'public/c0.png')
  const saved = await stat(path)
  await writeFile(path, await screenshot(1520, 800, 0.2))
  await utimes(path, saved.atime, saved.mtime)
  const next = await run()
  assert.notEqual(next.buildId, cold.buildId)
  assert.ok(next.encoded > 0 && next.cached > 0)
})
test('cold React cover probe respects opt-outs, explicit tuning and excluded files', async (t) => {
  const f = await mapped(t)
  const code = await f.read('Grid.tsx')
  for (const [index, settings] of [
    { exclude: 'public/c0.png' },
    { images: { widths: [480], sizes: '240px' } },
    { mode: 'audit' },
    {},
  ].entries()) {
    if (index === 3) await f.put('Grid.tsx', code.replace('<img ', '<img no-assettally="all" '))
    const result = await f.run({ images: {}, ...settings }, { cacheDir: 'node_modules/cold' + index })
    assert.equal(result.earlyCovers, 0)
    assert.equal(result.imageWorker, false)
    if (index === 3 || index === 2) assert.equal(result.encoded, 0)
  }
})
test('batched preflight handles mixed files and newly eligible local consumers', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const cfg = {
    root: f.root,
    publicDir: join(f.root, 'public'),
    build: { outDir: 'dist' },
    cacheDir: join(f.root, 'cache'),
  }
  await rename(join(f.root, 'source.png'), join(f.root, 'source.orig'))
  await rename(join(f.root, 'public/hero.png'), join(f.root, 'public/hero.orig'))
  for (let i = 0; i < 20; i++) await f.put('public/tiny' + i + '.png', Buffer.alloc(90))
  assert.equal(await componentPreflight(cfg, 100), 'below-floor')
  await f.put('public/tiny19.png', Buffer.alloc(100))
  assert.equal(await componentPreflight(cfg, 100), undefined)
  await f.put('public/tiny19.png', Buffer.alloc(99))
  assert.equal(await componentPreflight(cfg, 100), 'below-floor')
  for (let i = 20; i < 25; i++) await f.put('public/tiny' + i + '.png', Buffer.alloc(90))
  assert.equal(await componentPreflight(cfg, 100), undefined)
})
test('routed direct Vue rechecks changed source and prior plugin transforms', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.orig'))
  await f.put('bg.css', '')
  await f.put('main.ts', 'const router=true;' + (await f.read('main.ts')))
  for (let i = 0; i < 16; i++) await f.put('View' + i + '.vue', '<template>title</template>')
  await f.put('App.vue', '<template><Label title="label"/></template>')
  const run = () => f.run({ images: {} })
  const cold = await run()
  assert.equal(cold.buildTier, 'direct')
  assert.ok(cold.routedSkips > 0)
  const extra = {
    name: 'rewrite',
    enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/App.vue')) return '<template><img src="/hero.png" width="180"></template>'
    },
  }
  const live = await f.run({}, { plugins: [extra, assetTally({ report: 'detailed' }), ...f.plugins()] })
  assert.equal(live.counts.optimized, 1)
  assert.equal((await run()).buildId, cold.buildId)
})
for (const kind of ['html', 'vue', 'react'])
  test(kind + ' warm candidate checks detect same-size corruption without relying on mtime', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const run = () => f.run({}, { cacheDir: 'cache' })
    const a = await run()
    const item = a.optimizedFiles[0]
    const file = join(
      f.root,
      'cache/assettally',
      item.path.split('/').at(-1).slice(0, 64) + '.' + item.path.split('.').at(-1),
    )
    const info = await stat(file)
    const original = await readFile(file)
    await writeFile(file, Buffer.alloc(info.size))
    await utimes(file, info.atime, info.mtime)
    const b = await run()
    assert.ok(b.encoded > 0)
    assert.equal(b.buildId, a.buildId)
    assert.deepEqual(await readFile(file), original)
    assert.equal((await run()).encoded, 0)
  })
