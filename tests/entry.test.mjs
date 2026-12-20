import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, entryFixture } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { chooseFont } from '../dist/fonts.js'
import { htmlSites } from '../dist/sources.js'

test('entry and font budgets are independent and validated', () => {
  for (const opt of [
    { fonts: 'auto' },
    { fonts: { preload: 1 } },
    { fonts: { maxBytes: -1 } },
    { fonts: { maxBytes: 0.5 } },
    { fonts: { count: 2 } },
    { images: { coordinateEntry: 1 } },
  ])
    assert.throws(() => configure(opt), /Invalid option/)
  assert.equal(configure({ images: false }).fontBudget, 32768)
  assert.equal(configure({ images: { priority: false } }).coordinateEntry, false)
  assert.equal(configure({ fonts: false }).coordinateEntry, true)
  assert.equal(configure({ mode: 'audit' }).fontBudget, 0)
})

for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' preloads one hashed local face, with independent image and font controls', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await entryFixture(f, kind)
    const original = await f.read('index.html')
    const report = await f.run({ images: {} }, { base: '/store/' })
    const html = await f.read('dist/index.html')
    assert.equal(report.criticalFont?.family, 'Reading')
    assert.equal(report.criticalFont.bytes, 6904)
    assert.equal((html.match(/as="font"/g) ?? []).length, 1)
    assert.match(html, /type="font\/woff2" crossorigin href="\/store\/assets\/reading-[^"]+\.woff2"/)
    assert.ok((await f.files()).includes(report.criticalFont.href.slice('/store/'.length)))
    assert.equal(report.entryBoosted, kind !== 'html')
    assert.equal(report.deferredImages, kind === 'html' ? 0 : 1)
    if (kind !== 'html') {
      assert.match(html, /<script fetchpriority="high"/)
      assert.doesNotMatch(html, /as="image"/)
      assert.equal(report.references.find((r) => r.importer.startsWith('Hero.')).priority, 'high')
      assert.equal(report.references.find((r) => r.importer.startsWith('Pricing.')).deferred, true)
    } else assert.doesNotMatch(html, /<script/)
    assert.equal(await f.read('index.html'), original)
    const off = await f.run({ images: { coordinateEntry: false }, fonts: false })
    assert.equal(off.entryBoosted, false)
    assert.equal(off.deferredImages, 0)
    assert.equal(off.criticalFont, undefined)
    if (kind !== 'html') assert.match(await f.read('dist/index.html'), /imagesrcset/)
    const relative = await f.run({ images: false, cache: false }, { base: './' })
    assert.match(relative.criticalFont.href, /^assets\/reading-/)
    assert.equal(relative.priorityImages, 0)
    assert.equal((await f.run({ mode: 'audit' })).criticalFont, undefined)
  })
}
test('font hints preserve existing preloads and respect byte limits and disabled controls', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await entryFixture(f, 'html')
  for (const fonts of [{ maxBytes: 6903 }, { preload: false }, { maxBytes: 0 }])
    assert.equal((await f.run({ fonts })).criticalFont, undefined)
  await f.put(
    'index.html',
    (await f.read('index.html')).replace(
      '</head>',
      '<link rel="preload" as="font" href="./reading.woff2" crossorigin></head>',
    ),
  )
  assert.equal((await f.run()).criticalFont, undefined)
  assert.equal((await f.read('dist/index.html')).match(/as="font"/g)?.length, 1)
})

test('font evidence rejects ambiguity, icons, inaccessible sources, conditional or hidden text', () => {
  const regular = '@font-face{font-family:Reading;src:url(./a.woff2);font-weight:400}'
  const body = 'body{font-family:Reading,sans-serif}'
  const asset = (fileName, source) => ({ type: 'asset', fileName, source })
  const read = (css, markup = '<p>Hello</p>') => {
    const doc = htmlSites(
      '<html><head><link rel="stylesheet" href="../assets/app.css"></head><body>' + markup + '</body></html>',
    )
    return chooseFont(
      {
        'assets/app.css': asset('assets/app.css', css),
        'assets/a.woff2': asset('assets/a.woff2', Buffer.alloc(100)),
      },
      doc,
      'page/index.html',
      './',
      doc.textRuns,
      100,
    )
  }
  assert.equal(read(regular + body).href, '../assets/a.woff2')
  assert.equal(read(regular.replace('400', '100 900') + body, '<h1>Hello</h1>').weight, 700)
  assert.equal(read(regular + body, '<h1>Hello</h1>'), undefined)
  for (const css of [
    regular,
    regular + regular + body,
    (regular + body).replaceAll('Reading', 'Material Icons'),
    regular + '@media(min-width:900px){' + body + '}',
    regular + body + 'p{display:none}',
    regular + body + 'p{font-weight:600}',
    regular + body + 'p{font-style:italic}',
    regular.replace('400', '400;unicode-range:U+0000-00FF') + body,
    regular.replace('400', '400;font-display:optional') + body,
    ...[
      'https://host/x.woff2',
      '//host/x.woff2',
      './missing.woff2',
      './a.woff2?x',
      'data:font/woff2;base64,xxx',
    ].map((url) => regular.replace('./a.woff2', url) + body),
    regular.replace('src:', 'src:local(Reading),') + body,
  ])
    assert.equal(read(css), undefined, css)
  for (const markup of [
    '<p>!!!</p>',
    '<p hidden>Hello</p>',
    '<footer><p>Later</p></footer>',
    '<div class="hidden"><p>Hello</p></div>',
    '<template><p>Hello</p></template>',
  ])
    assert.equal(read(regular + body, markup), undefined, markup)
})

for (const kind of ['vue', 'react'])
  test(kind + ' avoids coordination on ambiguous entries and author-managed images', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await entryFixture(f, kind, false)
    const ext = kind === 'vue' ? '.vue' : '.tsx'
    for (const [file, find, replacement] of [
      ['index.html', 'type="module"', 'type="module" fetchpriority="low"'],
      ['App' + ext, '<Features/>', ''],
      ['App' + ext, '<Features/>', '<Intro/>'],
      ['Pricing' + ext, '<img ', '<img loading="eager" '],
      ['Pricing' + ext, '<img ', '<img no-assettally '],
      ['Pricing' + ext, '<img ', '<img ' + (kind === 'vue' ? '@load="()=>{}"' : 'onLoad={()=>{}}') + ' '],
      ['Hero' + ext, '<img ', '<img loading="lazy" '],
    ]) {
      const original = await f.read(file)
      assert.ok(original.includes(find))
      await f.put(file, original.replace(find, replacement))
      const report = await f.run({ images: {} })
      assert.equal(report.entryBoosted, false, replacement)
      assert.equal(report.deferredImages, 0, replacement)
      await f.put(file, original)
    }
  })

test('inline JSX entry with no images can preload a font independently of image hints', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await entryFixture(f, 'react')
  await f.put(
    'main.tsx',
    'import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")!).render(<main><p className="copy">Hello</p></main>)',
  )
  const r = await f.run({ images: false, analyze: { fonts: false } })
  assert.equal(r.criticalFont?.weight, 400)
  assert.equal(r.references.length, 0)
  assert.equal(r.entryBoosted, false)
})
test('no hints for routes, dynamic chunks, hidden text, multiple pages and author preloads', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await entryFixture(f, 'react')
  const main = await f.read('main.tsx')
  await f.put('main.tsx', 'const router=location.pathname;' + main)
  assert.equal((await f.run()).criticalFont, undefined)
  await f.put('main.tsx', 'document.addEventListener("click",()=>import("./Hero").then(console.log))')
  assert.equal((await f.run()).criticalFont, undefined)
  await f.put('main.tsx', main)
  const hero = await f.read('Hero.tsx')
  await f.put('Hero.tsx', hero.replace('<section>', '<section hidden>'))
  const hidden = await f.run({ images: {} })
  assert.equal(hidden.criticalFont, undefined)
  assert.equal(hidden.deferredImages, 0)
  await f.put('Hero.tsx', hero)
  const html = await f.read('index.html')
  await f.put(
    'index.html',
    html.replace(
      '</head>',
      '<link rel="preload" as="font" href="https://example.invalid/a.woff2" crossorigin></head>',
    ),
  )
  assert.equal((await f.run()).criticalFont, undefined)
  await f.put('index.html', html)
  await f.put('second.html', html)
  const multi = await f.run(
    { images: {} },
    { build: { rollupOptions: { input: [f.root + '/index.html', f.root + '/second.html'] } } },
  )
  assert.equal(multi.criticalFont, undefined)
  assert.equal(multi.deferredImages, 0)
})
