import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { verify } from '../dist/verify.js'
import { fixture } from './fixtures.mjs'
import { overlay, setupLoader, setupPortraits } from './p16.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const shell = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="./bg.css"></head><body style="margin:0"><main>Ready</main><div id="splash" class="app-loader">Loading</div>`
for (const engine of [chromium, webkit, firefox].filter((e) => selected === 'all' || selected === e.name())) {
  test(
    engine.name() + ' schedules only the shared background, reserves portraits and preserves exit geometry',
    async (t) => {
      const f = await fixture()
      t.after(f.clean)
      await setupPortraits(f)
      await f.run({ images: { responsive: false } })
      const server = await preview({
        root: f.root,
        configFile: false,
        preview: { port: 0, host: '127.0.0.1' },
      })
      t.after(() => server.close())
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      const p = await browser.newPage({ viewport: { width: 390, height: 800 } })
      const urls = []
      p.on('request', (r) => {
        if (r.resourceType() === 'image') urls.push(r.url())
      })
      const home = server.resolvedUrls.local[0]
      await p.goto(home)
      const rects = () =>
        p.locator('img').evaluateAll((xs) => xs.map((x) => [x.width, x.height, x.offsetTop]))
      const before = await rects()
      assert.deepEqual(
        before.map((r) => r.slice(0, 2)),
        [
          [120, 120],
          [120, 120],
        ],
      )
      assert.equal(urls.length, 1)
      await p.locator('img').last().scrollIntoViewIfNeeded()
      await p.waitForFunction(() => Array.from(document.images).every((x) => x.complete && x.naturalWidth))
      assert.deepEqual(await rects(), before)
      assert.equal(new Set(urls).size, 3)
      assert.equal(urls.length, 3)
      await f.put('bg.css', overlay)
      await f.put('index.html', shell)
      const measure = async (layoutStability) => {
        await f.run({ layoutStability })
        await p.goto(home)
        return p.locator('#splash').evaluate(async (el) => {
          const top = () => el.getBoundingClientRect().top
          const from = top()
          el.classList.add('app-loader-exit')
          const [animation] = el.getAnimations()
          animation.pause()
          await animation.ready
          animation.currentTime = 600
          const mid = top()
          animation.finish()
          return [from, mid, top()]
        })
      }
      const beforeMotion = await measure(false)
      const motion = await measure(true)
      assert.equal(beforeMotion[0], -100)
      assert.equal(beforeMotion[2], -1000)
      for (const [i, y] of beforeMotion.entries()) assert.ok(Math.abs(motion[i] - y) < 2, String(motion))
    },
  )

  test(engine.name() + ' Vue loader consumes a single logo request under a nested base', async (t) => {
    const f = await fixture('vue')
    t.after(f.clean)
    await setupLoader(f)
    await f.run({}, { base: '/site/' })
    const server = await preview({
      root: f.root,
      base: '/site/',
      configFile: false,
      preview: { port: 0, host: '127.0.0.1' },
    })
    t.after(() => server.close())
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    const p = await browser.newPage()
    const requests = []
    p.on('request', (r) => {
      if (r.url().endsWith('logo.png')) requests.push(new URL(r.url()).pathname)
    })
    await p.goto(server.resolvedUrls.local[0])
    await p.waitForSelector('.app-loader-exit', { state: 'attached', timeout: 5000 })
    assert.deepEqual(requests, ['/site/logo.png'])
  })
}

if (selected === 'chromium' || selected === 'all')
  test('verify identifies the moving overlay, bounds attribution and confirms the fix', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await f.put('bg.css', overlay)
    await f.put(
      'index.html',
      shell +
        `<script>
 const loader=document.querySelector('#splash')
 loader.addEventListener('transitionend',()=>document.body.id='ready')
 setTimeout(()=>loader.classList.add('app-loader-exit'),250)
 </script></body></html>`,
    )
    const measure = async (layoutStability) => {
      await f.run({ layoutStability })
      const result = await verify(
        join(f.root, 'dist'),
        { viewports: [{ width: 390, height: 800 }], readySelector: '#ready', budgets: { cls: 0.1 } },
        join(f.root, 'check'),
      )
      const { before, stable } = result.pages[0].samples[0]
      assert.equal(stable, true)
      return before
    }
    const a = await measure(false)
    assert.ok(a.cls > 0.1)
    assert.ok(a.layoutShifts.length > 0 && a.layoutShifts.length <= 8)
    assert.ok(a.layoutShifts[0].score > 0)
    const culprit = a.layoutShifts[0].sources.find((s) => s.selector.includes('#splash'))
    assert.equal(culprit.hint, 'fixed-overlay')
    assert.notDeepEqual(culprit.from, culprit.to)
    const b = await measure(true)
    assert.equal(b.cls, 0)
    assert.deepEqual(b.layoutShifts, [])
  })

if (selected === 'chromium' || selected === 'all')
  test('verification includes in-flight lazy images in the scrolled total', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await f.put(
      'index.html',
      `<!doctype html><meta name="viewport" content="width=device-width"><h1>Hello</h1>
 <div style="height:5800px"></div><img loading="lazy" width="200" height="100" src="/hero.png">`,
    )
    await f.run({ images: false })
    const result = await verify(
      join(f.root, 'dist'),
      { viewports: [{ width: 390, height: 800 }] },
      join(f.root, 'check'),
    )
    const { before, after, stable } = result.pages[0].samples[0]
    assert.equal(stable, true)
    assert.equal(before.imageBytes, 0)
    assert.ok(after.imageBytes > 1000000)
    assert.equal(after.images[0].naturalWidth, 960)
  })
