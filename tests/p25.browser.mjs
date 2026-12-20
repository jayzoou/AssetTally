import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture } from './fixtures.mjs'
import { repeatedCards, repeatedSize } from './p25.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || x.name() === selected)) {
  test(
    engine.name() + ' uses the same sizes and selected image for Vue cards sharing a setup binding',
    async (t) => {
      const f = await fixture('vue')
      t.after(f.clean)
      await repeatedCards(f)
      const server = await preview({
        configFile: false,
        root: f.root,
        preview: { host: '127.0.0.1', port: 0 },
      })
      t.after(() => server.close())
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      const page = await browser.newPage({ viewport: { width: 390, height: 823 }, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(server.resolvedUrls.local[0], { waitUntil: 'load' })
      await page.waitForFunction(
        () => document.images.length === 4 && [...document.images].every((img) => img.complete),
        null,
        { timeout: 6000 },
      )
      const state = await page.evaluate(() =>
        [...document.images].map((i) => [i.sizes, i.currentSrc, i.naturalWidth, i.srcset]),
      )
      assert.match(await page.locator('main').innerText(), /keep/)
      assert.equal(new Set(state.map((x) => x[1])).size, 1)
      for (const [sizes, url, width, srcset] of state) {
        assert.equal(sizes, repeatedSize)
        assert.match(url, /\/assets\//)
        assert.ok(width > 0)
        assert.match(srcset, /240w/)
      }
      assert.deepEqual(errors, [])
    },
  )
}
