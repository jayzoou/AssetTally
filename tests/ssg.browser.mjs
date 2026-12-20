import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { site } from './ssg.fixture.mjs'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  for (const kind of ['react', 'vue'])
    test(
      engine.name() + ' hydrates an optimized SidePages ' + kind + ' route next to static HTML and a SPA',
      async (t) => {
        const f = await site(t, kind, 'hybrid', ['/first/'])
        await f.run()
        const server = await preview({ root: f.root, preview: { host: '127.0.0.1', port: 0 } })
        t.after(() => server.close())
        const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
        t.after(() => browser.close())
        const page = await browser.newPage()
        const issues = [],
          requests = []
        page.on('pageerror', (e) => issues.push(e.message))
        page.on('console', (m) => {
          if (['warning', 'error'].includes(m.type())) issues.push(m.text())
        })
        page.on('response', (r) => {
          if (r.status() >= 400) issues.push(r.url())
          requests.push(r.url())
        })
        const origin = server.resolvedUrls.local[0]
        await page.goto(origin + 'first/')
        const button = page.locator('button')
        assert.equal(await button.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 0, 0)')
        await button.click()
        await page.getByText('first 1', { exact: true }).waitFor()
        assert.ok(!requests.some((f) => f.endsWith('.css')))
        await page.goto(origin + 'second/')
        assert.equal(await page.locator('script').count(), 0)
        assert.equal(await button.evaluate((el) => getComputedStyle(el).color), 'rgb(0, 0, 255)')
        await page.goto(origin + 'some-spa-path')
        await page.getByText('Client').waitFor()
        assert.deepEqual(issues, [])
      },
    )
}
