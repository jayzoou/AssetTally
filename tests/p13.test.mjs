import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import sharp from 'sharp'
import { fixture, smallPng, smallFixture } from './fixtures.mjs'
import { cardImage } from './collections.fixture.mjs'
import { responsiveFixture } from './p12.fixture.mjs'
import { configure } from '../dist/config.js'
import { Encoder, equalRgba } from '../dist/images.js'
import { jsxSites, program } from '../dist/sources.js'
import { coverGutter } from '../dist/cover.js'
import { inferLayout } from '../dist/layout.js'
import { squareLayout } from '../dist/runtime-layout.js'

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' uses one profitable 3x thumbnail and honors explicit settings', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await smallFixture(f, kind)
    await f.put('bg.css', '.data-img{width:32px;height:auto;display:block}')
    const run = async (images = {}) => f.run({ images })
    const row = (r) => r.references.find((x) => x.asset === 'source.png')
    const a = await run()
    assert.deepEqual(row(a).widths, [96])
    assert.equal(a.highDprVariants, 1)
    assert.equal(row(a).threshold.displayWidth, 32)
    assert.equal(row(a).threshold.targetWidth, 96)
    assert.deepEqual(row(await run({ highDpr: false })).widths, [64])
    assert.deepEqual(row(await run({ widths: [72] })).widths, [72])
    assert.deepEqual(row(await run({ maxVariantPixels: 9215 })).widths, [])
    assert.deepEqual(row(await run({ maxVariantPixels: 9216 })).widths, [96])
    const warm = await run()
    assert.equal(warm.encoded, 0)
    assert.equal(warm.buildId, a.buildId)
  })

test('runtime tables still enforce the aggregate cap after selecting a high-density variant', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await responsiveFixture(f, 'html')
  await f.put('public/hero.png', await cardImage())
  const report = await f.run({ images: {} })
  const row = report.references[0]
  assert.ok(row.replacementBytes + row.variantsBytes <= 512 * 1024)
  assert.ok(row.widths.includes(240))
  assert.equal(row.widths.includes(360), false)
  assert.equal((await f.run({ images: {} })).encoded, 0)
})

test('candidate budgets validate inputs and skip before encoding, including cached files', async (t) => {
  for (const highDpr of [null, 1, 'yes', undefined])
    assert.throws(() => configure({ images: { highDpr } }), /highDpr/)
  for (const maxVariantPixels of [-1, 1.5, Infinity, '1024', null])
    assert.throws(() => configure({ images: { maxVariantPixels } }), /maxVariantPixels/)
  const f = await fixture()
  t.after(f.clean)
  const file = join(f.root, 'public/card.png')
  const original = await sharp(await smallPng(48))
    .resize(1920, 1080, { fit: 'fill' })
    .png({ compressionLevel: 0 })
    .toBuffer()
  await f.put('public/card.png', original)
  const policy = (images) =>
    configure({ images }).decide({
      asset: 'public/card.png',
      importer: 'index.html',
      kind: 'img',
      public: true,
    }).p
  const run = async (
    images = {},
    layout = { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true },
  ) => {
    const enc = new Encoder(join(f.root, 'cache'), true)
    const r = await enc.optimize(file, policy(images), layout, false, undefined, true)
    return { widths: r.variants.map((x) => x.width), stats: enc.stats, r }
  }
  const zero = await run({ maxVariantPixels: 0 })
  assert.deepEqual(zero.widths, [])
  assert.equal(zero.stats.encoded, 0)
  assert.equal(zero.stats.budgetSkips, 2)
  const partial = await run({ maxVariantPixels: 640 * 360 })
  assert.deepEqual(partial.widths, [640])
  assert.equal(partial.stats.encoded, 1)
  assert.equal(partial.stats.variantPixels, 640 * 360)
  const both = await run()
  assert.deepEqual(both.widths, [640, 1120])
  const bounded = await run({ maxVariantPixels: 640 * 360 + 1008 * 567 })
  assert.deepEqual(bounded.widths, [640, 1008])
  assert.equal(both.stats.cached, 1)
  assert.equal(both.stats.highDprVariants, 1)
  assert.ok(both.r.variants.reduce((n, f) => n + f.bytes, 0) <= 512 * 1024)
  for (const v of both.r.variants) {
    const raw = (image) => image.ensureAlpha().raw().toBuffer()
    assert.ok(equalRgba(await raw(sharp(original).resize(v.width)), await raw(sharp(v.path)), false))
  }
  const tight = await run({ maxVariantBytes: both.r.variants[0].bytes })
  assert.deepEqual(tight.widths, [640])
  assert.equal(tight.stats.encoded, 0)
  assert.deepEqual((await run({ maxVariants: 1 })).widths, [640])
  assert.deepEqual((await run({ highDpr: false })).widths, [384, 800])
  const cover = {
    source: 'tailwind',
    basis: 'viewport-bound',
    sizes: 'calc(102vw - 5.1rem)',
    coverScale: 1.02,
    coverGutter: 5,
    cappedCover: true,
    reserve: true,
  }
  const common = await run({ maxVariants: 2 }, cover)
  assert.deepEqual(common.widths, [608, 1072])
  const adaptive = await run({}, cover)
  assert.deepEqual(adaptive.widths, [608, 960, 1072])
  assert.equal(adaptive.stats.cached, 2)
  assert.equal(adaptive.stats.encoded, 1)
  assert.equal(adaptive.stats.compactVariants, 1)
  assert.deepEqual((await run({ maxVariants: 1 }, cover)).widths, [1072])
  assert.deepEqual((await run({ maxVariantPixels: 960 * 540 }, cover)).widths, [960])
  assert.equal(common.stats.encoded, 2)
  assert.deepEqual((await run({ maxVariantPixels: 608 * 342 }, cover)).widths, [608])
  assert.deepEqual((await run({ maxVariantPixels: 0 })).widths, [])
})

test('shared caller padding must be valid throughout a literal map and a native wrapper chain', () => {
  const code = `export default function Grid({rows}){return <div className="w-full"><ul>{rows.map(row=><li key={row.id} className="pl-4">{row.img&&<img className="w-full max-h-80 object-cover hover:scale-[1.02]" src={row.img}/>}</li>)}</ul></div>}`
  const parent = (c) => ({ tag: 'div', attrs: [{ name: 'className', value: 'flex flex-col ' + c }] })
  const resolve = (text = code, parents = [parent('p-8')], overrides = {}) => {
    const site = jsxSites(text, true)[0]
    site.coverGutter = coverGutter(program(text, true, true), site, new Set(parents))
    return inferLayout(
      site,
      [
        {
          rules: [],
          screens: new Map(),
          utilities: true,
          preflight: true,
          defaultBreakpoints: true,
          ...overrides,
        },
      ],
      true,
      { tag: 'div', attrs: [{ name: 'class', value: 'w-full md:w-3/4' }] },
    )
  }
  assert.equal(resolve().coverGutter, 5)
  assert.match(resolve().sizes, /calc\(102vw - 5\.1rem\)/)
  assert.equal(resolve(code, [parent('p-8'), parent('px-4')]).coverGutter, 3)
  for (const uncertain of [
    resolve(code, [null]),
    resolve(code, [parent('p-8'), parent('px-4 md:px-0')]),
    resolve(code.replace('pl-4', 'pl-4 -ml-4')),
    resolve(code.replace('pl-4', 'pl-4 scale-150')),
    resolve(code.replace('"pl-4"', '{row.style}')),
    resolve(code, undefined, { customSpacing: true }),
    resolve(code, undefined, { geometry: [{ selector: '.pl-4', props: { width: '900px' } }] }),
  ])
    assert.equal(uncertain.coverGutter, undefined)
})

test('unproven custom-property cascades keep the largest known edge', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  const sheet = join(f.root, 'cards.css')
  const layout = async (declarations) => {
    await f.put('cards.css', declarations + '.thumbnail{width:var(--size);height:var(--size)}')
    return squareLayout(
      { config: { root: f.root }, options: configure({}) },
      { sheet, selector: 'thumbnail', field: 'img' },
    )
  }
  const base = '.grid{--size:96px}',
    smaller = '@media (max-width:575.98px){.grid{--size:55px}}'
  assert.deepEqual((await layout(base + smaller)).slots, [55, 96])
  for (const css of [
    smaller + base,
    base + smaller.replace('.grid', '.other'),
    base + smaller.replace('55px', '55px !important'),
    base + smaller.replace('max-width', 'min-width'),
    base + smaller + smaller,
    base + smaller.replace('575.98', '380'),
  ])
    assert.equal((await layout(css)).sizes, '96px')
  assert.equal(await layout(base + smaller.replace('55px', '50vw')), undefined)
})
