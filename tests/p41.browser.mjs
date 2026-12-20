import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, markup } from './fixtures.mjs'
import { verify, verificationLines } from '../dist/verify.js'

if (['chromium', 'all'].includes(process.env.ASSETTALLY_BROWSER ?? 'chromium')) {
  const viewports = [{ width: 800, height: 600 }]
  test('verification waits through a painted splash and captures late scrolling images', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const dir = join(f.root, 'public')
    await f.put(
      'public/index.html',
      markup +
        `<div style="position:fixed;inset:0;background:white;z-index:20" class="preloader-window">Loading...</div>
  <main class="preloader-content-wrapper" style="height:1600px"></main>
  <script>
    setTimeout(()=>{document.querySelector('main').innerHTML='<h1>Loaded</h1><img width="320" height="160" src="hero.png">';},1100)
    setTimeout(()=>document.querySelector('.preloader-window').remove(),1900)
    addEventListener('scroll',()=>setTimeout(()=>{const img=new Image();img.src='hero.png?late';img.style='position:fixed;bottom:0';document.body.append(img)},150),{once:true})
  </script>`,
    )
    const report = await verify(dir, { viewports }, join(f.root, 'check'))
    const s = report.pages[0].samples[0]
    assert.equal(report.status, 'passed')
    assert.ok(s.readiness.initial.sawLoader)
    assert.ok(s.before.lcp > 0)
    assert.equal(s.before.images.length, 1)
    assert.ok(s.before.images[0].naturalWidth > 0)
    assert.equal(s.after.images.length, 2)
    assert.ok(s.after.imageBytes > s.before.imageBytes)
  })
  test('blocked scripts, requests and images are inconclusive, independent exceptions and missing local files fail', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const dir = join(f.root, 'public')
    const content =
      markup +
      `<h1>Ready</h1><script src="https://cdn.invalid/libs/library.min.js?secret=1"></script>
    <script>Library.render()</script><script>fetch('https://collector.invalid/hit?secret=2')</script>
    <img src="https://media.invalid/file.png?secret=3">`
    await f.put('public/index.html', content)
    const run = () => verify(dir, { viewports }, join(f.root, 'reports'))
    const report = await run()
    const page = report.pages[0]
    assert.equal(report.status, 'inconclusive')
    assert.deepEqual(page.issues, [])
    assert.equal(page.observed, false)
    assert.equal(page.impact, undefined)
    assert.ok(page.reasons.includes('external-blocked'))
    assert.deepEqual(page.samples[0].interference.map((x) => x.kind).sort(), ['fetch', 'script'])
    assert.match(verificationLines(report)[0], /possible-external-error/)
    assert.doesNotMatch(JSON.stringify(report), /secret=/)
    await f.put(
      'public/index.html',
      content + '<script>throw new Error("local")</script><img src="/not-found.png">',
    )
    const failure = await run()
    assert.equal(failure.status, 'failed')
    assert.ok(failure.pages[0].issues.includes('script error'))
    assert.ok(failure.pages[0].issues.includes('404 /not-found.png'))
  })
  test('offscreen busy widgets and hidden loaders do not prevent a usable observation', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await f.put(
      'public/index.html',
      markup +
        '<h1>Ready</h1><div class="loading" style="display:none">Loading</div><div style="margin-top:1300px" aria-busy="true">Widget</div>',
    )
    const report = await verify(join(f.root, 'public'), { viewports }, join(f.root, 'reports'))
    assert.equal(report.status, 'passed')
    assert.deepEqual(report.pages[0].reasons, [])
  })
}
