import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import sharp from 'sharp'
import { fixture, markup } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { Encoder, equalRgba } from '../dist/images.js'
import { cardImage } from './collections.fixture.mjs'
import { screenshot, cover } from './p15.fixture.mjs'

async function setup(t, source) {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/hero.png'
  await f.put(asset, source)
  return async (images = {}, layout = cover) => {
    const encoder = new Encoder(join(f.root, 'cache15'), true)
    const p = configure({ images }).decide({ asset, public: true, kind: 'img', importer: 'Grid.tsx' }).p
    const result = await encoder.optimize(join(f.root, asset), p, layout, false, undefined, true)
    const variants = result.variants ?? []
    return {
      variants,
      widths: variants.map((v) => v.width),
      stats: encoder.stats,
      total: variants.reduce((n, v) => n + v.bytes, 0),
    }
  }
}

test('a profitable compact step preserves the low and wide tiers, their pixels, and all user budgets', async (t) => {
  const source = await screenshot()
  const run = await setup(t, source)
  const real = await run()
  assert.deepEqual(real.widths, [608, 960, 1072])
  assert.equal(real.stats.encoded, 3)
  assert.equal(real.stats.compactVariants, 1)
  assert.equal(real.stats.decodeReuses, 2)
  assert.ok(real.total <= Math.min(source.length / 5, 1024 * 1024))
  const [low, small, wide] = real.variants
  assert.ok(low.bytes + wide.bytes <= 512 * 1024)
  assert.ok((wide.bytes - small.bytes) * 3 * 12 >= small.bytes * 5)
  for (const file of real.variants) {
    const reference = await sharp(source).resize(file.width).ensureAlpha().raw().toBuffer()
    const actual = await sharp(file.path).ensureAlpha().raw().toBuffer()
    assert.ok(equalRgba(reference, actual, false))
  }
  const warm = await run()
  assert.deepEqual(warm.variants, real.variants)
  assert.equal(warm.stats.cached, 3)
  assert.equal(warm.stats.encoded, 0)
  assert.equal(warm.stats.sharedDecodes, 0)
  for (const images of [
    { maxVariantBytes: 512 * 1024 },
    { maxVariantPixels: real.stats.variantPixels - 1 },
    { maxVariants: 2 },
  ]) {
    const limited = await run(images)
    assert.deepEqual(limited.widths, [608, 1072])
    assert.equal(limited.stats.compactVariants, 0)
    assert.equal(limited.stats.encoded, 0)
    assert.ok(limited.total <= 512 * 1024)
  }
  assert.deepEqual((await run({ maxVariantPixels: real.stats.variantPixels })).widths, real.widths)
  assert.deepEqual((await run({ maxVariants: 1 })).widths, [1072])
  assert.deepEqual((await run({ widths: [720] })).widths, [720])
  for (const options of [
    { highDpr: false },
    { responsive: false },
    { maxVariantPixels: 0 },
    { maxVariantBytes: 0 },
  ])
    assert.equal((await run(options)).stats.compactVariants, 0)
})

test('skip the expensive second encode when measured bytes predict a budget overflow', async (t) => {
  const run = await setup(t, await screenshot(1536, 1024, 0.3, 3))
  const cold = await run()
  assert.deepEqual(cold.widths, [608])
  assert.equal(cold.stats.encoded, 1)
  assert.equal(cold.stats.budgetSkips, 1)
  assert.equal(cold.stats.variantPixels, 608 * 405)
  assert.equal((await run()).stats.encoded, 0)
})

test('a flat screenshot does not earn an additional mobile step', async (t) => {
  const run = await setup(t, await screenshot(2400, 1200, 0))
  const result = await run()
  assert.deepEqual(result.widths, [1072])
  assert.equal(result.stats.compactVariants, 0)
  assert.equal(result.stats.compactSkips, 1)
  assert.equal(result.stats.encoded, 1)
})

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' keeps list bindings in order around an excluded item and a cache hit', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const names = ['hero', 'keep', 'next', 'last', 'tail']
    for (const [i, name] of names.entries()) await f.put('public/' + name + '.png', await cardImage(i + 1))
    await f.put('bg.css', '.thumb{width:180px;height:auto}')
    const rows = names.map((name) => ({ src: '/' + name + '.png' }))
    const code = 'const items=' + JSON.stringify(rows)
    if (kind === 'react')
      await f.put(
        'main.tsx',
        `import {createRoot} from 'react-dom/client'
    ${code}
    createRoot(document.getElementById('app')!).render(<>{items.map(row=><img key={row.src} className="thumb" src={row.src}/>)}</>)`,
      )
    else if (kind === 'vue')
      await f.put(
        'App.vue',
        `<script setup>${code}</script><template><img v-for="row in items" class="thumb" :src="row.src"></template>`,
      )
    else
      await f.put(
        'index.html',
        markup +
          '<link rel="stylesheet" href="./bg.css">' +
          rows.map((r) => `<img class="thumb" src="${r.src}">`).join('') +
          '</body></html>',
      )
    const options = { images: {}, exclude: 'public/keep.png' }
    const original = Encoder.prototype.optimize
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const completed = []
    if (kind !== 'html') {
      // Force a later image to finish first. A serial implementation
      // must fail the order assertion, never hang the suite.
      const timer = setTimeout(release, 4000)
      t.after(() => clearTimeout(timer))
      t.mock.method(Encoder.prototype, 'optimize', async function (file, ...args) {
        if (file.endsWith('hero.png')) await gate
        const r = await original.call(this, file, ...args)
        completed.push(file)
        if (file.endsWith('next.png')) release()
        return r
      })
    }
    const r = await f.run(options)
    if (kind !== 'html') {
      const index = (name) => completed.findIndex((x) => x.endsWith(name + '.png'))
      assert.ok(index('next') >= 0 && index('next') < index('hero'))
    }
    assert.equal(r.imageAssets.responsive, 4)
    assert.equal(r.counts.failed ?? 0, 0)
    const coldId = r.buildId
    t.mock.restoreAll()
    const warm = await f.run(options)
    assert.equal(warm.encoded, 0)
    assert.equal(warm.buildId, coldId)
  })
