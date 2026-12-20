import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { runtimeFixture } from './runtime.fixture.mjs'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const engineName = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (engineName !== 'all' && engineName !== engine.name()) continue
  test(engine.name() + ' local JSON, exact URL matches, changed data and dynamic rendering', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue', 'html'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await runtimeFixture(f, kind)
        const base = '/gallery/'
        const r = await f.run({ images: {} }, { base })
        assert.equal(r.runtimeImages.optimized, 1)
        const server = await preview({
          root: f.root,
          configFile: false,
          base,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage()
        t.after(() => page.close())
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        let current = 'hero.png'
        await page.route('**/data/list.json', (route) =>
          route.fulfill({ json: { items: [{ image: current }] } }),
        )
        const requests = []
        page.on('request', (req) => {
          if (req.resourceType() === 'image')
            requests.push(new URL(req.url()).pathname + new URL(req.url()).search)
        })
        for (const value of ['hero.png', 'hero.png?token=unchanged', 'hero.png']) {
          requests.length = 0
          current = value
          await page.goto(server.resolvedUrls.local[0])
          await page.waitForSelector('img', { state: 'attached', timeout: 6000 })
          const urls = await page.evaluate(async () =>
            Promise.all(
              [...document.images].map(async (img) => {
                await img.decode()
                return img.currentSrc
              }),
            ),
          )
          const expected = base + (value.includes('?') ? value : r.optimizedFiles[0].path)
          assert.equal(urls.length, kind === 'react' ? 2 : 1)
          assert.ok(
            urls.every((url) => url.endsWith(expected)),
            JSON.stringify(urls),
          )
          assert.deepEqual(requests, [expected])
          assert.deepEqual(errors, [])
        }
      })
    await t.test(
      'React re-renders the same node after local data, a signed URL and a route change',
      async (t) => {
        const f = await fixture('react')
        t.after(f.clean)
        await runtimeFixture(f, 'react')
        await f.put(
          'main.tsx',
          `import {createRoot} from 'react-dom/client'
      import {useState} from 'react'
      function Gallery({row}) {
        const [current,setCurrent]=useState('./'+row.image)
        return <><img src={current}/>
        <button id="query" onClick={()=>setCurrent(row.image+'?v=2')}>Query</button>
        <button id="root" onClick={()=>setCurrent('/gallery/'+row.image)}>Root</button>
        <button id="route" onClick={()=>{ history.pushState(null,'','/gallery/nested/'); setCurrent(row.image) }}>Route</button>
        </>
      }
      fetch('/gallery/data/list.json').then(r=>r.json()).then(({items})=>{
        createRoot(document.getElementById('app')).render(<Gallery row={items[0]}/>)
      })`,
        )
        const base = '/gallery/'
        const r = await f.run({ images: {} }, { base })
        assert.equal(r.runtimeImages.bindings, 1)
        const server = await preview({
          root: f.root,
          configFile: false,
          base,
          preview: { host: '127.0.0.1', port: 0 },
        })
        t.after(() => server.close())
        const page = await browser.newPage()
        t.after(() => page.close())
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.route('**/nested/hero.png', (route) =>
          route.fulfill({ path: f.root + '/public/hero.png' }),
        )
        await page.goto(server.resolvedUrls.local[0])
        const node = await page.waitForSelector('img', { timeout: 6000 })
        const optimized = base + r.optimizedFiles[0].path
        for (const [id, expected] of [
          ['', optimized],
          ['query', base + 'hero.png?v=2'],
          ['root', optimized],
          ['route', base + 'nested/hero.png'],
        ]) {
          if (id) await page.click('#' + id)
          await page.waitForFunction((url) => document.images[0].currentSrc.endsWith(url), expected, {
            timeout: 4000,
          })
          assert.ok(
            await node.evaluate(async (img) => {
              await img.decode()
              return img === document.images[0] && img.naturalWidth === 960
            }),
          )
        }
        assert.deepEqual(errors, [])
      },
    )
  })
}
