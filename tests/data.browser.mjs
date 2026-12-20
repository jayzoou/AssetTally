import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture, dataFixture } from './fixtures.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(
    engine.name() + ' URL selection survives array reversal, ignores unknown values and preserves links',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const kind of ['react', 'vue'])
        for (const mode of ['direct', 'component', 'spread', 'record']) {
          await t.test(kind + ' ' + mode, async (t) => {
            const f = await fixture(kind)
            t.after(f.clean)
            await dataFixture(f, kind, mode)
            await f.put(
              'cards.ts',
              (await f.read('cards.ts')).replace(
                "image:'/other.png'}]",
                "image:'/other.png'},{id:'c',image:String('/hero.png')}]",
              ),
            )
            const report = await f.run({ images: {} })
            assert.equal(report.dataImages.responsive, 2)
            const server = await preview({
              root: f.root,
              configFile: false,
              preview: { host: '127.0.0.1', port: 0 },
            })
            t.after(() => server.close())
            const page = await browser.newPage({
              viewport: { width: 390, height: 900 },
              deviceScaleFactor: 2,
            })
            t.after(() => page.close())
            const requests = [],
              errors = []
            page.on('pageerror', (err) => errors.push(err.message))
            page.on('request', (req) => {
              if (req.resourceType() === 'image') requests.push(req.url())
            })
            await page.goto(server.resolvedUrls.local[0])
            const read = async () =>
              page.evaluate(async () => {
                const sections = Array.from(document.querySelectorAll('section'))
                return Promise.all(
                  sections.map(async (el) => {
                    const img = el.querySelector('img')
                    await img.decode()
                    const link = el.querySelector('a')
                    const width = img.getBoundingClientRect().width
                    const selected = img.srcset
                      .split(', ')
                      .find((entry) => entry.split(' ')[0] === new URL(img.currentSrc).pathname)
                      ?.split(' ')[1]
                    return {
                      key: link.textContent,
                      href: link.href,
                      url: img.currentSrc,
                      width,
                      selected: selected ?? '',
                      sizes: img.sizes,
                    }
                  }),
                )
              })
            await page.waitForSelector('section img', { timeout: 5000 })
            const first = await read()
            assert.deepEqual(
              first.map((x) => x.key),
              ['a', 'b', 'c'],
            )
            for (const row of first.slice(0, 2)) {
              assert.equal(row.sizes, '180px')
              assert.equal(row.selected, '360w')
              assert.equal(row.width, 180)
              assert.notEqual(row.href, row.url)
              assert.equal(requests.filter((u) => u === row.href).length, 0)
            }
            assert.notEqual(first[0].url, first[1].url)
            assert.equal(first[2].url, first[2].href)
            assert.equal(first[2].sizes, '')
            assert.equal(requests.length, 3, JSON.stringify(requests))
            await page.click('button')
            await page.waitForFunction(
              () => document.querySelector('section a')?.textContent === 'c',
              undefined,
              { timeout: 3000 },
            )
            assert.deepEqual(await read(), first.reverse())
            assert.deepEqual(errors, [])
            assert.doesNotMatch(await page.locator('body').innerHTML(), /assetTallyMeta/i)
          })
        }
    },
  )
}
