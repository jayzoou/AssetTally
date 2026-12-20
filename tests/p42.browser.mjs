import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, markup } from './fixtures.mjs'
import { verify, verificationLines } from '../dist/verify.js'

if (['chromium', 'all'].includes(process.env.ASSETTALLY_BROWSER ?? 'chromium')) {
  const viewports = [{ width: 800, height: 600 }]
  const api = {
    url: 'https://api.invalid/visit?key=secret',
    method: 'POST',
    body: '{"title":"ready"}',
    type: 'json',
  }
  const css = { url: 'https://cdn.invalid/font.css', type: 'css', body: 'body{background:white}' }
  const source =
    markup +
    '<link rel="stylesheet" href="' +
    css.url +
    '"><h1>Content</h1><script>fetch("' +
    api.url +
    '",{method:"POST",headers:{"Content-Type":"application/json"},body:"private"}).then(async r=>{if(r.ok) document.querySelector("h1").innerText=(await r.json()).title})</script>'
  async function page(t, content) {
    const f = await fixture()
    t.after(f.clean)
    await f.put('public/index.html', content)
    return {
      f,
      run: (settings = {}, name = 'report') =>
        verify(join(f.root, 'public'), { viewports, ...settings }, join(f.root, name)),
    }
  }
  test('transparent-to-pointer overlay with a long delay and newly appended scroll section are fully observed', async (t) => {
    const { run } = await page(
      t,
      markup +
        `<h1>intro</h1><div class="loading-mask" style="position:fixed;inset:0;pointer-events:none;background:#fff">Waiting</div><main style="height:1300px"></main>
   <script>
    setTimeout(()=>{document.querySelector('.loading-mask').remove();document.querySelector('main').innerHTML='<img width="260" src="hero.png">'},2200)
    addEventListener('scroll',function extend(){
       if (scrollY+innerHeight < document.documentElement.scrollHeight-1) return
       removeEventListener('scroll',extend)
       fetch('https://api.invalid/more').then(()=>{document.querySelector('main').style.height='2400px'})
    })
   </script>`,
    )
    const result = await run({
      mocks: [{ url: 'https://api.invalid/more', type: 'text', body: 'ok', delayMs: 500 }],
    })
    const s = result.pages[0].samples[0]
    assert.equal(result.status, 'passed')
    assert.ok(s.readiness.initial.sawLoader)
    assert.ok(s.readiness.extended)
    assert.equal(s.before.images.length, 1)
    assert.ok(s.before.images[0].naturalWidth > 0)
    assert.equal(result.pages[0].reliability.level, 'limited')
  })
  test('exact offline POST, delayed JSON and CSS support comparisons only for matching fixture sets', async (t) => {
    const { run, f } = await page(t, source)
    const mocks = [{ ...api, delayMs: 200 }, css]
    const baseline = join(f.root, 'baseline', 'verify.json')
    const first = await run({ mocks, runs: 3 }, 'baseline')
    assert.equal(first.status, 'passed')
    assert.equal(first.pages[0].samples[0].mocked.length, 2)
    assert.doesNotMatch(JSON.stringify(first), /secret|private|background:white/)
    const repeated = await run({ mocks: [...mocks].reverse(), runs: 3, baseline })
    assert.equal(repeated.pages[0].comparison.bytes, 'unchanged')
    assert.equal(repeated.pages[0].impact.initial.savedBytes, 0)
    assert.match(verificationLines(repeated)[0], /simulated/)
    const changed = await run({ mocks: [api, css], runs: 3, baseline })
    assert.equal(changed.status, 'inconclusive')
    assert.ok(changed.pages[0].reasons.includes('baseline-mismatch'))
    assert.equal(changed.pages[0].delta, undefined)
    const error = await run({ mocks: [{ ...api, status: 503 }, css] })
    assert.equal(error.status, 'inconclusive')
    assert.ok(error.pages[0].reasons.includes('mock-http-error'))
    const html = await f.read('report/report.html')
    assert.match(html, /mock-http-error/)
    assert.match(html, /Simulated responses/)
    assert.doesNotMatch(html, /secret|private|Improved|Regressed/)
    const budget = await run({ mocks: [{ ...api, status: 503 }, css], budgets: { bytes: 1 } })
    assert.equal(budget.status, 'failed')
    const partial = await run({ mocks: [css] })
    assert.equal(partial.status, 'inconclusive')
    assert.deepEqual(partial.pages[0].samples[0].blocked, ['api.invalid'])
  })
  test('Vite config only can wait for a silent late mount without deploying the fixtures', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await f.put(
      'index.html',
      markup +
        '<h1>Shell</h1><script>setTimeout(()=>{const img=new Image();img.src="hero.png";document.body.append(img)},1600)</script>',
    )
    const plain = await f.run()
    const checked = await f.run({ verify: { strict: true, viewports, quietMs: 1900, mocks: [api] } })
    assert.equal(checked.buildId, plain.buildId)
    const report = JSON.parse(await f.read('.assettally/verify.json'))
    assert.equal(report.pages[0].samples[0].before.images.length, 1)
    assert.doesNotMatch(await f.read('dist/index.html'), /api.invalid|secret/)
  })
}
