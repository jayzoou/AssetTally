import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { fixture } from './fixtures.mjs'
import { manifest, rows } from './p19.fixture.mjs'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((e) => selected === 'all' || selected === e.name())) {
  test(engine.name() + ' batches startup JSON only while the manifest matches', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue', 'html'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await manifest(f, kind)
        await f.run({ images: {} })
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage()
        t.after(() => page.close())

        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        let changed = false,
          active = 0,
          peak = 0
        const requests = []
        let firstBatch
        const gate = new Promise((resolve) => {
          firstBatch = resolve
        })
        await page.route('**/*.json', async (route) => {
          const path = new URL(route.request().url()).pathname
          requests.push(path)
          if (path === '/list.json')
            return route.fulfill({ json: { parts: changed ? [...rows].reverse() : rows } })
          active++
          peak = Math.max(peak, active)
          if (!changed && active === 4) firstBatch()
          if (!changed && path !== rows.at(-1).jsonPath)
            await Promise.race([gate, new Promise((r) => setTimeout(r, 2000))])
          if (changed) await new Promise((r) => setTimeout(r, 30))
          active--
          await route.continue()
        })
        for (const stale of [false, true]) {
          changed = stale
          peak = 0
          requests.length = 0
          await page.goto(server.resolvedUrls.local[0])
          await page.waitForFunction(
            (txt) => document.querySelector('#app')?.textContent === txt,
            changed ? 'EDCBA' : 'ABCDE',
            { timeout: 8000 },
          )
          assert.deepEqual(errors, [])
          assert.equal(peak, changed ? 1 : 4)
          assert.equal(requests[0], '/list.json')
          const paths = rows.map((r) => r.jsonPath)
          if (changed) assert.deepEqual(requests.slice(1), paths.reverse())
          else {
            assert.equal(requests.at(-1), paths.at(-1))
            assert.deepEqual(requests.slice(1).sort(), paths)
          }
        }
      })
  })
}
