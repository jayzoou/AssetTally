import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { configure } from '../dist/config.js'
import { smallPlan, minimumBytes } from '../dist/threshold.js'
import { fixture, markup, smallFixture, smallPng } from './fixtures.mjs'

const policy = (images = {}) =>
  configure({ images }).decide({ importer: 'index.html', asset: 'source.png', kind: 'img', public: false }).p

test('smart default, exact byte overrides and invalid thresholds', () => {
  assert.equal(policy().minBytes, 'auto')
  assert.equal(minimumBytes(policy()), 8192)
  for (const minBytes of [0, 1, 8192, 65536]) assert.equal(minimumBytes(policy({ minBytes })), minBytes)
  for (const minBytes of ['8k', 'smart', '65536', null, undefined, false, 1.2, -1, NaN])
    assert.throws(() => policy({ minBytes }), /images.minBytes/)
})

test('mobile estimates use the first matching condition, cap, slots or container geometry', () => {
  const plan = (sizes, layout) => smallPlan(policy(), layout, sizes, 20000, 256, 256, true, false)
  for (const [sizes, display] of [
    ['48px', 48],
    ['12vw', 50],
    ['(min-width: 700px) 120px, min(80px, 100vw)', 80],
    ['(max-width: 420px) 36px, 90px', 36],
  ]) {
    const p = plan(sizes)
    assert.equal(p.displayWidth, display)
    assert.equal(p.targetWidth, display * (display <= 51 ? 3 : 2))
    assert.equal(
      smallPlan(policy({ highDpr: false }), undefined, sizes, 20000, 256, 256, true, false).targetWidth,
      display * 2,
    )
    assert.equal(p.reason, 'resize')
  }
  assert.equal(plan('100vw', { geometry: { mobileWidth: 67 } }).targetWidth, 134)
  assert.equal(plan('calc(50vw - 8px)', { slots: [86, 170] }).targetWidth, 172)
  for (const s of [undefined, '(min-width:40em) 300px, 36px', 'calc(10vw + 20px)', 'var(--size)'])
    assert.equal(plan(s).reason, 'unknown-layout')
  assert.equal(plan('128px').reason, 'insufficient-margin')
  assert.equal(plan('112px').reason, 'low-estimate')
  assert.equal(
    smallPlan(policy(), undefined, undefined, 40000, 2048, 2048, false, true).reason,
    'unknown-layout',
  )
})

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' smart selection preserves 2x originals and only emits one useful width', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await smallFixture(f, kind)
    const result = await f.run({ images: {} })
    const large = result.references.find((r) => r.asset === 'source.png')
    const small = result.references.find((r) => r.asset === 'public/other.png')
    assert.equal(large.status, 'optimized')
    assert.deepEqual(large.widths, [96])
    assert.equal(large.threshold.reason, 'resize')
    assert.equal(large.threshold.displayWidth, 48)
    assert.ok(large.originalBytes - large.variantsBytes >= large.threshold.requiredSavingsBytes)
    assert.equal(large.replacementBytes, undefined)
    assert.equal(small.status, 'small')
    assert.equal(small.threshold.reason, 'insufficient-margin')
    assert.equal(result.variants, 1)
    assert.equal(result.encoded, 2)
    if (kind === 'html') assert.doesNotMatch(await f.read('dist/index.html'), /<script/)
    else {
      assert.equal(result.dataImages.responsive, 1)
      assert.equal(result.componentImages.responsive, 1)
    }
    const warm = await f.run({ images: { minBytes: 'auto' } })
    assert.equal(warm.encoded, 0)
    assert.equal(warm.cached, 2)
    assert.equal(warm.buildId, result.buildId)
    const high = await f.run({ images: { minBytes: 65536 } })
    assert.equal(high.variants, 0)
    assert.equal(high.encoded, 0)
    const low = await f.run({ images: { minBytes: 8192 } })
    assert.ok(low.variants >= 3)
    assert.deepEqual(low.references.find((r) => r.asset === 'public/other.png').widths, [48])
    assert.ok(low.references.every((r) => !r.threshold))
  })

test('smart plans respect explicit sizes, budgets, disables and the post-encode check', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await smallFixture(f, 'html')
  const last = async (images) => (await f.run({ images })).references.find((r) => r.asset === 'source.png')
  const r = await last({ widths: [60, 96], sizes: '60px', maxVariants: 1, webp: false })
  assert.deepEqual(r.widths, [60])
  assert.equal(r.variants[0].format, 'png')
  assert.equal(r.threshold.reason, 'configured-widths')
  assert.deepEqual((await last({ autoSizes: false, sizes: '60px' })).widths, [120])
  for (const images of [
    { strategy: 'lossless' },
    { responsive: false },
    { autoSizes: false },
    { widths: [250] },
    { minSavingsPercent: 100 },
    { minSavingsBytes: 65536 },
  ]) {
    assert.ok(!(await last(images)).sizes)
  }
  const rejected = await last({ minSavingsBytes: 45000 })
  assert.equal(rejected.threshold.reason, 'resize')
  assert.equal(rejected.status, 'no-benefit')
  assert.ok(!rejected.sizes)
  assert.equal((await last({})).status, 'optimized')
})

test('no layout only permits profitable same-width work, and ignored or tiny assets need no trial', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const png = await sharp({ create: { width: 120, height: 120, channels: 3, background: 'black' } })
    .png({ compressionLevel: 0 })
    .toBuffer()
  await f.put('source.png', png)
  await f.put('public/small.png', await smallPng(48))
  await f.put(
    'index.html',
    markup +
      '<img src="./source.png"><img src="/small.png"><img src="/hero.png" no-assettally></body></html>',
  )
  const report = await f.run({ images: {} })
  const [full, tiny, ignored] = report.references
  assert.equal(full.threshold.reason, 'same-width')
  assert.ok(full.replacementBytes < png.length - 8192)
  assert.equal(full.sizes, undefined)
  assert.equal(tiny.threshold.reason, 'below-floor')
  assert.equal(ignored.status, 'ignored')
  assert.equal(report.variants, 0)
  assert.equal(
    (await f.run({ images: {}, rules: [{ name: 'skip', match: { asset: 'source.png' }, ignore: true }] }))
      .encoded,
    0,
  )
})

test('the 64 KiB boundary retains the standard ladder and numeric behavior', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const png = await smallPng(192)
  await f.put('index.html', markup + '<img src="./source.png" style="width:48px;height:auto"></body></html>')
  for (const bytes of [8191, 8192, 65535, 65536]) {
    const base = bytes < 10000 ? await smallPng(64) : png
    await f.put('source.png', Buffer.concat([base, Buffer.alloc(bytes - base.length)]))
    const row = (await f.run({ images: {} })).references[0]
    assert.equal(row.originalBytes, bytes)
    if (bytes === 8191) assert.equal(row.threshold.reason, 'below-floor')
    if (bytes === 8192) assert.ok(row.dimensions)
    if (bytes === 65535) assert.deepEqual(row.widths, [96])
    if (bytes === 65536) {
      assert.equal(row.threshold, undefined)
      const fixed = (await f.run({ images: { minBytes: 65536 } })).references[0]
      assert.deepEqual(row.widths, fixed.widths)
      assert.ok(row.widths.length > 1)
    }
  }
})

test('same URL is evaluated per use and changing CSS does not reuse stale eligibility', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('source.png', await smallPng(128))
  await f.put(
    'index.html',
    markup +
      '<link rel="stylesheet" href="./bg.css"><img src="./source.png" class="thumb"><img src="./source.png" class="detail"><img class="thumb" src="./source.png" no-assettally="responsive"><img src="./source.png" sizes="40px" srcset="/other.png 40w" class="thumb"></body></html>',
  )
  await f.put('public/other.png', await smallPng(40))
  await f.put('bg.css', '.thumb{width:40px;height:auto}.detail{width:80px;height:auto}')
  const first = await f.run({ images: {} })
  assert.equal(first.variants, 1)
  assert.deepEqual(first.references[0].widths, [80])
  assert.equal(first.references[1].threshold.reason, 'insufficient-margin')
  assert.equal(first.references[2].sizes, undefined)
  assert.match(await f.read('dist/index.html'), /sizes="40px" srcset="\/other.png 40w"/)
  await f.put('bg.css', '.thumb,.detail{width:128px;height:auto}')
  const second = await f.run({ images: {} })
  assert.equal(second.variants, 0)
  assert.equal(second.encoded, 0)
  assert.equal(second.cached, 0)
  assert.ok(!second.optimizedFiles.length)
})

for (const kind of ['react', 'vue'])
  test(kind + ' rejected shared records never receive metadata or a new URL', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await smallFixture(f, kind)
    const rejected = await f.run({ images: { minSavingsBytes: 45000 } })
    const source = rejected.references.find((r) => r.asset === 'source.png')
    assert.equal(source.status, 'no-benefit')
    assert.equal(source.threshold.reason, 'resize')
    assert.equal(rejected.variants, 0)
    assert.equal(rejected.componentImages.responsive, 0)
    assert.deepEqual(rejected.optimizedFiles, [])
    const disabled = await f.run({ images: { componentResponsive: false } })
    assert.equal(disabled.variants, 0)
    assert.equal(disabled.encoded, 0)
    assert.equal(disabled.buildId, rejected.buildId)
  })
