import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.mjs'
import { base, exit, overlay, sfc, setupLoader, setupPortraits } from './p16.fixture.mjs'
import { loaderProof, stabilizeOverlay } from '../dist/stability.js'
import { configure } from '../dist/config.js'

test('fixed exit preserves the vh fallback, offsets and timing curve', () => {
  const result = stabilizeOverlay(overlay)
  assert.deepEqual(result.selectors, ['.app-loader.app-loader-exit'])
  assert.equal(
    result.edits.toString(),
    base +
      '.app-loader.app-loader-exit{transform:translateY(calc(-125vh + 12.5vh));transform:translateY(calc(-125vh + 12.5svh));transition:1.2s transform cubic-bezier(0.68,-0.55,0.265,1.55);}',
  )
  const proof = loaderProof(sfc, 'App.vue')
  assert.equal(proof.name, 'app-loader')
  const nested = base.slice(0, -1) + '&-in{transition:none!important;opacity:0}&-exit' + exit + '}'
  assert.match(stabilizeOverlay(nested, proof).edits.toString(), /translateY/)
  assert.equal(stabilizeOverlay(nested), undefined)
  assert.throws(() => configure({ layoutStability: 'true' }), /layoutStability/)
})

test('ambiguous geometry, author transforms, events and dynamic root styles are left alone', () => {
  for (const css of [
    overlay.replace('fixed', 'absolute'),
    overlay.replace('100vw', '30vw'),
    overlay.replace('125vh', '50vh'),
    overlay.replace('12.5svh', '20svh'),
    overlay.replace('.app-loader.app-loader-exit', '.app-loader-exit'),
    overlay.replace('top cubic', 'all cubic'),
    overlay.replace('top cubic', 'top 1s, left cubic'),
    overlay.replace('top:-125vh', 'top:var(--target)'),
    overlay.replace('teal', 'teal;transform:scale(2)'),
    overlay.replace('teal', 'teal;bottom:0'),
    overlay.replace('teal', 'teal;animation:fade 1s'),
    overlay + '@media(min-width:600px){.app-loader{top:5px}}',
    overlay + '.app-loader.app-loader-exit{translate:10px}',
    overlay.replace('teal', 'teal!important'),
    overlay + '{',
  ])
    assert.equal(stabilizeOverlay(css), undefined, css)
  for (const attr of ['@transitionend="done"', 'style="transform:scale(1)"', 'no-assettally'])
    assert.equal(loaderProof(sfc.replace('<div ', '<div ' + attr + ' '), 'App.vue'), undefined)
  assert.equal(loaderProof(sfc.replace('scoped', ''), 'App.vue'), undefined)
})

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' combines CSS overlay edits with image rewrites, respects exclusions and audit', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await f.put('bg.css', overlay + '.bg{background:url(./source.png)}')
    const css = async () =>
      (
        await Promise.all((await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)))
      ).join('')
    const report = await f.run({ images: {} })
    assert.equal(report.stabilizedOverlays.length, 1)
    assert.match(await css(), /translateY|translate\(/)
    assert.match(await css(), /\.webp/)
    for (const extra of [{ layoutStability: false }, { mode: 'audit' }, { exclude: 'bg.css' }]) {
      assert.deepEqual((await f.run(extra)).stabilizedOverlays, [])
      assert.doesNotMatch(await css(), /translate/)
    }
  })

test('scoped Vue loader does not schedule its logo ahead of critical JS or CSS', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await setupLoader(f)
  const run = (options = {}) => f.run(options, { base: '/site/' })
  const r = await run()
  assert.equal(r.stabilizedOverlays.length, 1)
  assert.doesNotMatch(await f.read('dist/index.html'), /as="image"/)
  assert.equal((await run({ images: false })).stabilizedOverlays.length, 1)
  for (const option of [{ layoutStability: false }, { exclude: 'App.vue' }, { mode: 'audit' }])
    assert.deepEqual((await run(option)).stabilizedOverlays, [])
  await f.put('App.vue', (await f.read('App.vue')).replace('<div ', '<div @transitionend="out=false" '))
  assert.deepEqual((await run()).stabilizedOverlays, [])
})

test('shared masthead and CTA only preload with proven late portraits and matching final URLs', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const page = await setupPortraits(f)
  const run = (extra = {}) => f.run({ images: { responsive: false }, ...extra }, { base: '/shop/' })
  const r = await run()
  assert.equal(r.deferredImages, 2)
  assert.equal(r.priorityImages, 1)
  const html = await f.read('dist/index.html')
  assert.equal((html.match(/loading="lazy"/g) ?? []).length, 2)
  assert.equal((html.match(/width="500" height="500"/g) ?? []).length, 2)
  assert.match(html, /fetchpriority="high" href="\/shop\/assets\//)
  for (const change of [
    page.replace('testimonials', 'hero-carousel'),
    page.replace('section class="gap"', 'article class="gap"'),
    page.replace('src="./blue', 'loading="eager" src="./blue'),
    page.replace('src="./blue', 'no-assettally src="./blue'),
    page.replace('src="./blue', 'onload="run()" src="./blue'),
    page.replace('src="./blue', 'fetchpriority="low" src="./blue'),
    page.replace('img-fluid', 'plain'),
    page.replace('width="500"', 'width="150"'),
  ]) {
    await f.put('index.html', change)
    const report = await run()
    assert.equal(report.deferredImages, 0)
    assert.equal(report.priorityImages, 0)
  }
  await f.put('index.html', page)
  assert.equal((await run({ images: { priority: false } })).deferredImages, 0)
})

test('native inline styles remain script-free', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'index.html',
    '<!doctype html><html><head><style>' +
      overlay +
      '</style></head><body><div class="app-loader"></div></body></html>',
  )
  const report = await f.run()
  assert.equal(report.stabilizedOverlays.length, 1)
  const html = await f.read('dist/index.html')
  assert.doesNotMatch(html, /<script/)
  assert.match(html, /translate/)
})
