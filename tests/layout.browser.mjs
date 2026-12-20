import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { fixture, layoutFixture, responsiveComponent, containerFixture } from './fixtures.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, firefox, webkit]) {
  if (selected !== 'all' && engine.name() !== selected) continue
  test(engine.name() + ' automatic selection and layout before the response arrives', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['html', 'vue', 'react'])
      for (const mode of ['viewport', 'grid', 'flex'])
        await t.test(kind + ' ' + mode, async (t) => {
          const f = await fixture(kind)
          t.after(f.clean)
          if (mode === 'viewport') await layoutFixture(f, kind)
          else await containerFixture(f, kind, mode)
          const report = await f.run({ images: {} }, { base: '/shop/' })
          const server = await preview({
            root: f.root,
            configFile: false,
            base: '/shop/',
            preview: { host: '127.0.0.1', port: 0 },
          })
          t.after(() => server.close())
          const descriptor = report.references.find((r) => r.layout)
          for (const [width, dpr, expected] of mode !== 'viewport'
            ? [
                [390, 2],
                [412, 3, mode === 'grid' ? 592 : 560],
                [430, 3, mode === 'grid' ? 592 : 560],
                [719, 1],
                [720, 1],
                [1100, 1],
              ]
            : [
                [390, 2, 800],
                [750, 1, 416],
                [1440, 2, 1200],
              ]) {
            const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: dpr })
            const requests = []
            const errors = []
            const gate = Promise.withResolvers()
            page.on('pageerror', (err) => errors.push(err.message))
            page.on('request', (r) => {
              if (r.resourceType() === 'image') requests.push(r.url())
            })
            await page.route('**/*', async (r) => {
              if (r.request().resourceType() === 'image') await gate.promise
              await r.continue()
            })
            const rect = () =>
              page.evaluate(() => {
                const img = document.querySelector('img.hero')
                const box = img.getBoundingClientRect()
                return [box.width, box.height, document.querySelector('p').getBoundingClientRect().top]
              })
            try {
              // Firefox can briefly expose the previous page's viewport after
              // switching device scale. Verify emulation before any preload.
              if (engine === firefox)
                await page.waitForFunction(
                  ([w, scale]) => innerWidth === w && devicePixelRatio === scale,
                  [width, dpr],
                  { timeout: 5000 },
                )
              await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
              await page.waitForSelector('img.hero', { timeout: 5000 })
              const before = await rect()
              gate.resolve()
              const picked = await page.evaluate(async () => {
                const img = document.querySelector('img.hero')
                await img.decode()
                return [img.currentSrc, img.srcset, img.getAttribute('width'), img.getAttribute('height')]
              })
              const [url, set, w, h] = picked
              assert.deepEqual([w, h], ['1200', '600'])
              const gap = width < 720 ? 12 : 16
              const columns = mode === 'grid' && width >= 720 ? 3 : 2
              const allocated =
                (Math.min(width, 920) - 32 - gap * (columns - 1)) / columns - (mode === 'flex' ? 8 : 0)
              const slot = mode === 'viewport' ? (width < 720 ? width : width / 2) : allocated
              assert.ok(Math.abs(before[0] - slot) < 0.05, JSON.stringify({ before, slot }))
              assert.ok(Math.abs(before[1] - slot / 2) < 0.05)
              // WebKit rounds density-corrected image dimensions to 1/64 CSS px.
              const after = await rect()
              assert.ok(
                before.every((value, i) => Math.abs(value - after[i]) < 0.05),
                JSON.stringify({ before, after }),
              )
              assert.match(new URL(url).pathname, /^\/shop\/assets\//)
              const candidate = set
                .split(',')
                .map((s) => s.trim().split(/\s+/))
                .find(([src]) => new URL(src, page.url()).href === url)
              const target = expected ?? [...descriptor.widths, 1200].find((w) => w >= slot * dpr)
              assert.equal(candidate?.[1], target + 'w', kind + ' at ' + width + 'px DPR ' + dpr + ' ' + set)
              assert.deepEqual(requests, [url])
              assert.deepEqual(errors, [])
            } finally {
              gate.resolve()
              await page.close()
            }
          }
        })
  })
}

for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && engine.name() !== selected) continue
  test(engine.name() + ' cross-component responsive selection and switching', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await responsiveComponent(f, kind)
        const base = '/nested/'
        const r = await f.run({ images: {} }, { base })
        assert.equal(r.componentImages.responsive, 1)
        const server = await preview({
          root: f.root,
          configFile: false,
          base,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 })
        t.after(() => page.close())
        const errors = [],
          requests = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('response', (res) => {
          if (res.status() >= 400) errors.push(res.url())
        })
        page.on('request', (req) => {
          if (req.resourceType() === 'image') requests.push(req.url())
        })
        await page.goto(server.resolvedUrls.local[0])
        const read = async (expected) => {
          await page.waitForFunction(
            (n) =>
              document.images.length === 2 &&
              Array.from(document.images).filter((i) => i.srcset).length === n &&
              Array.from(document.images).every((i) => i.complete && i.dataset.ready === 'yes'),
            expected,
            { timeout: 4500 },
          )
          return page.evaluate(() =>
            Array.from(document.images, (i) => ({
              src: i.src,
              url: i.currentSrc,
              set: i.srcset,
              sizes: i.sizes,
              width: i.getAttribute('width'),
              height: i.getAttribute('height'),
              w: i.width,
              h: i.height,
            })),
          )
        }
        const [a, b] = await read(1)
        assert.equal(a.sizes, '100vw')
        assert.equal(a.width, '1200')
        assert.equal(a.height, '600')
        assert.equal(a.w, 390)
        assert.ok(Math.abs(a.h - 195) <= 1)
        assert.equal(
          a.set
            .split(', ')
            .find((v) => v.endsWith('800w'))
            .split(' ')[0],
          new URL(a.url).pathname,
        )
        assert.equal(b.set, '')
        assert.equal(b.width, null)
        assert.ok(b.url.endsWith('/nested/hero.png'))
        assert.notEqual(a.url, a.src)
        assert.deepEqual(requests.sort(), [a.url, b.url].sort())
        assert.doesNotMatch(await page.locator('body').innerHTML(), /assetTallyMeta/i)
        await page.locator('button').click()
        const [swap] = await read(0)
        assert.equal(swap.url, b.url)
        assert.equal(swap.width, null)
        assert.equal(swap.sizes, '')
        await page.locator('button').click()
        assert.deepEqual((await read(1))[0], a)
        assert.deepEqual(errors, [])
      })
  })
}
