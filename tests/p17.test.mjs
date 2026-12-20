import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setupCanvas, setupSections, canvasCSS, writes, mockup } from './p17.fixture.mjs'
import { fixture } from './fixtures.mjs'
import { viewportCanvas, reserveCanvas } from '../dist/canvas.js'
import { program } from '../dist/sources.js'
import { svgSize } from '../dist/schedule.js'
import { lateImports } from '../dist/section-order.js'
import { configure } from '../dist/config.js'

test('canvas analysis requires a single viewport assignment pair with an unambiguous binding', () => {
  const ids = (s) => viewportCanvas(program(s, true, true))
  assert.deepEqual(ids(writes), ['sky'])
  assert.deepEqual(ids(writes.replace('"sky"', '`sky`')), ['sky'])
  for (const s of [
    writes.replace('"sky"', 'ref.id'),
    writes.replace('innerWidth', 'outerWidth'),
    writes.replace('window.innerWidth', 'window.innerWidth*2'),
    writes + 'art.height=120;',
    writes.replace(';art.height', ';draw();art.height'),
    writes.replace('art.height', 'other.height'),
    'function update(art){' + writes.slice(writes.indexOf(';') + 1) + '}' + writes.split(';')[0],
    'const window=other;' + writes,
    '/*' + writes + '*/',
  ])
    assert.deepEqual(ids(s), [], s)
})

test('initial CSS sizing never replaces the application bitmap or an explicit layout', () => {
  const attempt = (css) => reserveCanvas(css, new Set(['sky']))
  const result = attempt(canvasCSS)
  assert.ok(result.edits.toString().startsWith(canvasCSS))
  assert.match(result.edits.toString(), /:only-child:not\(\[width\]\):not\(\[height\]\):not\(\[style\]\)/)
  for (const s of [
    canvasCSS.replace('fixed', 'relative'),
    canvasCSS.replace('inset:0', 'inset:2rem'),
    canvasCSS.replace('pointer-events:none', 'pointer-events:auto'),
    canvasCSS.replace('width:100%', 'width:50%'),
    canvasCSS.replace('height:100%', 'height:100%;padding:10px'),
    canvasCSS.replace('#sky{', '#sky{max-width:90%;'),
    canvasCSS + '@media(max-width:500px){#sky{width:70%}}',
    canvasCSS + 'canvas{transform:scale(.5)}',
    canvasCSS + '@media(min-width:600px){.backdrop{position:relative}}',
    canvasCSS.replace('#sky', '#other'),
    canvasCSS + '{',
  ])
    assert.equal(attempt(s), undefined, s)
})

for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' reserves a fullscreen canvas only in eligible builds', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await setupCanvas(f, kind)
    const source = await f.read('index.html')
    const result = await f.run()
    assert.equal(result.reservedCanvases.length, 1)
    assert.equal(result.reservedCanvases[0].selector, '#sky')
    const file = result.reservedCanvases[0].importer
    assert.equal(await f.read('index.html'), source)
    for (const option of [{ mode: 'audit' }, { layoutStability: false }, { exclude: file }]) {
      assert.deepEqual((await f.run(option)).reservedCanvases, [])
    }
  })
  test(kind + ' late sections schedule large SVGs without encoding or changing their URL', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await setupSections(f, kind)
    const r = await f.run({ images: {} })
    assert.equal(r.sectionHints, kind === 'html' ? 2 : 1)
    assert.equal(r.deferredImages, r.sectionHints)
    assert.equal(r.encoded, 0)
    assert.equal(await f.read('dist/mockup.svg'), mockup)
    const ref = r.references.find((x) => x.scheduling === 'late')
    assert.deepEqual(ref.dimensions, [640, 320])
    assert.equal(ref.status, 'scheduled')
    assert.equal(ref.scheduledSource, 'public/mockup.svg')
    for (const option of [
      { images: { priority: false } },
      { images: { deferSections: false } },
      { exclude: 'public/mockup.svg' },
      { mode: 'audit' },
    ])
      assert.equal((await f.run(option)).sectionHints, 0)
  })
}

test('untrusted SVG dimensions, content-only viewBox and small files receive no inferred sizing', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const path = join(f.root, 'icon.svg')
  for (const file of [
    mockup.slice(0, 150),
    mockup.replace('640 320', '641 320'),
    mockup.replace('width="640"', 'width="100%"'),
    mockup.replace('width="640"', 'style="width:4px" width="640"'),
    '<!DOCTYPE svg>' + mockup,
    mockup.replace('width="640"', 'width="640" width="90"'),
  ]) {
    await f.put('icon.svg', file)
    assert.equal(await svgSize(path), undefined)
  }
  assert.throws(() => configure({ images: { deferSections: 'auto' } }), /deferSections/)
})

test('author loading choices, reordering, protected assets and ambiguous siblings are respected', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const page = await setupSections(f, 'html')
  for (const doc of [
    page.replace('class="hero"', 'class="card"'),
    page.replace('id="highlights"', 'id="highlights" class="order-first"'),
    page.replace('id="highlights"', 'id="highlights" hidden'),
    page.replace('class="gap"', 'class="hidden"'),
    page.replace('</head>', '<style>#highlights{order:-1}</style></head>'),
    page.replace('</head>', '<link rel="preload" href="/mockup.svg" as="image"></head>'),
    ...[
      'loading="eager"',
      'fetchpriority="high"',
      'onload="seen()"',
      'no-assettally',
      'width="32"',
      'style="width:50%"',
    ].map((a) => page.replace('<img ', '<img ' + a + ' ')),
  ]) {
    await f.put('index.html', doc)
    assert.equal((await f.run()).sectionHints, 0, doc.slice(0, 360))
  }
  const order =
    "import Highlights from './Highlights';const App=()=> <main><Hero/><Features/><Highlights/></main>"
  assert.deepEqual(lateImports(order, 'App.tsx'), ['./Highlights'])
  for (const doc of [
    order.replace('<Features/>', ''),
    order.replace('<Hero/>', '<Hero hidden/>'),
    order.replace('<Features/>', '{active&&<Features/>}'),
    order.replace('<Highlights/>', '<Highlights/><Highlights/>'),
  ])
    assert.deepEqual(lateImports(doc, 'App.tsx'), [])
})

test('a proven fixed CSS slot may defer a raster without changing its dimensions', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'index.html',
    '<style>.member img{width:9rem;height:9rem}</style><header class="hero"></header><section>features</section><section id="team"><div class="member"><img src="./source.png"></div></section>',
  )
  const r = await f.run({ images: {} })
  assert.equal(r.sectionHints, 1)
  assert.match(await f.read('dist/index.html'), /<img loading="lazy" src=/)
})
