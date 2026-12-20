import test from 'node:test'
import assert from 'node:assert/strict'
import { build, createServer, preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { join } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import assetTally from '../dist/index.js'
import { verify } from '../dist/verify.js'
import { fixture, markup, componentFixture, shared } from './fixtures.mjs'

// Firefox on macOS requires a profile in a short, canonical temp directory.
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const launchOptions = { chromiumSandbox: true }
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
const engines = [chromium, firefox, webkit].filter((e) => selected === 'all' || e.name() === selected)
assert.ok(engines.length, 'ASSETTALLY_BROWSER must be chromium, firefox, webkit or all')
for (const engine of engines)
  test(engine.name() + ' production builds', async (t) => {
    const browser = await engine.launch(engine === chromium ? launchOptions : {})
    t.after(() => browser.close())
    for (const kind of ['html', 'vue', 'react'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        // A literal root URL in JSX bypasses Vite's base rewriting. The opt-out
        // must preserve the application's own deployment-aware URL.
        if (kind === 'react')
          await f.put(
            'main.tsx',
            (await f.read('main.tsx')).replace(
              'id="original" src="/hero.png"',
              'id="original" src={import.meta.env.BASE_URL+"hero.png"}',
            ),
          )
        await f.run({}, { base: '/store/' })
        const server = await preview({
          root: f.root,
          configFile: false,
          base: '/store/',
          preview: { port: 0, host: '127.0.0.1' },
        })
        t.after(() => server.close())
        const p = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 })
        t.after(() => p.close())
        const errors = []
        p.on('pageerror', (e) => errors.push(e.message))
        p.on('response', (r) => {
          if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
        })
        await p.goto(server.resolvedUrls.local[0])
        await p.waitForSelector('#local', { timeout: 4000 })
        const imgs = await p.evaluate(async () => {
          await Promise.all(
            Array.from(document.images, (img) =>
              img.decode().catch(() => {
                throw Error(img.currentSrc)
              }),
            ),
          )
          return Object.fromEntries(
            Array.from(document.images, (img) => [
              img.id,
              [new URL(img.currentSrc).pathname, img.srcset, img.outerHTML],
            ]),
          )
        })
        assert.ok(imgs.original[0].endsWith('hero.png'))
        assert.match(imgs.auto[0], /^\/store\/assets\//)
        assert.match(imgs.auto[1], / 240w/)
        assert.ok(imgs.auto[1].split(',')[0].includes(imgs.auto[0]))
        assert.equal(imgs.fixed[1], '')
        assert.doesNotMatch(JSON.stringify(imgs), /no-assetta/)
        assert.match(imgs.local[1], / 240w/)
        if (kind !== 'html') {
          assert.notEqual(imgs.keep[0], imgs.local[0])
          await p.locator('button').click()
          await p.waitForFunction(() => ['1', 'done'].includes(document.querySelector('button').textContent))
        }
        assert.deepEqual(errors, [])
      })
  })
if (engines.includes(chromium))
  test('responsive-only with original fallback in three clients', async (t) => {
    const browser = await chromium.launch(launchOptions)
    t.after(() => browser.close())
    for (const kind of ['html', 'vue', 'react'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        // A browser may reuse a larger cached candidate requested by another
        // element or by CSS. Keep this test's source URLs cold.
        await f.put('bg.css', '.bg { height: 12px }')
        const file = kind === 'vue' ? 'App.vue' : kind === 'react' ? 'main.tsx' : 'index.html'
        await f.put(file, (await f.read(file)).replace(/<img id="(?:original|fixed|keep)"[^>]*>/g, ''))
        const detail = await f.run({
          images: { sizes: '240px', widths: [240], compress: false, webp: false },
        })
        assert.equal(detail.bestSameWidthDeltaBytes, 0)
        const server = await preview({
          root: f.root,
          configFile: false,
          preview: { port: 0, host: '127.0.0.1' },
        })
        t.after(() => server.close())
        const p = await browser.newPage()
        t.after(() => p.close())
        await p.goto(server.resolvedUrls.local[0])
        await p.waitForSelector('#local', { timeout: 4000 })
        const results = await p.evaluate(() =>
          Promise.all(
            ['auto', 'local'].map(async (id) => {
              const img = document.getElementById(id)
              await img.decode()
              const chosen = img.currentSrc
              const fallback = new Image()
              fallback.src = img.src
              await fallback.decode()
              return [img.srcset, chosen, img.src, fallback.naturalWidth]
            }),
          ),
        )
        for (const [set, url, original, width] of results) {
          assert.match(set, /240w, .*960w/)
          assert.match(url, /\.png$/)
          assert.notEqual(url, original)
          assert.equal(width, 960)
        }
      })
  })

if (engines.includes(chromium))
  test('dev consumes markers without encoding images', async (t) => {
    const browser = await chromium.launch(launchOptions)
    t.after(() => browser.close())
    for (const kind of ['react', 'react-entry', 'html', 'vue'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind === 'react-entry' ? 'react' : kind)
        t.after(f.clean)
        // A component export can Fast Refresh. An entry calling createRoot
        // can briefly render its edit before Vite reloads the whole document.
        if (kind === 'react') {
          await f.put(
            'App.tsx',
            `import hero from './source.png'
export default function App(){return <>${shared}<img id="local" src={hero}/></>}`,
          )
          await f.put(
            'main.tsx',
            `import {createRoot} from 'react-dom/client'
import App from './App'
createRoot(document.getElementById('app')!).render(<App/>)`,
          )
        }
        const server = await createServer({
          configFile: false,
          root: f.root,
          plugins: [...f.plugins(), assetTally()],
          server: { host: '127.0.0.1', port: 0 },
          logLevel: 'error',
        })
        server.ws.on('assettally:probe', (_, client) => client.send('assettally:ready', {}))
        await server.listen()
        t.after(() => server.close())
        const p = await browser.newPage()
        t.after(() => p.close())
        await p.goto(server.resolvedUrls.local[0])
        await p.waitForSelector('#local', { timeout: 5000 })
        assert.equal(await p.locator('[no-assettally],[no-assettaiiy],[srcset]').count(), 0)
        const checkOriginal = async () => {
          const img = p.locator('#auto')
          // Vite may attach its HMR timestamp even during the first SFC compile.
          assert.match(await img.getAttribute('src'), /^\/hero\.png(?:\?t=\d+)?$/)
          assert.equal(
            await img.evaluate(async (el) => {
              await el.decode()
              return el.naturalWidth
            }),
            960,
          )
        }
        await checkOriginal()
        const entry = { html: 'index.html', react: 'App.tsx', 'react-entry': 'main.tsx', vue: 'App.vue' }[
          kind
        ]
        const initial = await f.read(entry)
        // The DOM can render before Vite finishes dependency discovery or
        // reconnects after a full reload. Probe this document before each edit.
        const edit = async (source) => {
          await p.waitForLoadState('load')
          await server.waitForRequestsIdle()
          await p.evaluate(async () => {
            const { createHotContext } = await import('/@vite/client')
            const hot = createHotContext('/assettally-test-probe')
            await new Promise((resolve, reject) => {
              const timeout = setTimeout(() => reject(Error('Vite HMR handshake timed out')), 5000)
              const ready = () => {
                clearTimeout(timeout)
                hot.off('assettally:ready', ready)
                resolve()
              }
              hot.on('assettally:ready', ready)
              hot.send('assettally:probe', {})
            })
          })
          const reload = kind === 'html' || kind === 'react-entry'
          await Promise.all([reload && p.waitForEvent('load', { timeout: 8000 }), f.put(entry, source)])
        }
        await edit(initial.replace('id="auto"', 'id="auto" alt="updated" no-assettally'))
        await p.locator('#auto[alt=updated]').waitFor({ state: 'attached', timeout: 8000 })
        assert.equal(await p.locator('[no-assettally],[no-assettaiiy]').count(), 0)
        await edit(initial)
        await p.locator('#auto:not([alt])').waitFor({ state: 'attached', timeout: 8000 })
        assert.equal(await p.locator('[no-assettally],[no-assettaiiy],[srcset]').count(), 0)
        await checkOriginal()
      })
  })

if (engines.includes(chromium))
  test('read-only verify, controlled baseline, missing assets, opt-in Vite budget', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const viewports = [{ width: 1024, height: 768 }]
    const dist = join(f.root, 'dist')
    const out = join(f.root, 'reports')
    const before = await f.run()
    const built = await f.run({ verify: { viewports, strict: true, readySelector: '#auto' } })
    assert.equal(built.buildId, before.buildId)
    const summary = JSON.parse(await f.read('.assettally/verify.json'))
    assert.equal(summary.status, 'passed')
    assert.equal(summary.environment.readySelector, '#auto')
    const snapshotHtml = await f.read('.assettally/report.html')
    assert.match(snapshotHtml, /Performance snapshot/)
    assert.match(snapshotHtml, /Build window by phase/)
    assert.ok(!(await f.files()).includes('report.html'))
    assert.ok(summary.pages[0].metrics.bytes > 0)
    const snapshot = async () =>
      Promise.all(
        (await readdir(dist, { recursive: true }))
          .filter((x) => x.includes('.'))
          .filter((x) => x !== '.vite')
          .map((p) => readFile(join(dist, p))),
      )
    const original = await snapshot()
    const first = await verify(dist, { viewports, runs: 3 }, out)
    assert.equal(first.status, 'passed')
    const second = await verify(dist, { viewports, runs: 3, baseline: join(out, 'verify.json') }, out)
    const comparison = await f.read('reports/report.html')
    assert.match(comparison, /Performance comparison/)
    assert.equal(comparison.match(/data:image\/png;base64,/g)?.length, 2)
    assert.match(comparison, /Unchanged/)
    assert.equal(second.pages[0].delta.bytes, 0)
    assert.equal(first.pages[0].impact, undefined)
    assert.deepEqual(second.pages[0].impact.initial, { savedBytes: 0, savedPercent: 0 })
    // A report with missing samples or inflated totals cannot establish savings.
    const invalid = structuredClone(first)
    invalid.pages[0].metrics.bytes *= 2
    await f.put('reports/invalid.json', JSON.stringify(invalid))
    const broken = await verify(
      dist,
      { viewports, runs: 3, baseline: join(out, 'invalid.json') },
      join(out, 'recheck'),
    )
    assert.equal(broken.status, 'inconclusive')
    assert.equal(broken.pages[0].impact, undefined)
    assert.equal(broken.pages[0].delta, undefined)
    invalid.pages[0].samples = []
    await f.put('reports/invalid.json', JSON.stringify(invalid))
    const missing = await verify(
      dist,
      { viewports, runs: 3, baseline: join(out, 'invalid.json') },
      join(out, 'recheck'),
    )
    assert.equal(missing.status, 'inconclusive')
    assert.equal(missing.pages[0].impact, undefined)
    const mismatch = await verify(dist, { viewports, runs: 1, baseline: join(out, 'verify.json') }, out)
    assert.equal(mismatch.status, 'inconclusive')
    assert.equal(mismatch.pages[0].delta, undefined)
    assert.equal(mismatch.pages[0].impact, undefined)
    await assert.rejects(
      verify(dist, { viewports, executablePath: join(f.root, 'no-browser') }, out),
      /executable|doesn't exist/,
    )
    assert.deepEqual(await snapshot(), original)
    await assert.rejects(verify(dist, {}, dist), /outside/)
    await assert.rejects(
      f.run({ verify: { viewports, strict: true, budgets: { bytes: 10 } } }),
      /Verification failed/,
    )
    await f.put('dist/index.html', markup + '<img src="/missing.png">')
    assert.equal((await verify(dist, { viewports }, out)).status, 'failed')
    await f.put('dist/index.html', markup + '<img src="https://invalid.example/a.png">')
    const blocked = await verify(dist, { viewports }, out)
    assert.equal(blocked.status, 'inconclusive')
    assert.ok(blocked.pages[0].samples[0].blocked.includes('invalid.example'))
  })

for (const engine of engines)
  test(engine.name() + ' forwarded props and barrel pruning under Vite base', async (t) => {
    const browser = await engine.launch(engine === chromium ? launchOptions : {})
    t.after(() => browser.close())
    for (const kind of ['react', 'vue'])
      await t.test(kind, async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await componentFixture(f, kind)
        const entry = kind === 'react' ? 'main.tsx' : 'App.vue'
        await f.put(
          'barrel.ts',
          "import photo from './source.png';export {photo};export const label='loaded'",
        )
        await f.put(
          entry,
          (await f.read(entry)).replace(
            "import photo from './source.png'",
            "import {photo,label} from './barrel';console.log(label)",
          ),
        )
        const r = await f.run({ images: {} }, { base: '/nested/' })
        assert.equal(r.counts.optimized, 2)
        assert.ok(!r.files.some((x) => x.path.match(/source-.*png$/)))
        const server = await preview({
          root: f.root,
          configFile: false,
          base: '/nested/',
          preview: { port: 0, host: '127.0.0.1' },
        })
        t.after(() => server.close())
        const page = await browser.newPage()
        t.after(() => page.close())
        const errors = [],
          requests = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('response', (resp) => {
          if (resp.status() >= 400) errors.push(resp.url())
          if (resp.request().resourceType() === 'image') requests.push(resp.url())
        })
        await page.goto(server.resolvedUrls.local[0])
        await page.locator('img').nth(1).waitFor({ timeout: 4000 })
        const imgs = await page.evaluate(() =>
          Promise.all(
            [...document.images].map(async (img) => {
              await img.decode()
              return [new URL(img.currentSrc).pathname, img.naturalWidth, img.alt, img.srcset]
            }),
          ),
        )
        assert.equal(imgs.length, 2)
        assert.notEqual(imgs[0][0], imgs[1][0])
        for (const [url, width, alt, set] of imgs) {
          assert.match(url, /^\/nested\/assets\/.*\.webp$/)
          assert.equal(width, 960)
          assert.equal(alt, 'photo')
          assert.equal(set, '')
        }
        assert.equal(requests.filter((url) => /\.(png|webp)$/.test(url)).length, 2)
        assert.deepEqual(errors, [])
      })
  })

if (engines.includes(chromium))
  for (const kind of ['react', 'vue'])
    test(
      kind + ' renders a local report with only plugin configuration and no detailed build JSON',
      async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await build({
          configFile: false,
          root: f.root,
          logLevel: 'error',
          plugins: [
            assetTally({
              verify: { viewports: [{ width: 800, height: 600 }], readySelector: '#auto', strict: true },
            }),
            ...f.plugins(),
          ],
        })
        const html = await f.read('.assettally/report.html')
        assert.match(html, /Performance snapshot/)
        assert.match(html, /LOCAL BUILD/)
        assert.match(html, /data:image\/png;base64,/)
        assert.doesNotMatch(html, /Build window by phase/)
        await assert.rejects(f.read('.assettally/build.json'), { code: 'ENOENT' })
        assert.ok(
          !(await f.files()).some((name) => name.endsWith('report.html') || name.endsWith('verify.json')),
        )
      },
    )
