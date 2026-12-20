import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture, layoutFixture, backgroundFixture } from './fixtures.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' mobile CSS and preload agree on one network request', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['html', 'react', 'vue'])
      for (const background of [true, false, 'layers']) {
        await t.test(
          kind + (background === 'layers' ? ' gradient CSS' : background ? ' CSS' : ' img'),
          async (t) => {
            const f = await fixture(kind)
            t.after(f.clean)
            if (background === 'layers') {
              await backgroundFixture(
                f,
                kind,
                '.hero{height:220px;background:linear-gradient(#fff3,#0006),url("./source.png") no-repeat center center;background-size:cover}',
              )
            } else await (background ? backgroundFixture : layoutFixture)(f, kind)
            const report = await f.run({ images: {} }, { base: '/app/' })
            assert.equal(report.responsiveBackgrounds, background ? 1 : 0)
            assert.equal(report.priorityImages, background && kind !== 'html' ? 0 : 1)
            const server = await preview({
              root: f.root,
              configFile: false,
              base: '/app/',
              preview: { host: '127.0.0.1', port: 0 },
            })
            t.after(() => server.close())
            for (const [width, dpr] of [
              [390, 1.75],
              [480, 2],
              [481, 1],
              [390, 3],
              [1200, 1],
            ]) {
              const page = await browser.newPage({
                viewport: { width, height: 900 },
                deviceScaleFactor: dpr,
                isMobile: engine !== firefox && width <= 500,
              })
              try {
                const requests = [],
                  errors = []
                page.on('request', (r) => {
                  if (r.resourceType() === 'image' || /\.(?:webp|png)$/.test(r.url())) requests.push(r.url())
                })
                page.on('pageerror', (e) => errors.push(e.message))
                await page.goto(server.resolvedUrls.local[0])
                await page.waitForSelector('.hero')
                const info = await page.evaluate(async () => {
                  const el = document.querySelector('.hero')
                  if (el.tagName === 'IMG') await el.decode()
                  const link = [...document.querySelectorAll('link[as="image"]')].filter(
                    (x) => !x.media || matchMedia(x.media).matches,
                  )
                  return {
                    src: el.currentSrc ?? getComputedStyle(el).backgroundImage.split('"')[1],
                    bg: getComputedStyle(el).backgroundImage,
                    fit: getComputedStyle(el).backgroundSize,
                    width: el.getBoundingClientRect().width,
                    links: link.length,
                    href: link[0]?.href,
                    sizes: link[0]?.getAttribute('imagesizes'),
                    actual: el.sizes,
                  }
                })
                assert.equal(info.links, report.priorityImages)
                if (background) {
                  assert.equal(info.width, kind === 'html' ? width - 16 : width)
                  if (background === 'layers') {
                    assert.match(info.bg, /^linear-gradient\(.+\), url\(/)
                    assert.match(info.fit, /^cover(?:, cover)?$/)
                  }
                  const mobile = width <= 480 && dpr <= 2
                  const row = report.references.find((x) => x.background)
                  const expected = mobile ? row.variantsBytes : row.replacementBytes
                  const file = report.optimizedFiles.find((x) => x.bytes === expected)
                  assert.equal(new URL(info.src).pathname, '/app/' + file.path)
                  if (info.links) assert.equal(info.href, info.src)
                } else {
                  assert.equal(info.sizes, info.actual)
                  assert.equal(info.width, width >= 720 ? width / 2 : width)
                }
                assert.deepEqual(requests, [info.src], JSON.stringify({ width, dpr, requests, info }))
                assert.deepEqual(errors, [])
              } finally {
                await page.close()
              }
            }
          },
        )
      }
  })
}
