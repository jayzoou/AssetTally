import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import { fixture, markup } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(engine.name() + ' picks one compact or wide candidate for an inferred public cover', async (t) => {
    const f = await fixture('react')
    t.after(f.clean)
    // The fixture only needs the CSS of these utilities, not a full Tailwind build.
    await mkdir(join(f.root, 'node_modules/tailwindcss'), { recursive: true })
    await f.put(
      'node_modules/tailwindcss/package.json',
      JSON.stringify({ name: 'tailwindcss', main: 'index.css', style: 'index.css' }),
    )
    await f.put(
      'node_modules/tailwindcss/index.css',
      '*{box-sizing:border-box}body{margin:0}.w-full{width:100%}.p-8{padding:2rem}.pl-4{padding-left:1rem}.object-cover{object-fit:cover}.max-h-80{max-height:20rem}',
    )
    await f.put('bg.css', '@import "tailwindcss";')
    await f.put('public/hero.png', await screenshot())
    await f.put(
      'index.html',
      markup +
        '<div id="app" class="w-full md:w-3/4"></div><script type="module" src="/main.tsx"></script></body></html>',
    )
    await f.put('items.ts', "export const cards={one:{photo:'/hero.png'}}")
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
       import './bg.css'
       import Grid from './Grid'
       import {cards} from './items'
       createRoot(document.getElementById('app')!).render(<div className="flex flex-col p-8"><Grid items={cards}/></div>)`,
    )
    await f.put(
      'Grid.tsx',
      `export default function Grid({items}){return <div className="w-full">{Object.entries(items).map(([key,row])=>
      <div key={key} className="pl-4">{row.photo&&<img src={row.photo} className="w-full max-h-80 object-cover hover:scale-[1.02]"/>}</div>)}</div>}`,
    )
    const report = await f.run({ images: {} })
    const cover = report.references.find((x) => x.asset === 'public/hero.png')
    assert.deepEqual(cover?.widths, [608, 960, 1072], JSON.stringify(cover))
    assert.equal(report.compactVariants, 1)
    const server = await preview({ root: f.root, configFile: false, preview: { host: '127.0.0.1', port: 0 } })
    t.after(() => server.close())
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    for (const [width, dpr, expected] of [
      [360, 3, 960],
      [390, 3, 960],
      [393, 3, 960],
      [412, 3, 1072],
      [430, 3, 1072],
      [412, 1.75, 608],
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 823 }, deviceScaleFactor: dpr })
      try {
        const requests = []
        page.on('request', (r) => {
          if (r.resourceType() === 'image') requests.push(r.url())
        })
        await page.goto(server.resolvedUrls.local[0])
        const img = await page.locator('img').evaluate(
          async (el) => {
            await el.decode()
            return { url: el.currentSrc, slot: el.getBoundingClientRect().width, set: el.srcset }
          },
          undefined,
          { timeout: 5000 },
        )
        assert.equal(img.slot, width - 80)
        assert.ok(expected >= img.slot * dpr)
        assert.deepEqual(requests, [img.url])
        assert.ok(img.set.includes(new URL(img.url).pathname + ' ' + expected + 'w'), JSON.stringify(img))
      } finally {
        await page.close()
      }
    }
  })
}
