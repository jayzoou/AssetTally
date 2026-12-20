import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture, componentFixture } from './fixtures.mjs'
import { setupPortraits } from './p16.fixture.mjs'
import { styleSample } from './p20.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || x.name() === selected)) {
  test(engine.name() + ' resolves concurrent responsive metadata and CSS resource order', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue', 'html'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        if (kind === 'html') {
          await setupPortraits(f)
          await f.put('bg.css', (await f.read('bg.css')) + styleSample())
        } else await componentFixture(f, kind)
        const run = () =>
          f.run(kind === 'html' ? { images: { responsive: false } } : {}, { build: { manifest: false } })
        const cold = await run(),
          warm = await run()
        assert.equal(cold.buildId, warm.buildId)
        assert.equal(warm.encoded, 0)
        if (kind === 'html') {
          assert.equal(cold.renderBlocking.styleDecision.advancedHint, true)
          const html = await f.read('dist/index.html')
          assert.ok(html.indexOf('name="viewport"') < html.indexOf('rel="preload"'))
          assert.ok(html.indexOf('rel="preload"') < html.indexOf('<style>'))
        } else assert.equal(cold.concurrentPlans, 2)
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage({ viewport: { width: 390, height: 823 }, deviceScaleFactor: 3 })
        t.after(() => page.close())
        const errors = [],
          images = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('response', (r) => {
          const url = new URL(r.url()).pathname
          if (r.status() >= 400 && url !== '/favicon.ico') errors.push(url)
          if (r.request().resourceType() === 'image' && r.status() === 200) images.push(url)
        })
        await page.goto(server.resolvedUrls.local[0])
        if (kind === 'html') {
          const href = await page.locator('link[rel=preload][as=image]').getAttribute('href')
          assert.ok(
            (await page.locator('.masthead').evaluate((el) => getComputedStyle(el).backgroundImage)).includes(
              href,
            ),
          )
          assert.equal(images.filter((url) => url === href).length, 1)
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        }
        await page.waitForFunction(
          () =>
            document.images.length === 2 &&
            Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0),
          null,
          { timeout: 10000 },
        )
        if (kind !== 'html') {
          const actual = await page.locator('img').evaluateAll((list) =>
            list.map((img) => ({
              sizes: img.sizes,
              widths: Array.from(img.srcset.matchAll(/ (\d+)w\b/g), (m) => Number(m[1])),
            })),
          )
          const expected = warm.references
            .filter((r) => r.via)
            .map((r) => ({ sizes: r.sizes, widths: [...r.widths, r.dimensions[0]] }))
          assert.equal(expected.length, 2)
          assert.ok(expected.every((x) => x.widths[0] === 240 && x.widths.at(-1) === 960))
          assert.deepEqual(actual, expected)
        }
        assert.deepEqual(errors, [])
      })
  })
}
