import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture, smallFixture } from './fixtures.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' small-image requests, geometry and original links', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['html', 'react', 'vue'])
      for (const edge of [48, 32])
        await t.test(kind + ' ' + edge + 'px', async (t) => {
          const f = await fixture(kind)
          t.after(f.clean)
          await smallFixture(f, kind)
          if (edge === 32) await f.put('bg.css', '.data-img{width:32px;height:auto;display:block}')
          const report = await f.run({ images: {} })
          assert.equal(report.variants, edge === 32 ? 2 : 1)
          const server = await preview({
            root: f.root,
            configFile: false,
            preview: { host: '127.0.0.1', port: 0 },
          })
          t.after(() => server.close())
          for (const dpr of edge === 32 ? [3] : [2, 3]) {
            const page = await browser.newPage({
              viewport: { width: 390, height: 800 },
              deviceScaleFactor: dpr,
            })
            try {
              const requests = [],
                errors = []
              page.on('request', (r) => {
                if (r.resourceType() === 'image') requests.push(r.url())
              })
              page.on('pageerror', (e) => errors.push(e.message))
              await page.goto(server.resolvedUrls.local[0])
              await page.waitForSelector('img.data-img')
              const inspect = () =>
                page.evaluate(() =>
                  Promise.all(
                    [...document.images].map(async (img) => {
                      await img.decode()
                      const { width, height } = img.getBoundingClientRect()
                      return {
                        width,
                        height,
                        current: img.currentSrc,
                        src: img.src,
                        sizes: img.sizes,
                        link: img.closest('section')?.querySelector('a')?.href,
                      }
                    }),
                  ),
                )
              const items = await inspect()
              assert.equal(items.length, 2)
              for (const item of items) {
                assert.equal(item.width, edge)
                assert.equal(item.height, edge)
                if (kind !== 'html') assert.equal(item.src, item.link)
              }
              assert.equal(items[0].sizes, edge + 'px')
              assert.equal(items[0].current === items[0].src, dpr === 3 && edge === 48)
              if (edge === 32) assert.ok(report.optimizedFiles.some((f) => items[0].current.endsWith(f.path)))
              assert.equal(items[1].sizes, edge === 32 ? '32px' : '')
              assert.equal(items[1].current, items[1].src)
              if (kind !== 'html') {
                await page.locator('button').click()
                assert.deepEqual(await inspect(), [items[1], items[0]])
              }
              assert.deepEqual(errors, [])
              assert.deepEqual(requests.sort(), items.map((i) => i.current).sort())
            } finally {
              await page.close()
            }
          }
        })
  })
}
