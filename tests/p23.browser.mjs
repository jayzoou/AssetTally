import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture } from './fixtures.mjs'
import { entryStyle, styleSample } from './p20.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((x) => selected === 'all' || x.name() === selected)) {
  test(
    engine.name() + ' preserves entry CSS and startup when eager images compete for discovery',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const kind of ['react', 'vue', 'html'])
        await t.test(kind, async (t) => {
          const f = await fixture(kind)
          t.after(f.clean)
          await entryStyle(f, kind)
          await f.put('delay.css', styleSample(1060))
          await f.put(
            'index.html',
            (await f.read('index.html')).replace(
              '</body>',
              '<img loading="eager" src="/hero.png"><img loading="eager" src="./source.png"></body>',
            ),
          )
          const r = await f.run({ images: false }, { build: { manifest: false } })
          assert.equal(r.renderBlocking.styleDecision.action, 'inline')
          assert.equal(r.renderBlocking.styleDecision.secondaryRequests, 2)
          const server = await preview({
            root: f.root,
            configFile: false,
            preview: { host: '127.0.0.1', port: 0 },
          })
          t.after(() => server.close())
          const page = await browser.newPage({ viewport: { width: 360, height: 823 }, deviceScaleFactor: 3 })
          t.after(() => page.close())
          const errors = [],
            styles = new Set()
          page.on('pageerror', (e) => errors.push(e.message))
          page.on('response', (r) => {
            const path = new URL(r.url()).pathname
            if (r.status() >= 400 && path !== '/favicon.ico') errors.push(path)
            if (path.endsWith('.css')) styles.add(path)
          })
          await page.goto(server.resolvedUrls.local[0])
          await page.waitForFunction(() => document.querySelector('#app')?.textContent === 'AB')
          assert.equal(
            await page.locator('#app').evaluate((el) => getComputedStyle(el).color),
            'rgb(18, 52, 86)',
          )
          assert.deepEqual(
            await page.evaluate(() => Array.from(document.images, (x) => x.naturalWidth)),
            [960, 960],
          )
          assert.equal(styles.size, 0)
          assert.deepEqual(errors, [])
        })
    },
  )
}
