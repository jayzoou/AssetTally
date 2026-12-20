import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { collectionFixture } from './collections.fixture.mjs'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' maps shared collection props by current URL across view changes', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await collectionFixture(f, kind)
        const r = await f.run({ images: {} })
        assert.equal(r.imageAssets.responsive, 2)
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75 })
        t.after(() => page.close())
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.goto(server.resolvedUrls.local[0])
        const read = async (alt) => {
          const img = page.locator('img[alt="' + alt + '"]')
          await img.waitFor()
          return img.evaluate(async (el) => {
            await el.decode()
            return {
              href: el.closest('a').getAttribute('href'),
              url: new URL(el.currentSrc).pathname,
              sizes: el.sizes,
              set: el.srcset,
            }
          })
        }
        const a = await read('A'),
          b = await read('B'),
          c = await read('C')
        assert.equal(a.href, '/hero.png')
        assert.equal(b.href, '/second.png')
        assert.equal(a.sizes, '180px')
        assert.notEqual(a.url, b.url)
        assert.ok(a.set.includes(a.url) && b.set.includes(b.url))
        // A dynamic row may reuse a known URL. Its link must remain original.
        assert.equal(c.href, '/hero.png')
        assert.equal(c.url, a.url)
        await page.locator('button').click()
        assert.deepEqual(await read('E'), b)
        await page.locator('button').click()
        assert.deepEqual(await read('A'), a)
        assert.deepEqual(errors, [])
      })
  })
}
