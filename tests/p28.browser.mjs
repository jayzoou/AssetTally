import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { gated } from './p28.fixture.mjs'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, firefox, webkit]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' only requests the gated image once on home, with HTTP cache disabled', async (t) => {
    const { f, run } = await gated(t)
    const report = await run()
    assert.equal(report.priorityImages, 1)
    const server = await preview({
      root: f.root,
      base: '/app/',
      configFile: false,
      preview: { host: '127.0.0.1', port: 0 },
    })
    t.after(() => server.close())
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const suffix of ['other', '', '#skip']) {
      const page = await browser.newPage()
      const errors = [],
        requests = []
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('request', (r) => {
        if (r.resourceType() === 'image') requests.push(r.url())
      })
      await page.route('**/*', (r) => r.continue())
      await page.goto(server.resolvedUrls.local[0] + suffix)
      if (suffix !== 'other')
        await page.waitForFunction(() => document.querySelector('img')?.naturalWidth === 384)
      const probes = await page.evaluate(() =>
        [...document.querySelectorAll('link[rel=preload][as=image]')].map((el) => el.href),
      )
      if (suffix !== 'other') assert.equal(await page.locator('img').getAttribute('decoding'), 'async')
      assert.equal(requests.length, suffix === 'other' ? 0 : 1)
      assert.deepEqual(probes, suffix ? [] : [requests[0]])
      assert.deepEqual(errors, [])
      await page.close()
    }
  })
}
