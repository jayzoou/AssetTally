import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, markup, layoutFixture } from './fixtures.mjs'
import { inferLayout, loadSheets } from '../dist/layout.js'
import { columnBreakpoints, screens } from '../dist/columns.js'
import { configure } from '../dist/config.js'
import { htmlSites, jsxSites, vueSites, program } from '../dist/sources.js'
import { equalRgba } from '../dist/images.js'

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' automatically sizes direct images in production and reuses validated variants', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await layoutFixture(f, kind)
    const r = await f.run({ images: {} })
    assert.deepEqual(r.layouts, { inferred: 1, applied: 1 })
    const image = r.references.find((row) => row.layout)
    assert.equal(image.sizes, '(min-width: 720px) 50vw, 100vw')
    assert.deepEqual(image.dimensions, [1200, 600])
    assert.equal(image.layout.source, 'css')
    assert.equal(image.layout.reserve, true)
    assert.deepEqual(image.widths, [416, 800])
    assert.ok(image.variantsBytes <= Math.min(1024 ** 2, image.replacementBytes ?? image.originalBytes))
    const widths = []
    for (const file of r.optimizedFiles) {
      const data = await readFile(join(f.root, 'dist', file.path))
      const { width } = await sharp(data).metadata()
      if (width === 1200) continue
      widths.push(width)
      const expected = await sharp(join(f.root, 'source.png'))
        .resize({ width })
        .ensureAlpha()
        .raw()
        .toBuffer()
      const actual = await sharp(data).ensureAlpha().raw().toBuffer()
      assert.ok(equalRgba(expected, actual, false))
    }
    assert.deepEqual(
      widths.sort((a, b) => a - b),
      image.widths,
    )
    const warm = await f.run({ images: {} })
    assert.equal(warm.encoded, 0)
    assert.equal(warm.buildId, r.buildId)
  })

test('explicit sizes and opt-outs take precedence, existing dimensions and selection stay intact', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  assert.throws(() => configure({ images: { autoSizes: 'true' } }), /autoSizes/)
  await f.put(
    'index.html',
    markup +
      '<style>img{width:100%;height:auto}</style>' +
      [
        'width="120" height="60"',
        'no-assettally="responsive"',
        'sizes="42px" srcset="/hero.png 960w"',
        'no-assettally',
      ]
        .map((a) => '<img src="/hero.png" ' + a + '>')
        .join(''),
  )
  const custom = { widths: [240] }
  const r = await f.run({ images: custom })
  assert.deepEqual(r.layouts, { inferred: 1, applied: 1 })
  assert.equal(r.references.find((i) => i.layout).layout.reserve, false)
  const html = await f.read('dist/index.html')
  assert.match(html, /width="120" height="60"/)
  assert.match(html, /sizes="42px"/)
  assert.equal(html.match(/srcset=/g).length, 2)
  assert.doesNotMatch(html, /no-assettally/)
  for (const option of [{ autoSizes: false }, { strategy: 'lossless' }, { responsive: false }]) {
    const off = await f.run({ images: { ...custom, ...option } })
    assert.equal(off.variants, 0)
    assert.equal(off.layouts.inferred, 0)
  }
  for (const autoSizes of [false, true]) {
    const tracked = await f.run({
      images: { autoSizes, ...custom },
      rules: [{ name: 'override', match: { kind: 'img' }, sizes: '180px' }],
    })
    assert.equal(tracked.layouts.inferred, 0)
    assert.equal(tracked.variants, 1)
    assert.match(await f.read('dist/index.html'), /sizes="180px"/)
  }
})

test('HTML styles are isolated by page, re-read on the next build, and never applied to ambiguous selectors', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const page = (w) =>
    markup + '<style>.hero{width:' + w + 'px;height:auto}</style><img class="hero" src="./source.png">'
  await f.put('index.html', page(190))
  await f.put('other.html', page(400))
  const settings = {
    build: { rollupOptions: { input: ['index.html', 'other.html'].map((p) => join(f.root, p)) } },
  }
  const options = { images: { widths: [160] } }
  const r = await f.run(options, settings)
  assert.deepEqual(
    r.references.map((row) => row.sizes),
    ['190px', '400px'],
  )
  await f.put('index.html', page(320) + '<style>section .hero{width:100%}</style>')
  const next = await f.run(options, settings)
  assert.deepEqual(
    next.references.map((row) => row.sizes),
    [undefined, '400px'],
  )
})

test('React and Vue literal style objects, static CSS caps and media order', async () => {
  const jsx = (style) => inferLayout(jsxSites('<img src="/x.png" style={' + style + '}/>', true)[0], [])
  const vue = (style) =>
    inferLayout(vueSites('<template><img src="/x.png" :style="' + style + '"/></template>', 'App.vue')[0], [])
  assert.equal(jsx("{width:240,height:'auto'}").sizes, '240px')
  assert.equal(vue("{width:'60%',maxWidth:'360px'}").sizes, 'min(60vw, 360px)')
  assert.equal(vue('{width:240}'), undefined)
  assert.equal(jsx('{width:240,...props}'), undefined)
  assert.equal(jsx("{width:'100%',height:'auto',objectFit:'cover'}"), undefined)
  assert.equal(vue('{width:current}'), undefined)
  const site = htmlSites('<img class="photo">').sites[0]
  const css = async (text) => inferLayout(site, await loadSheets('', '', {}, async () => {}, [], [text]))
  const base = '.photo{width:100%;height:auto}'
  assert.equal(
    (
      await css(
        base +
          '@media (min-width: 680px){img.photo{width:50vw}}@media (min-width: 1200px){img.photo{width:600px}}',
      )
    ).sizes,
    '(min-width: 1200px) 600px, (min-width: 680px) 50vw, 100vw',
  )
  assert.equal(
    (await css('.photo{width:700px}@media (max-width: 700px){.photo{width:100vw}}')).reserve,
    false,
  )
  for (const text of [
    '.photo{max-width:100%}',
    base + '@media (min-width: 768px){img{width:20vw}}',
    base + '@media (min-width: 980px){.photo{width:20vw}}@media (min-width: 760px){.photo{width:50vw}}',
    '.photo{width:var(--w)}',
    base + '.photo{width:40%}',
    base + '.hero img{width:120px}',
    base + '.photo{position:fixed}',
    base + '@container foo (width>400px){.photo{width:300px}}',
    base + '@media (min-width:50em){.photo{width:40vw}}@media (max-width:620px){.photo{width:50vw}}',
  ]) {
    assert.equal(await css(text), undefined, text)
  }
})

test('Tailwind literal breakpoints and two balanced JSX columns only, without executing config or imports', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'tailwind.config.cjs',
    "throw Error('never run');module.exports={theme:{screens:{sm:'640px',md:'960px'}}}",
  )
  await f.put(
    'layout.ts',
    "throw Error('never run');export const grid={row:'flex flex-col md:flex-row',col:'flex-1 flex'}",
  )
  const points = await screens(f.root)
  const resolver = async () => join(f.root, 'layout.ts')
  const sheet = { rules: [], utilities: true, screens: points, preflight: true }
  const source = `import {grid} from './layout'
 const App=()=> <section className={grid.row}><div className="flex-1"/><div className={grid.col}><img className="w-full h-full" src="/hero.png"/></div><div className="sm:hidden"/></section>`
  const columns = (code) =>
    columnBreakpoints(program(code, true, true), f.root, join(f.root, 'App.tsx'), resolver, points)
  const site = jsxSites(source, true)[0]
  site.columnAt = (await columns(source)).get(site.elementStart)
  assert.equal(site.columnAt, 960)
  assert.equal(inferLayout(site, [sheet]).sizes, '(min-width: 960px) max(50vw, 528px), 100vw')
  for (const code of [
    source.replace('sm:hidden', 'flex-1'),
    source.replace('grid.col', 'dynamic'),
    source.replace('flex-1', 'flex-1 w-full'),
  ]) {
    assert.equal((await columns(code)).size, 0)
  }
  const tw = (cls) => inferLayout(htmlSites('<img class="' + cls + '">').sites[0], [sheet])
  assert.equal(tw('w-9/12 md:w-auto').sizes, '(min-width: 960px) intrinsic, 75vw')
  assert.equal(tw('w-full unknown:w-auto'), undefined)
  assert.equal(tw('w-full object-cover'), undefined)
  assert.equal(tw('w-full !w-auto'), undefined)
  assert.equal(inferLayout(site, []), undefined)
})

test('a rejected or unavailable ladder leaves the markup alone and reports no applied layout', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('index.html', markup + '<img style="width:1200px;height:auto" src="./source.png">')
  const r = await f.run({ images: {} })
  assert.deepEqual(r.layouts, { inferred: 1, applied: 0 })
  assert.equal(r.references[0].layout.reserve, false)
  assert.equal(r.references[0].sizes, undefined)
  assert.doesNotMatch(await f.read('dist/index.html'), /srcset=|width=\x22|height=\x22|sizes=/)
  await f.put(
    'index.html',
    markup +
      '<link rel="preload" as="image" href="./source.png"><img style="width:100vw;height:auto" src="./source.png">',
  )
  const protectedReport = await f.run({ images: {} })
  assert.deepEqual(protectedReport.layouts, { inferred: 0, applied: 0 })
  assert.doesNotMatch(await f.read('dist/index.html'), /srcset=/)
})

test('one candidate prioritizes high-density phones and keeps the original when formats are disabled', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await layoutFixture(f, 'html')
  const result = await f.run({ images: { maxVariants: 1, webp: false, compress: false } })
  const row = result.references.find((x) => x.layout)
  assert.deepEqual(row.widths, [800])
  assert.equal(row.variants[0].format, 'png')
  assert.equal(row.replacementBytes, undefined)
  const html = await f.read('dist/index.html')
  assert.match(html, /800w, [^"]+ 1200w/)
  assert.doesNotMatch(html, /<script|\.webp/)
  assert.equal(result.pruned.length, 0)
})
