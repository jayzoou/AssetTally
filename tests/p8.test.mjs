import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, entryFixture } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { htmlSites, jsxSites, program } from '../dist/sources.js'
import { loadSheets, inferLayout } from '../dist/layout.js'
import { variesByOrigin } from '../dist/fonts.js'

test('avoid splitting WebKit font fetches on Vary while preserving manual controls', async (t) => {
  assert.throws(() => configure({ fonts: { varyOrigin: 'true' } }), /fonts.varyOrigin/)
  const f = await fixture()
  t.after(f.clean)
  await entryFixture(f, 'html')
  const auto = await f.run({ images: false }, { preview: { headers: { VARY: 'Accept-Encoding, oRigin' } } })
  assert.equal(auto.fontSkipped, 'vary-origin')
  assert.equal(auto.criticalFont, undefined)
  assert.doesNotMatch(await f.read('dist/index.html'), /as="font"/)
  const options = { images: false, fonts: { varyOrigin: true } }
  assert.equal((await f.run(options)).fontSkipped, 'vary-origin')
  await f.put('public/_headers', '/assets/*\n  Vary: Accept-Encoding\n# Vary: Origin')
  assert.equal((await f.run({ images: false })).criticalFont.family, 'Reading')
  await f.put('public/_headers', '/*\r\n  vary : Origin, Accept-Encoding # CORS\r\n')
  assert.equal((await f.run({ images: false })).fontSkipped, 'vary-origin')
  assert.equal((await f.run({ images: false, fonts: { varyOrigin: false } })).criticalFont.family, 'Reading')
  assert.equal((await f.run({ images: false }, { publicDir: false })).criticalFont.family, 'Reading')
  assert.equal(
    await variesByOrigin(
      { preview: {} },
      { _headers: { type: 'asset', source: Buffer.from('/fonts/*\n Vary: *') } },
    ),
    true,
  )
  const authored = '<link rel="preload" as="font" href="./reading.woff2" crossorigin>'
  await f.put('index.html', (await f.read('index.html')).replace('</head>', authored + '</head>'))
  assert.equal((await f.run(options)).fontSkipped, undefined)
  assert.equal((await f.read('dist/index.html')).match(/as="font"/g).length, 1)
})

for (const kind of ['react', 'vue'])
  test(kind + ' avoids entry deferral when source and visual order can disagree', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await entryFixture(f, kind, false)
    const app = kind === 'react' ? 'App.tsx' : 'App.vue'
    const attr = kind === 'react' ? 'className' : 'class'
    const before = await f.read(app)
    const css = await f.read('bg.css')
    const check = async () => {
      const r = await f.run({ images: {} })
      assert.equal(r.entryBoosted, false)
      assert.equal(r.deferredImages, 0)
    }
    await f.put(app, before.replace('<main>', '<main ' + attr + '="lg:order-first">'))
    await check()
    await f.put(app, before.replace('<main>', '<main ' + attr + '="wall">'))
    for (const rule of [
      '@media (max-width: 680px){.wall{display:grid}}',
      'main.wall{display:flex;flex-direction:column-reverse}',
      '.wall>section:last-child{order:-1}',
    ]) {
      await f.put('bg.css', css + rule)
      await check()
    }
    await f.put('bg.css', css + '.elsewhere{display:grid}')
    assert.equal((await f.run({ images: {} })).deferredImages, 1)
  })

test('fixed containers have a real width and implicit tracks or self alignment fall back', async () => {
  const site = htmlSites(
    '<div class="wall"><div class="tile"><img class="pic"></div><div class="next"></div></div>',
  ).sites[0]
  const layout = async (extra) => {
    const sheets = await loadSheets(
      '',
      '',
      {},
      async () => {},
      [],
      [
        '.pic{width:100%;height:auto}.wall{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}' +
          extra,
      ],
    )
    return inferLayout(site, sheets)
  }
  const fixed = await layout('.wall{width:412px}')
  assert.equal(fixed.sizes, '200px')
  assert.equal(fixed.geometry.mobileWidth, 200)
  assert.equal(fixed.geometry.compactWidth, 200)
  for (const css of [
    '.next{grid-column:3}',
    '.tile{justify-self:center}',
    '.tile{contain:size}',
    '.wall{place-items:start}',
    '.tile{ROTATE:60deg}',
    ':is(.tile, .next){grid-column:1/-1}',
  ]) {
    assert.equal((await layout(css)).basis, 'viewport-bound', css)
  }
  assert.equal(await layout(':is(.pic, .badge){width:90px}'), undefined)
})

test('only an authored lazy fluid image with unconstrained height can use auto sizes', () => {
  const sheets = [{ utilities: true, preflight: true, rules: [], screens: new Map() }]
  const layout = (extra = '', attr = 'loading="lazy"') =>
    inferLayout(htmlSites('<img class="object-cover w-full ' + extra + '" ' + attr + '>').sites[0], sheets)
  assert.equal(layout().sizes, 'auto, 100vw')
  assert.equal(layout('', 'loading="eager"'), undefined)
  assert.equal(layout('', ''), undefined)
  for (const extra of [
    'max-h-40',
    'md:h-20',
    'aspect-square',
    'sm:scale-110',
    'rotate-90',
    'h-full',
    '[height:20px]',
  ])
    assert.equal(layout(extra), undefined, extra)
})

test('imgSrc mapped through a lazy card reuses the public fallback and cached encodes', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await mkdir(join(f.root, 'node_modules/tailwindcss'), { recursive: true })
  await f.put('node_modules/tailwindcss/index.js', '')
  await f.put('bg.css', '@tailwind base;@tailwind utilities;')
  await f.put(
    'Card.tsx',
    'export default function Card({imgSrc}){return <img loading="lazy" className="object-cover w-full" src={imgSrc}/>}',
  )
  await f.put(
    'main.tsx',
    'import Card from "./Card";import {createRoot} from "react-dom/client";const projects=[{imgSrc:"/hero.png"}];createRoot(document.getElementById("app")).render(<div>{projects.map(project=><Card key={project.imgSrc} {...project}/>)}</div>)',
  )
  const a = await f.run({ images: {} })
  const row = a.references.find((r) => r.dataSource === 'map')
  assert.equal(row?.sizes, 'auto, 100vw')
  assert.equal(row.replacementBytes, undefined)
  assert.ok(row.widths.length > 0 && row.widths.length <= 2)
  assert.ok(a.encoded > 0 && a.encoded <= 4)
  const b = await f.run({ images: {} })
  assert.equal(b.encoded, 0)
  assert.equal(b.buildId, a.buildId)
  assert.equal(b.cached + b.cachedRejections, a.encoded)
})

test('JSX prepass reuses identical input only', () => {
  const code = 'export default ()=> <img src="a.png"/>'
  const file = program(code, false, true)
  let ast
  const scan = (source) =>
    jsxSites(
      source,
      false,
      [],
      (f) => {
        ast = f
      },
      { code, file },
    )
  scan(code)
  assert.equal(ast, file)
  assert.equal(scan(code.replace('a.png', 'b.png'))[0].attrs[0].value, 'b.png')
  assert.notEqual(ast, file)
})

test('classic scripts still guard hydration on native HTML builds', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('legacy.js', 'window.app = hydrateRoot(document.body, view)')
  await f.put(
    'index.html',
    '<!doctype html><html><body><img src="./source.png"><script src="./legacy.js"></script></body></html>',
  )
  const report = await f.run()
  assert.equal(report.encoded, 0)
  assert.doesNotMatch(await f.read('dist/index.html'), /srcset=/)
})
