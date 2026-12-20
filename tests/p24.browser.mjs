import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture } from './fixtures.mjs'
import { lateEntry } from './p24.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || x.name() === selected)) {
  test(
    engine.name() + ' discovers a single entry without duplicate transfers or changing startup order',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const kind of ['react', 'vue', 'html'])
        await t.test(kind, async (t) => {
          const f = await fixture(kind)
          t.after(f.clean)
          await lateEntry(f, kind)
          const r = await f.run(
            {},
            { base: '/nested/', build: { manifest: false, chunkSizeWarningLimit: 1000 } },
          )
          const info = r.renderBlocking.entryDiscovery
          assert.equal(info.action, 'preload')
          const server = await preview({
            root: f.root,
            configFile: false,
            base: '/nested/',
            preview: { host: '127.0.0.1', port: 0 },
          })
          t.after(() => server.close())
          const transfers = [],
            failures = []
          // Observe the original URL before Vite's base middleware rewrites it.
          server.httpServer.prependListener('request', (req, res) => {
            if (req.url === info.script) res.on('finish', () => transfers.push(res.statusCode))
          })
          const page = await browser.newPage({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 3 })
          t.after(() => page.close())
          page.on('pageerror', (e) => failures.push(e.message))
          page.on('response', (r) => {
            if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) failures.push(r.url())
          })
          await page.goto(server.resolvedUrls.local[0])
          await page.waitForFunction(() => document.querySelector('#app')?.textContent === 'AB')
          const state = await page.evaluate(() => {
            const link = document.querySelector('link[rel=modulepreload]')
            const script = document.querySelector('script[type=module]')
            return [
              link.href === script.src,
              link.crossOrigin === script.crossOrigin,
              link.compareDocumentPosition(script) === Node.DOCUMENT_POSITION_FOLLOWING,
              window.__assetTallyTest?.length,
              getComputedStyle(document.querySelector('#app')).color,
            ]
          })
          assert.deepEqual(state, [true, true, true, 400000, 'rgb(18, 52, 86)'])
          assert.deepEqual(transfers, [200])
          assert.deepEqual(failures, [])
        })
    },
  )
}
