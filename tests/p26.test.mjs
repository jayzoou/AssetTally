import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { configure } from '../dist/config.js'
import { Encoder, equalRgba } from '../dist/images.js'
import { fullMemoryBudget, fixture, sizes, markup, backgroundFixture } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { responsiveFixture } from './p12.fixture.mjs'

const asset = 'public/hero.png'
const square = {
  source: 'component',
  basis: 'container-bound',
  slots: [98, 118, 158],
  sizes: '(max-width: 575px) 98px, 158px',
  reserve: false,
}
const policy = (images = {}) =>
  configure({ images }).decide({ asset, public: true, kind: 'img', importer: 'Card.vue' }).p
const bytes = (r) => (r.full?.bytes ?? 0) + (r.variants ?? []).reduce((n, x) => n + x.bytes, 0)
async function runner(t, source) {
  const f = await fixture()
  t.after(f.clean)
  await f.put(asset, source)
  return async (images = {}, layout = square, copied = true) => {
    const enc = new Encoder(join(f.root, 'cache26'), true)
    const result = await enc.optimize(join(f.root, asset), policy(images), layout, false, undefined, copied)
    return { result, stats: enc.stats }
  }
}

test('copied-public budget validates strictly, zero skips codecs, imports and manual ladders stay independent', async (t) => {
  for (const value of [-1, 1.25, true, '1', 'off', null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => policy({ maxPublicBytes: value }), /maxPublicBytes/)
  }
  const run = await runner(t, await screenshot(512, 512))
  const off = await run({ maxPublicBytes: 0 })
  assert.equal(off.stats.codecLoaded, false)
  assert.equal(off.stats.publicBudgetSkips, 1)
  assert.equal(bytes(off.result), 0)
  const local = await run({ maxPublicBytes: 0 }, square, false)
  assert.ok(bytes(local.result) > 0)
  assert.equal(local.result.publicBudget, undefined)
  const automatic = await run()
  assert.equal(automatic.result.publicBudget, automatic.result.bytes + 8192)
  assert.equal((await run({ maxPublicBytes: false })).result.publicBudget, undefined)
  assert.equal((await run({ sizes: '98px' })).result.publicBudget, undefined)
  assert.equal((await run({ strategy: 'lossless' })).result.publicBudget, undefined)
  const manual = await run({ widths: [144, 196] })
  assert.equal(manual.result.publicBudget, undefined)
  assert.deepEqual(
    manual.result.variants.map((x) => x.width),
    [144, 196],
  )
  const capped = await run({ widths: [144, 196], maxPublicBytes: 1 })
  assert.equal(bytes(capped.result), 0)
  assert.ok(capped.stats.publicBudgetSkips > 0)
})

test('full replacements and all copied variants share one byte cap, including cached results', async (t) => {
  const run = await runner(t, await screenshot(640, 640, 0.4))
  const options = { minBytes: 0, widths: [120, 240, 320], sizes: '120px' }
  const { result: base } = await run(options)
  assert.ok(base.full?.bytes)
  assert.ok(base.variants.length >= 2)
  const limit = base.full.bytes + base.variants[0].bytes
  const exact = await run({ ...options, maxPublicBytes: limit })
  assert.equal(bytes(exact.result), limit)
  assert.equal(exact.result.full.path, base.full.path)
  assert.deepEqual(exact.result.variants, [base.variants[0]])
  assert.equal(exact.stats.encoded, 0)
  const below = await run({ ...options, maxPublicBytes: limit - 1 })
  assert.deepEqual(below.result.variants, [])
  const narrow = await run({ ...options, maxPublicBytes: base.variants[0].bytes })
  assert.equal(narrow.result.full, undefined)
  assert.equal(bytes(narrow.result), base.variants[0].bytes)
  assert.equal(
    (await run({ ...options, maxPublicBytes: limit, maxVariantBytes: 0 })).result.variants.length,
    0,
  )
})

test('a high-density public cover cannot escape the combined cap via an extra compact width', async (t) => {
  const run = await runner(t, await screenshot())
  const { result: base } = await run({}, cover)
  assert.equal(base.variants.length, 3)
  const two = base.variants[0].bytes + base.variants.at(-1).bytes
  const limited = await run({ maxPublicBytes: two }, cover)
  assert.deepEqual(
    limited.result.variants.map((v) => v.width),
    [608, 1072],
  )
  assert.equal(bytes(limited.result), two)
  assert.equal(limited.stats.compactVariants, 0)
  assert.equal(limited.stats.publicBudgetSkips, 1)
  assert.equal(limited.stats.encoded, 0)
})

test('small square thumbnails keep 2x by default, strict public budgets can fit a smaller lossless step', async (t) => {
  const source = await sharp(await screenshot(256, 256, 0.32))
    .withIccProfile('srgb')
    .png({ compressionLevel: 0 })
    .toBuffer()
  const run = await runner(t, source)
  const { result: base } = await run()
  assert.equal(base.variants[0].width, 196)
  const maxPublicBytes = base.full.bytes + Math.ceil(base.full.bytes * 1.1 * (185 / 256) ** 2)
  const limited = await run({ maxPublicBytes })
  assert.equal(limited.stats.adjustedWidths, 1)
  assert.ok(bytes(limited.result) <= maxPublicBytes)
  for (const item of [base.full, ...base.variants, ...limited.result.variants]) {
    const ref = sharp(source, { ignoreIcc: true }).resize(item.width)
    const raw = (im) => im.ensureAlpha().raw().toBuffer()
    assert.ok(equalRgba(await raw(ref), await raw(sharp(item.path, { ignoreIcc: true })), false))
    assert.deepEqual((await sharp(item.path).metadata()).icc, (await sharp(source).metadata()).icc)
  }
  // An almost exhausted explicit cap should not start codecs for the
  // large square or its secondary width. The full file is already cached.
  const tiny = await run({ maxPublicBytes: base.full.bytes + 100 })
  assert.equal(tiny.stats.encoded, 0)
  assert.ok(tiny.stats.publicBudgetSkips >= 1)
  assert.equal(bytes(tiny.result), base.full.bytes)
  const warm = await run({ maxPublicBytes })
  assert.equal(warm.stats.encoded, 0)
  assert.deepEqual(limited.result, warm.result)
})

test('the image queue admits three verified small surfaces, two large ones, and settles after decode failures', async (t) => {
  fullMemoryBudget(t)
  const f = await fixture()
  t.after(f.clean)
  async function batch(edge, corrupt) {
    const enc = new Encoder(join(f.root, 'pool-' + edge), true)
    const files = Array.from({ length: 9 }, (_, i) => 'public/p' + i + '.png')
    const source = await screenshot(edge, edge, 0.16)
    await Promise.all(files.map((name, i) => f.put(name, corrupt && i === 2 ? Buffer.alloc(96000) : source)))
    const original = enc.encode.bind(enc)
    let signal
    const gate = new Promise((resolve) => {
      signal = resolve
    })
    const timer = setTimeout(signal, 3000)
    t.after(() => clearTimeout(timer))
    t.mock.method(enc, 'encode', async function (...args) {
      await gate
      return original(...args)
    })
    // Distinct widths avoid sharing the in-flight encoding work.
    const promises = files.map((name, i) =>
      enc.optimize(
        join(f.root, name),
        policy({ widths: [96 + i * 4], sizes: '64px', minBytes: 0 }),
        square,
        true,
        undefined,
        true,
      ),
    )
    const done = Promise.allSettled(promises)
    const expected = edge <= 512 ? 3 : 2
    for (let n = 0; n < 100 && enc.stats.peakPlans < expected; n++) await new Promise((r) => setTimeout(r, 5))
    signal()
    const rows = await done
    assert.equal(enc.stats.peakPlans, expected)
    assert.equal(rows.filter((x) => x.status === 'rejected').length, corrupt ? 1 : 0)
    assert.equal(enc.active, 0)
    assert.equal(enc.large, 0)
    assert.equal(enc.queue.length, 0)
    for (const x of rows) if (x.status === 'fulfilled') assert.ok(x.value.variants.length)
  }
  await batch(384, true)
  await batch(800, false)
})

for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' enforces public bytes without affecting imports, opt-outs or source files', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const src = join(f.root, asset)
    const original = await readFile(src)
    const off = await f.run({ images: { ...sizes, maxPublicBytes: 0 } })
    assert.ok(off.publicBudgetSkips >= 1)
    assert.ok(off.references.some((x) => x.asset === 'source.png' && x.status === 'optimized'))
    assert.ok(off.references.filter((x) => x.public).every((x) => x.status !== 'optimized'))
    assert.ok(off.references.some((x) => x.status === 'ignored'))
    assert.deepEqual(await readFile(join(f.root, 'dist/hero.png')), original)
    const r = await f.run({ images: sizes })
    assert.equal(
      r.generatedImageBytes,
      r.optimizedFiles.reduce((n, x) => n + x.bytes, 0),
    )
    assert.ok(r.generatedImageBytes > 0)
    assert.deepEqual(await readFile(src), original)
    const cold = await f.run({ images: { ...sizes, maxPublicBytes: 0 }, cache: false })
    assert.equal(cold.buildId, off.buildId)
  })
  test(kind + ' public CSS backgrounds respect zero and exact byte caps after a cache hit', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await backgroundFixture(
      f,
      kind,
      '.hero{height:220px;background:url("/hero.png") center / cover no-repeat}',
    )
    const input = await readFile(join(f.root, 'source.png'))
    await f.put(asset, input)
    const normal = await f.run({ images: {} })
    const row = normal.references.find((r) => r.asset === asset)
    assert.ok(row.replacementBytes && row.variantsBytes)
    const exact = await f.run({ images: { maxPublicBytes: row.replacementBytes } })
    assert.equal(exact.generatedImageBytes, row.replacementBytes)
    assert.equal(exact.responsiveBackgrounds, 0)
    const off = await f.run({ images: { maxPublicBytes: 0 } }, { base: '/sub/' })
    assert.equal(off.generatedImageBytes, 0)
    assert.deepEqual(await readFile(join(f.root, 'dist/hero.png')), input)
    assert.equal(off.encoded, 0)
  })
  test(kind + ' runtime URLs count same-width and responsive files together', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await responsiveFixture(f, kind)
    const limited = await f.run({ images: { maxPublicBytes: 0 } })
    assert.equal(limited.imageAssets.optimized, 0)
    assert.equal(limited.generatedImageBytes, 0)
    const normal = await f.run({ images: {} })
    const full = normal.references[0].replacementBytes
    assert.ok(full > 0)
    const cap = await f.run({ images: { maxPublicBytes: full } })
    assert.equal(cap.generatedImageBytes, full)
    assert.equal(cap.references[0].variantsBytes ?? 0, 0)
  })
}

test('a slow fourth gallery item does not block the next ready image or reorder edits', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const pictures = Array.from({ length: 6 }, (_, i) => 'image' + i + '.png')
  await Promise.all(
    pictures.map(async (name, i) => f.put('public/' + name, await screenshot(280, 140, 0.1 + i / 20))),
  )
  await f.put(
    'index.html',
    markup + pictures.map((name) => '<img src="/' + name + '">').join('') + '</body></html>',
  )
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const timer = setTimeout(release, 5000)
  t.after(() => clearTimeout(timer))
  const original = Encoder.prototype.optimize
  const order = []
  t.mock.method(Encoder.prototype, 'optimize', async function (file, ...args) {
    const i = pictures.findIndex((name) => file.endsWith(name))
    if (i === 3) await gate
    if (i === 4) release()
    order.push(i)
    return original.call(this, file, ...args)
  })
  const config = { images: { widths: [128], sizes: '64px', minBytes: 0 } }
  const first = await f.run(config)
  assert.ok(order.indexOf(4) >= 0 && order.indexOf(4) < order.indexOf(3))
  assert.equal(first.imageAssets.optimized, 6)
  assert.equal(first.counts.failed ?? 0, 0)
  t.mock.restoreAll()
  const next = await f.run(config)
  assert.equal(next.buildId, first.buildId)
  assert.equal(next.encoded, 0)
})
