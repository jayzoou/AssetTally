import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { verify } from '../dist/verify.js'
import { fixture } from './fixtures.mjs'
import { setupCanvas, setupSections } from './p17.fixture.mjs'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || selected === x.name())) {
  test(engine.name() + ' initial canvas sizing and section scheduling', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['html', 'react', 'vue']) {
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await setupCanvas(f, kind)
        await f.run({ images: {} })
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage({ viewport: { width: 390, height: 823 } })
        t.after(() => page.close())
        const errors = [],
          requests = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('request', (r) => {
          if (r.resourceType() === 'image') requests.push(new URL(r.url()).pathname)
        })
        const url = server.resolvedUrls.local[0]
        await page.addInitScript(() => {
          const monitor = new MutationObserver(() => {
            const c = document.querySelector('canvas')
            if (!c) return
            window.initialCanvas = [c.width, c.height, c.clientWidth, c.clientHeight]
            monitor.disconnect()
          })
          monitor.observe(document, { childList: true, subtree: true })
        })
        await page.goto(url)
        await page.locator('body[data-ready=yes]').waitFor({ state: 'attached', timeout: 6500 })
        assert.deepEqual(await page.evaluate(() => window.initialCanvas), [300, 150, 390, 823])
        const box = await page.locator('canvas').evaluate((c) => {
          const result = [
            c.width,
            c.height,
            c.clientWidth,
            c.clientHeight,
            c.getContext('2d').getImageData(1, 1, 1, 1).data[3],
          ]
          c.width = 260
          c.height = 823
          return [...result, c.clientWidth]
        })
        assert.deepEqual(box, [390, 823, 390, 823, 255, 260])
        await setupSections(f, kind)
        await f.run({ images: {} })
        await page.goto(url)
        const portrait = page.locator('img[alt="preview"]').first()
        await portrait.waitFor({ state: 'attached' })
        const rect = () => portrait.evaluate((el) => [el.width, el.height, el.offsetTop])
        const before = await rect()
        assert.deepEqual(before.slice(0, 2), [374, 187])
        assert.deepEqual(requests, [])
        await portrait.scrollIntoViewIfNeeded()
        await page.waitForFunction(
          () => document.images[0]?.complete && document.images[0].naturalWidth === 640,
          undefined,
          { timeout: 6000 },
        )
        assert.deepEqual(await rect(), before)
        if (kind === 'html') {
          await page.locator('.modal').evaluate((node) => {
            node.hidden = false
            node.removeAttribute('aria-hidden')
          })
          await page.waitForFunction(() => document.images[1].naturalWidth === 640, undefined, {
            timeout: 6000,
          })
        }
        assert.deepEqual(requests, ['/mockup.svg'])
        assert.deepEqual(errors, [])
      })
    }
  })
}

if (selected === 'chromium' || selected === 'all')
  test('verification distinguishes viewport clipping from the actual dynamic canvas size', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await setupCanvas(f, 'html')
    async function measure(layoutStability) {
      await f.run({ layoutStability })
      const result = await verify(
        join(f.root, 'dist'),
        { viewports: [{ width: 390, height: 823 }], readySelector: 'body[data-ready=yes]' },
        join(f.root, 'metrics'),
      )
      const { stable, before } = result.pages[0].samples[0]
      assert.ok(stable)
      return before
    }
    const original = await measure(false)
    assert.ok(original.cls > 0.6)
    const cause = original.layoutShifts[0].sources.find((x) => x.selector === 'canvas#sky')
    assert.equal(cause.hint, 'canvas-resize')
    assert.deepEqual(
      cause.canvas.map((x) => x.box),
      [
        [1646, 823],
        [390, 823],
      ],
    )
    assert.deepEqual(
      cause.canvas.map((x) => x.bitmap),
      [
        [300, 150],
        [390, 823],
      ],
    )
    const fixed = await measure(true)
    assert.equal(fixed.cls, 0)
    assert.deepEqual(fixed.layoutShifts, [])
  })
