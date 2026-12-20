import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import sharp from 'sharp'
import { cardImage } from './collections.fixture.mjs'
import { responsiveFixture } from './p12.fixture.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && engine.name() !== selected) continue
  test(engine.name() + ' responsive runtime selection, native loading and fallback', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue', 'html'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await responsiveFixture(f, kind)
        // A flat-color source can compress so well that a third width
        // fails the minimum savings guard. Use a textured alpha fixture.
        await f.put(
          'public/hero.png',
          await sharp(await cardImage())
            .resize(640)
            .png({ compressionLevel: 0 })
            .toBuffer(),
        )
        const base = '/gallery/'
        const r = await f.run({ images: {} }, { base })
        const server = await preview({
          root: f.root,
          configFile: false,
          base,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        for (const dpr of [2, 3]) {
          const page = await browser.newPage({
            viewport: { width: dpr === 3 ? 390 : 412, height: 823 },
            deviceScaleFactor: dpr,
          })
          t.after(() => page.close())
          const urls = [],
            errors = []
          page.on('pageerror', (e) => errors.push(e.message))
          page.on('request', (req) => {
            if (req.resourceType() === 'image') urls.push(req.url())
          })
          let current = 'hero.png'
          await page.route('**/data/list.json', (route) =>
            route.fulfill({ json: { items: [{ image: current }] } }),
          )
          for (const value of ['hero.png', 'hero.png?v=2']) {
            current = value
            urls.length = 0
            await page.goto(server.resolvedUrls.local[0])
            await page.waitForSelector('img', { state: 'attached', timeout: 5000 })
            const imgs = await page.evaluate(() =>
              Promise.all(
                [...document.images].map(async (img) => {
                  await img.decode()
                  return {
                    url: img.currentSrc,
                    srcset: img.srcset,
                    sizes: img.sizes,
                    display: img.getBoundingClientRect().width,
                  }
                }),
              ),
            )
            assert.equal(imgs.length, kind === 'react' ? 2 : 1)
            assert.equal(imgs.at(-1).display, 120)
            assert.deepEqual(urls, [imgs[0].url])
            for (const img of imgs) {
              assert.equal(img.url, urls[0])
              if (value === 'hero.png') {
                assert.equal(img.sizes, '120px')
                assert.ok(
                  img.srcset.includes(new URL(img.url).pathname + ' ' + 120 * dpr + 'w'),
                  JSON.stringify(img),
                )
                assert.ok(r.optimizedFiles.some((f) => img.url.endsWith(base + f.path)))
              } else {
                assert.equal(img.srcset, '')
                assert.equal(img.sizes, '')
                assert.ok(img.url.endsWith(base + value))
              }
            }
            assert.deepEqual(errors, [])
          }
          await page.close()
        }
      })
  })
}
