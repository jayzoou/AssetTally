import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'
import { preview } from 'vite'
import { verify } from '../dist/verify.js'
import { fixture } from './fixtures.mjs'
import { startup } from './p18.fixture.mjs'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
for (const engine of [chromium, firefox, webkit].filter((e) => selected === 'all' || selected === e.name())) {
  test(engine.name() + ' startup work overlaps without duplicate requests', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue', 'html'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await startup(f, kind)
        await f.run({ images: {} })
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage()
        t.after(() => page.close())
        const calls = [],
          errors = []
        let release
        const second = new Promise((r) => (release = r))
        page.on('pageerror', (err) => errors.push(err.message))
        await page.route('**/*.json', async (route) => {
          const file = new URL(route.request().url()).pathname
          calls.push(file)
          if (file === '/a.json') {
            await Promise.race([second, new Promise((r) => setTimeout(r, 2500))])
            if (!calls.includes('/b.json')) errors.push('serial reads')
          } else release()
          await route.continue()
        })
        await page.goto(server.resolvedUrls.local[0])
        await page.waitForFunction(() => document.querySelector('#app')?.textContent === 'AB')
        assert.deepEqual(calls.sort(), ['/a.json', '/b.json'])
        assert.deepEqual(errors, [])
      })
  })
}
if (selected === 'chromium' || selected === 'all') {
  test('verify distinguishes an observed serial JSON chain from an overlapping group', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await startup(f, 'html')
    const measure = async (enabled) => {
      await f.run({ renderBlocking: enabled })
      const r = await verify(
        join(f.root, 'dist'),
        { viewports: [{ width: 390, height: 823 }], readySelector: '#app:not(:empty)' },
        join(f.root, 'metrics'),
      )
      const sample = r.pages[0].samples[0].before
      assert.equal(sample.duplicatePaths.length, 0)
      assert.ok(sample.renderBlocking.domContentLoaded > 0)
      assert.ok(sample.renderBlocking.blockers.some((x) => x.path.endsWith('.css')))
      return sample.renderBlocking.sequentialJson
    }
    assert.deepEqual(
      (await measure(false))[0].map((r) => r.path),
      ['/a.json', '/b.json'],
    )
    assert.deepEqual(await measure(true), [])
  })
}
