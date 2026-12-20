import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { fullMemoryBudget, fixture, sizes } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { Encoder } from '../dist/images.js'
import { configure } from '../dist/config.js'

const policy = configure({}).decide({
  kind: 'img',
  asset: 'public/screen.png',
  public: true,
  importer: 'App.tsx',
}).p
const card = { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true }
const run = (encoder, path, layout = card) => encoder.optimize(path, policy, layout, false, undefined, true)

test('medium cards overlap within the decode budget and match sequential and warm files', async (t) => {
  fullMemoryBudget(t)
  const f = await fixture()
  t.after(f.clean)
  const paths = []
  for (let i = 0; i < 3; i++) {
    const file = 'public/card' + i + '.png'
    await f.put(file, await screenshot(1920, 1080, 0.1 + i * 0.02, 3))
    paths.push(join(f.root, file))
  }
  const cache = join(f.root, 'medium')
  const enc = new Encoder(cache, true)
  const results = await Promise.all(paths.map((p) => run(enc, p)))
  const canOverlap = availableParallelism() >= 4
  assert.equal(enc.stats.mediumCards, canOverlap ? 3 : 0)
  assert.equal(enc.stats.peakPlans, canOverlap ? 3 : 2)
  assert.ok(enc.stats.peakSharedBytes <= 24 * 1024 * 1024)
  assert.ok(enc.stats.peakSurfacePixels <= 20_000_000)
  assert.equal(enc.sharedBytes + enc.surfacePixels, 0)
  await enc.trimCache()
  const warm = new Encoder(cache, true)
  const serial = new Encoder(join(f.root, 'sequential'), false)
  const files = async (r) => Promise.all(r.variants.map((v) => readFile(v.path)))
  for (const [i, path] of paths.entries()) {
    assert.ok(results[i].variants.length)
    assert.deepEqual(await files(results[i]), await files(await run(serial, path)))
    assert.deepEqual(await run(warm, path), results[i])
  }
  assert.equal(warm.stats.encoded, 0)
  assert.equal(warm.stats.codecLoaded, false)
})

test('capped covers, tall or oversized cards never use the new medium slot', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const enc = new Encoder(join(f.root, 'large'), false)
  for (const [id, w, h, layout] of [
    ['cover', 1920, 1080, cover],
    ['tall', 1824, 1148, card],
    ['large', 2048, 1080, card],
  ]) {
    const file = 'public/' + id + '.png'
    await f.put(file, await screenshot(w, h, 0.1, 3))
    const row = await run(enc, join(f.root, file), layout)
    assert.ok(row.variants?.length)
    assert.equal(enc.stats.mediumCards, 0)
  }
})

for (const kind of ['vue', 'react']) {
  test(
    kind + ' cached negative analysis invalidates on a new native collection and tracks its imports',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const vue = kind === 'vue'
      const file = vue ? 'App.vue' : 'main.tsx'
      const opts = { images: { ...sizes, components: false } }
      const head = "import {rows} from './items.js';"
      await f.put('items.js', "export const rows=[{src:'/not-an-image.txt'}]")
      await f.put(
        file,
        vue
          ? '<script setup>const url="/hero.png"</script><template><img :src="url + suffix"></template>'
          : 'export default function App(){return <img src={getUrl()} />}',
      )
      const cold = await f.run(opts)
      const warm = await f.run(opts)
      assert.equal(cold.buildId, warm.buildId)
      assert.ok(warm.moduleAnalysisSkips > cold.moduleAnalysisSkips)
      await f.put(file, headFor(vue, head))
      const before = await f.run(opts)
      assert.equal(before.dataImages.optimized, 0)
      await f.put('items.js', "export const rows=[{src:'/hero.png'}]")
      const changed = await f.run(opts)
      assert.ok(changed.dataImages.optimized > 0)
      assert.equal((await f.run(opts)).buildId, changed.buildId)
      assert.equal((await f.run({ ...opts, cache: false })).buildId, changed.buildId)
    },
  )
}
function headFor(vue, head) {
  return vue
    ? '<script setup>' + head + '</script><template><img v-for="item in rows" :src="item.src"></template>'
    : head + 'export default function App(){return <>{rows.map(item=><img src={item.src} />)}</>}'
}

test('a Vue URL expression does not hide a real collection in the same template', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put(
    'App.vue',
    `<script setup>const rows=[{src:'/hero.png'}]; const host = 'example.test'</script>
 <template><img :src="'https://' + host + '/remote.jpg'"><img v-for="item in rows" :src="item.src"></template>`,
  )
  const result = await f.run()
  assert.equal(result.dataImages.optimized, 1)
  assert.equal((await f.run()).dataImages.optimized, 1)
})

test('HTML cache hits still inspect current markup and per-image opt outs', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const page = (skip) => f.put('index.html', '<html><body><img ' + skip + ' src="/hero.png"></body></html>')
  await page('')
  const first = await f.run()
  assert.equal((await f.run()).encoded, 0)
  await page('no-assettally')
  const ignored = await f.run()
  assert.equal(ignored.counts.ignored, 1)
  assert.match(await f.read('dist/index.html'), /src="\/hero.png"/)
  await page('')
  assert.equal((await f.run()).buildId, first.buildId)
})

test('a dependency beyond the eight-file window is visited once and refreshed on warm builds', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const links = []
  for (let i = 0; i < 12; i++) {
    const name = 'Side' + i
    await f.put(name + '.vue', '<template><span /></template>')
    links.push('import ' + name + " from './" + name + ".vue'")
  }
  await f.put(
    'Leaf.vue',
    '<script setup>defineProps({src:String})</script><template><img :src="src"></template>',
  )
  await f.put(
    'App.vue',
    '<script setup>\n' +
      links.join(';\n') +
      ";\nimport Leaf from './Leaf.vue'</script>" +
      '<template><Leaf src="/hero.png" /></template>',
  )
  const first = await f.run()
  assert.ok(first.componentImages.traced)
  const cached = await f.run()
  assert.equal(cached.buildId, first.buildId)
  assert.ok(cached.vueCacheHits >= 12)
  await f.put(
    'Leaf.vue',
    '<script setup>defineProps({src:String})</script><template><span>{{src}}</span></template>',
  )
  assert.equal((await f.run()).componentImages.traced, 0)
})
