import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture, entryFixture } from './fixtures.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(
    engine.name() + ' loads the entry and hero once and defers a distant section until scroll',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const kind of ['react', 'vue'])
        await t.test(kind, async (t) => {
          const f = await fixture(kind)
          t.after(f.clean)
          await entryFixture(f, kind, false)
          const r = await f.run({ images: {} }, { base: '/store/' })
          assert.equal(r.entryBoosted, true)
          const server = await preview({
            root: f.root,
            configFile: false,
            base: '/store/',
            preview: { host: '127.0.0.1', port: 0 },
          })
          t.after(() => server.close())
          const page = await browser.newPage({
            viewport: { width: 390, height: 800 },
            deviceScaleFactor: 1.75,
            isMobile: engine !== firefox,
          })
          t.after(() => page.close())
          const requests = [],
            errors = []
          page.on('request', (r) => {
            if (r.resourceType() === 'image') requests.push(r.url())
          })
          page.on('pageerror', (e) => errors.push(e.message))
          await page.goto(server.resolvedUrls.local[0])
          const hero = page.locator('img[alt="Hero"]'),
            late = page.locator('img[alt="Pricing"]')
          await hero.evaluate((el) => el.decode())
          assert.equal(await page.locator('script[type="module"]').getAttribute('fetchpriority'), 'high')
          assert.equal(await hero.getAttribute('fetchpriority'), 'high')
          assert.equal(await late.getAttribute('loading'), 'lazy')
          const url = await hero.evaluate((el) => el.currentSrc)
          assert.deepEqual(requests, [url])
          const height = await late.evaluate((el) => el.offsetHeight)
          assert.ok(height > 0)
          await late.scrollIntoViewIfNeeded()
          // Firefox can resolve the scroll before it selects a lazy image.
          // Wait for the request to exist before asking the decoder for it.
          await page.waitForFunction(
            () => {
              const img = document.querySelector('img[alt="Pricing"]')
              return !!img?.currentSrc && img.complete && img.naturalWidth > 0
            },
            undefined,
            { timeout: 5000 },
          )
          await late.evaluate((el) => el.decode())
          assert.equal(await late.evaluate((el) => el.offsetHeight), height)
          assert.deepEqual(requests, [url, await late.evaluate((el) => el.currentSrc)])
          assert.deepEqual(errors, [])
        })
    },
  )
}
// Supply an existing Latin WOFF2 to exercise the native font loader.
// Keep the repository free of third-party fonts and network dependencies.
const fontFile = process.env.ASSETTALLY_TEST_WOFF2
if (fontFile)
  for (const engine of [chromium, webkit, firefox]) {
    if (selected !== 'all' && selected !== engine.name()) continue
    test(engine.name() + ' fetches the CSS font once with and without Vary: Origin', async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      const bytes = await readFile(fontFile)
      for (const vary of [false, true])
        for (const kind of ['react', 'vue', 'html'])
          await t.test(kind + (vary ? ' with Vary' : ' static'), async (t) => {
            const f = await fixture(kind)
            t.after(f.clean)
            await entryFixture(f, kind)
            await f.put('reading.woff2', bytes)
            const headers = vary ? { Vary: 'Origin' } : {}
            const report = await f.run(
              { images: false, fonts: { maxBytes: bytes.length } },
              { build: { assetsInlineLimit: 0 }, preview: { headers } },
            )
            if (vary) {
              assert.equal(report.criticalFont, undefined)
              assert.equal(report.fontSkipped, 'vary-origin')
            } else assert.equal(report.criticalFont.bytes, bytes.length)
            // Vite preview with CORS can send Vary: Origin, which splits WebKit's
            // cache between its CORS preload and its same-origin CSS request.
            const server = await preview({
              root: f.root,
              configFile: false,
              preview: { host: '127.0.0.1', port: 0, cors: false, headers },
            })
            t.after(() => server.close())
            const requests = []
            server.httpServer.on('request', (req) => {
              if (req.url.endsWith('.woff2')) requests.push(req.url)
            })
            const page = await browser.newPage()
            t.after(() => page.close())
            await page.goto(server.resolvedUrls.local[0])
            await page.waitForSelector('p.copy')
            const status = await page.evaluate(async () => {
              await document.fonts.ready
              return [...document.fonts].filter((x) => x.family === 'Reading').map((x) => x.status)
            })
            assert.deepEqual(status, ['loaded'])
            assert.equal(requests.length, 1)
            assert.match(requests[0], /reading-[\w-]+\.woff2$/)
            if (!vary) assert.equal(requests[0], report.criticalFont.href)
          })
    })
  }
