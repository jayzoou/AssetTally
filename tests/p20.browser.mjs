import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture } from './fixtures.mjs'
import { entryStyle } from './p20.fixture.mjs'
import { smallEntry } from './p22.fixture.mjs'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || x.name() === selected)) {
  test(
    engine.name() + ' preserves entry cascade and application startup without a second CSS request',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const setup of [entryStyle, smallEntry])
        for (const kind of ['react', 'vue', 'html'])
          await t.test(kind + ' ' + setup.name, async (t) => {
            const f = await fixture(kind)
            t.after(f.clean)
            await setup(f, kind)
            await f.put(
              'delay.css',
              (await f.read('delay.css')) + '#app{background-image:url(/hero.png);min-height:120px}',
            )
            for (const inlineCss of [false, 'auto']) {
              const page = await browser.newPage()
              t.after(() => page.close())
              const errors = [],
                requests = []
              page.on('pageerror', (e) => errors.push(e.message))
              page.on('response', (r) => {
                const path = new URL(r.url()).pathname
                // Firefox may revalidate the external baseline with If-None-Match.
                // Still reject any CSS request, including a 304, for the inline build.
                if (!inlineCss && r.status() === 304 && path.endsWith('.css') && requests.includes(path))
                  return
                if (!r.ok() && path !== '/favicon.ico')
                  errors.push([r.status(), path, r.request().resourceType()])
                requests.push(path)
              })
              const report = await f.run({ inlineCss, images: false }, { build: { manifest: false } })
              assert.equal(!!report.renderBlocking.inlinedStyle, !!inlineCss)
              if (setup === smallEntry && inlineCss)
                assert.equal(report.renderBlocking.styleDecision.reason, 'direct-entry')
              const server = await preview({
                root: f.root,
                configFile: false,
                preview: { host: '127.0.0.1', port: 0 },
              })
              try {
                requests.length = 0
                await page.goto(server.resolvedUrls.local[0])
                await page.waitForFunction(() => document.getElementById('app')?.textContent === 'AB', null, {
                  timeout: 10000,
                })
                await page.waitForFunction(
                  () => performance.getEntriesByType('resource').some((e) => e.name.endsWith('/hero.png')),
                  null,
                  { timeout: 10000 },
                )
                const result = await page
                  .locator('#app')
                  .evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).minHeight])
                assert.deepEqual(result, ['rgb(18, 52, 86)', '120px'])
                assert.deepEqual(errors, [])
                assert.equal(requests.filter((p) => p.endsWith('.css')).length, inlineCss ? 0 : 1)
                assert.equal(requests.filter((p) => p === '/hero.png').length, 1)
              } finally {
                await server.close()
              }
            }
          })
    },
  )
}
