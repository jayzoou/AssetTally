// npm run build && node tests/compatibility.bench.mjs path/to/previous/dist/index.js
import sharp from 'sharp'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, preview, version } from 'vite'
import { chromium } from 'playwright-core'
import current from '../dist/index.js'
import { verify } from '../dist/verify.js'
import { fixture } from './fixtures.mjs'
import { catalog, direct } from './compatibility.fixture.mjs'
import { startup } from './p18.fixture.mjs'

const scenarios = {
  gallery: {
    html: '<img id="product" alt="item" src="/red.png" style="width:240px;height:auto"><button id="swap">Blue</button>',
    js: 'document.getElementById("swap").onclick = () => { document.getElementById("product").src="/blue.png" }',
  },
  collection: {
    html: '<img id="product" alt="item" src="/red.png" style="width:240px;height:auto"><button id="swap">Blue</button>',
    js: 'function select(){list.forEach(photo=>photo.src="/blue.png")} const list=document.querySelectorAll("#product");document.querySelector("#swap").onclick=select',
  },
  transition: {
    html: '<div class="loader">Loading</div><button id="buy">Buy</button>',
    css: '.loader{position:fixed;top:0;left:0;width:100vw;height:100vh;background:teal}.loader.loader-exit{top:-100vh;transition:top .12s linear}',
    js: 'const mask=document.querySelector(".loader");mask.addEventListener("transitionend",e=>{document.body.dataset.event=e.propertyName;if(e.propertyName==="top"){mask.remove();document.querySelector("#buy").onclick=()=>{document.body.dataset.cart="added"}}});setTimeout(()=>mask.classList.add("loader-exit"),100)',
  },
  selector: {
    html: '<img id="product" alt="item" src="/red.png" style="width:240px;height:auto"><button id="zoom">Zoom</button>',
    js: 'document.querySelector("#zoom").onclick=()=>{const active=document.querySelector(\'img[src="/red.png"]\');if(active)document.body.dataset.zoom="open"}',
  },
}
const header =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="./app.css"></head><body><h1>Catalog</h1>'
async function isolated({ root, put }, name) {
  const c = scenarios[name]
  await put('index.html', header + c.html + '<script type="module" src="./entry.js"></script></body></html>')
  await put('app.css', 'body{margin:0}' + (c.css || ''))
  await put('entry.js', c.js)
  if (name !== 'transition') {
    const noisy = name === 'gallery' || name === 'collection'
    const w = 1280,
      h = 640,
      pixels = Buffer.alloc(w * h * 3)
    let seed = 42
    for (let i = 0; i < w * h; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      pixels[i * 3] = 214
      pixels[i * 3 + 1] = noisy ? seed >>> 24 : (i % 431) % 150
      pixels[i * 3 + 2] = 35
    }
    await sharp(pixels, { raw: { width: w, height: h, channels: 3 } })
      .png({ compressionLevel: noisy ? 6 : 0 })
      .toFile(join(root, 'public/red.png'))
    await sharp({ create: { width: w, height: h, channels: 3, background: 'blue' } })
      .png()
      .toFile(join(root, 'public/blue.png'))
  }
}

const previous = (await import(pathToFileURL(resolve(process.argv[2])).href)).default
const result = { node: process.version, vite: version, scenarios: [] }
const browser = await chromium.launch({ chromiumSandbox: true })
try {
  for (const scenario of [...Object.keys(scenarios), 'static', 'catalog', 'manifest', 'startup']) {
    if (process.argv.length > 3 && !process.argv.slice(3).includes(scenario)) continue
    const f = await fixture()
    try {
      if (scenarios[scenario]) await isolated(f, scenario)
      else if (scenario === 'manifest') {
        await direct(f, 'html')
        // Give Chromium an LCP candidate even when the image is a tiny encoding.
        await f.put('index.html', (await f.read('index.html')).replace('<img', '<h1>Catalog</h1><img'))
      } else if (scenario === 'startup') {
        await startup(f, 'html')
        await f.put(
          'main.js',
          'const begin=performance.now();' +
            (await f.read('main.js')).replace(
              "x=>document.querySelector('#app').textContent=x",
              "x=>{document.querySelector('#app').textContent=x; window.elapsed=performance.now()-begin}",
            ),
        )
      } else {
        await catalog(f)
        if (scenario === 'static') {
          await f.put('events.js', '')
          await f.put('main.js', 'document.querySelector(".loader").classList.add("loader-exit")')
          await f.put('bg.css', (await f.read('bg.css')).replace(/img\[src.+/, ''))
        }
      }
      for (const [label, plugin] of Object.entries({ vite: null, previous, current })) {
        const manifest = scenario === 'manifest'
        const outDir = join(f.root, label)
        await build({
          root: f.root,
          configFile: false,
          logLevel: 'error',
          plugins: plugin ? [plugin(manifest ? { images: { prune: false } } : {})] : [],
          build: { outDir, manifest },
        })
        let disk = 0
        for (const name of await readdir(outDir, { recursive: true, withFileTypes: true }))
          if (name.isFile()) disk += (await stat(join(name.parentPath, name.name))).size
        const row = { scenario, label, disk }
        if (manifest)
          row.original = JSON.parse(await f.read(label + '/.vite/manifest.json'))['source.png']?.file ?? null
        if (scenario === 'startup') {
          const server = await preview({
            root: f.root,
            configFile: false,
            logLevel: 'error',
            build: { outDir },
            preview: { host: '127.0.0.1', port: 0 },
          })
          const page = await browser.newPage()
          try {
            row.times = []
            let active = 0
            row.peak = 0
            await page.route('**/*.json', async (route) => {
              row.peak = Math.max(row.peak, ++active)
              await new Promise((r) => setTimeout(r, 150))
              active--
              await route.continue()
            })
            for (let i = 0; i < 5; i++) {
              await page.goto(server.resolvedUrls.local[0])
              await page.waitForFunction(
                () => window.elapsed > 0 && document.getElementById('app').textContent === 'AB',
              )
              row.times.push(Math.round(await page.evaluate(() => window.elapsed)))
            }
          } finally {
            await page.close()
            await server.close()
          }
        } else {
          const r = await verify(
            outDir,
            { runs: 3, viewports: [{ width: 800, height: 800 }] },
            join(f.root, 'check-' + label),
          )
          const p = r.pages[0]
          row.status = r.status
          row.reasons = p.reasons
          row.issues = p.issues
          row.bytes = p.metrics.bytes
          row.images = p.metrics.imageBytes
          row.runs = p.samples.map((s) => s.before.requests.map((x) => x.path))
          if (scenario === 'collection') {
            const server = await preview({
              root: f.root,
              configFile: false,
              logLevel: 'error',
              build: { outDir },
              preview: { host: '127.0.0.1', port: 0 },
            })
            const page = await browser.newPage({ viewport: { width: 800, height: 800 } })
            try {
              await page.goto(server.resolvedUrls.local[0])
              await page.locator('#swap').click()
              row.switched = await page.locator('#product').evaluate(async (img) => {
                await img.decode()
                const ctx = document.createElement('canvas').getContext('2d')
                ctx.drawImage(img, 0, 0, 1, 1)
                const [red, , blue] = ctx.getImageData(0, 0, 1, 1).data
                return blue > red
              })
              if (label !== 'previous' && !row.switched)
                throw Error('Wrong displayed image after list update')
            } finally {
              await page.close()
              await server.close()
            }
          }
        }
        result.scenarios.push(row)
        console.error(scenario, label, disk, row.bytes ?? row.times)
      }
    } finally {
      await f.clean()
    }
  }
} finally {
  await browser.close()
}
console.log(JSON.stringify(result, null, 2))
