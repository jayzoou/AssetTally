import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { gated } from './p28.fixture.mjs'
import { fixture } from './fixtures.mjs'
import { cover, screenshot } from './p15.fixture.mjs'
import { configure } from '../dist/config.js'
import { Encoder } from '../dist/images.js'

test('a single small load-gated Vue home image is decoded from its final URL without a global preload', async (t) => {
  const { f, run, js, entry, hero, leaf, make } = await gated(t)
  for (let i = 0; i < 2; i++) {
    const r = await run()
    assert.equal(r.references.filter((x) => x.priority === 'route-decode').length, 1)
    assert.doesNotMatch(await f.read('dist/index.html'), /as="image"/)
    assert.match(await js(), /fetchPriority/)
  }
  for (const settings of [{ priority: false }, { coordinateEntry: false }, { runtimeSources: false }]) {
    assert.equal((await run(settings)).priorityImages, 0)
    assert.doesNotMatch(await js(), /fetchPriority/)
  }
  await run({}, { mode: 'audit' })
  assert.doesNotMatch(await js(), /fetchPriority/)
  for (const route of [
    entry.replace("path:'/'", "path:'/other'"),
    entry.replace('component:Home', 'redirect:"/other",component:Home'),
    entry.replace('import.meta.env.BASE_URL', '"/"'),
  ]) {
    await f.put('main.ts', route)
    assert.equal((await run()).priorityImages, 0)
  }
  await f.put('main.ts', entry)
  for (const attr of ['loading="lazy"', 'decoding="sync"', 'fetchpriority="low"', 'no-assettally']) {
    await f.put('Photo.vue', leaf.replace('<img ', '<img ' + attr + ' '))
    assert.equal((await run()).priorityImages, 0, attr)
  }
  await f.put('Photo.vue', leaf)
  await f.put('HeroSection.vue', hero.replace('<Frame ', '<Frame v-if="false" '))
  assert.equal((await run()).priorityImages, 0)
  await f.put('HeroSection.vue', hero)
  await f.put('public/hero.png', await make(640))
  assert.equal((await run()).priorityImages, 0)
})

test('extra tagged photo widths must save bytes across sampled screens without dropping high DPR', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/card.jpg'
  const src = await sharp(await screenshot(800, 400, 0.25))
    .resize(4200)
    .greyscale()
    .withIccProfile('srgb')
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
    .toBuffer()
  await f.put(asset, src)
  async function run(images = {}) {
    const encoder = new Encoder(join(f.root, 'cache28'), true)
    const p = configure({ images }).decide({ asset, public: true, importer: 'Cards.tsx', kind: 'img' }).p
    const r = await encoder.optimize(join(f.root, asset), p, cover, false, undefined, true)
    return { stats: encoder.stats, widths: r.variants?.map((v) => v.width), items: r.variants }
  }
  const cold = await run()
  assert.deepEqual(cold.widths, [608, 1072])
  assert.equal(cold.stats.encoded, 2)
  assert.equal(cold.stats.marginalSkips, 1)
  for (const v of cold.items) {
    const ref = await sharp(src)
      .resize(v.width)
      .keepIccProfile()
      .webp({ quality: 88, smartSubsample: true })
      .toBuffer()
    assert.deepEqual(
      await sharp(v.path)
        .metadata()
        .then((m) => m.icc),
      (await sharp(src).metadata()).icc,
    )
    assert.deepEqual(await readFile(v.path), ref)
  }
  const warm = await run()
  assert.equal(warm.stats.encoded, 0)
  assert.deepEqual(warm.widths, cold.widths)
  assert.equal((await run({ maxVariants: 2 })).stats.marginalSkips, 0)
})
