import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { fixture, markup } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' retains a directly requested public PNG under a nested base', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const root = f.root
    const png = await screenshot(240, 240, 0.25)
    await f.put('public/hero.png', png)
    await f.put('index.html', markup + '<img src="/hero.png"></body></html>')
    const result = await f.run({ images: {} }, { base: '/docs/' })
    assert.equal(result.publicCopies.length, 1)
    const server = await preview({
      root,
      base: '/docs/',
      configFile: false,
      preview: { host: '127.0.0.1', port: 0 },
    })
    t.after(() => server.close())
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    const page = await browser.newPage()
    await page.goto(server.resolvedUrls.local[0])
    const before = await page.locator('img').evaluate(async (img) => {
      await img.decode()
      return img.currentSrc
    })
    assert.ok(!before.endsWith('/hero.png'))
    const result2 = await page.evaluate(async () => {
      const img = new Image()
      img.src = '/docs/hero.png?legacy=1'
      await img.decode()
      const r = await fetch('/docs/hero.png')
      return [
        r.status,
        r.headers.get('content-type')?.split(';')[0],
        img.naturalWidth,
        img.naturalHeight,
        (await r.arrayBuffer()).byteLength,
      ]
    })
    assert.deepEqual(result2, [200, 'image/png', 240, 240, result.publicCopies[0].after])
  })
}
