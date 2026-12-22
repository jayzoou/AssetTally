import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'vite'
import { fixture } from './fixtures.mjs'
import { catalog, direct, indirect, slides } from './compatibility.fixture.mjs'

for (const kind of ['html', 'css', 'react', 'vue']) {
  test(
    kind + ' keeps original bytes and manifest key on explicit prune:false alongside optimized use',
    async (t) => {
      const f = await fixture(kind === 'css' ? 'html' : kind)
      t.after(f.clean)
      await direct(f, kind)
      const config = {
        manifest: 'server.json',
        rollupOptions: { output: { assetFileNames: 'custom/[name]-[hash][extname]' } },
      }
      const entry = async () => JSON.parse(await f.read('dist/server.json'))['source.png']
      await build({ root: f.root, configFile: false, logLevel: 'error', plugins: f.plugins(), build: config })
      const before = await entry()
      assert.ok(before?.file)
      const r = await f.run({ images: { prune: false } }, { build: config })
      assert.equal((await entry())?.file, before.file)
      assert.deepEqual(
        await readFile(join(f.root, 'dist', before.file)),
        await readFile(join(f.root, 'source.png')),
      )
      assert.equal(r.counts.optimized, 1)
      assert.ok(r.optimizedFiles.length)
      const owner = (await f.files()).find((p) =>
        p.endsWith(kind === 'html' ? '.html' : kind === 'css' ? '.css' : '.js'),
      )
      assert.match(await f.read('dist/' + owner), /\.webp/)
      assert.equal(r.pruned.length, 0)
      await f.run({ images: { prune: true } }, { build: config })
      assert.equal(await entry(), undefined)
    },
  )
}

test('track entry src writes, keep URL selectors and top listeners, guard indirect writers', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await catalog(f)
  const r = await f.run({ images: {} })
  const html = await f.read('dist/index.html')
  const tag = (id) => html.match(new RegExp('<img[^>]*id="' + id + '"[^>]*>'))[0]
  assert.match(tag('product'), /srcset=/)
  assert.match(tag('product'), /src="\/catalog.png"/)
  assert.equal(r.references.filter((r) => r.swap === 'responsive').length, 1)
  assert.match(tag('product'), /\.webp/)
  assert.match(tag('still'), /srcset=.*\d+w/)
  assert.match(tag('zoom'), /src="\/hero.png"/)
  assert.match(tag('zoom'), /srcset=.*\.webp/)
  assert.deepEqual(r.stabilizedOverlays, [])
  await f.put('events.js', 'const pic=document.querySelector("#still");pic.setAttribute("src","/hero.png")')
  await f.put('main.js', 'import "./events"')
  const next = await f.run({ images: {} })
  const updated = await f.read('dist/index.html')
  assert.match(updated, /<img id="product"[^>]*srcset=/)
  assert.doesNotMatch(updated, /<img id="still"[^>]*srcset=/)
  assert.match(updated, /<img id="zoom"[^>]*src="\/hero.png"/)
  assert.equal(next.stabilizedOverlays.length, 1)
})

test('trace invoked re-exports through aliases and cycles without protecting an unused export', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await indirect(f)
  const original = await f.read('main.tsx')
  assert.equal((await f.run()).hydrationSource, 'hydration-entry')
  await f.put(
    'api.ts',
    'export * from "./cycle";import {boot as start} from "./bridge";export {start as init}',
  )
  await f.put('cycle.ts', 'export * from "./api"')
  await f.put('main.tsx', original.replace('{boot} from "./bridge"', '{init as boot} from "./cycle"'))
  assert.equal((await f.run()).hydrationSource, 'hydration-entry')
  await f.put(
    'main.tsx',
    'import {mount} from "./bridge";mount(document.getElementById("app")).render(<img src="/hero.png"/>)',
  )
  const r = await f.run()
  assert.equal(r.hydrationSource, undefined)
  assert.ok(r.counts.optimized)
})

test('a URL dependency combined with a src writer retains both the attribute and author selection', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'public/switch.js',
    `const image=document.querySelector('img[src="/hero.png"]');image.src="/next.png"`,
  )
  await f.put(
    'index.html',
    '<!doctype html><img src="/hero.png"><img src="./source.png"><script src="/switch.js"></script>',
  )
  const r = await f.run()
  const html = await f.read('dist/index.html')
  assert.match(html, /<img src="\/hero.png">/)
  assert.match(html, /<img [^>]*\.webp/)
  assert.deepEqual(r.references.find((x) => x.protection)?.protection, ['src-write', 'src-selector'])
  assert.equal(r.changes.protectedImages, 1)
})

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' protects refs and error fallbacks while preserving static candidates', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await f.put('bg.css', '')
    const listener =
      kind === 'react'
        ? 'onError={e=>e.currentTarget.src="/next.png"}'
        : kind === 'vue'
          ? '@error="$event.target.src=\'/next.png\'"'
          : 'onerror="this.src=\'/next.png\'"'
    const tags = `<img src="/hero.png" ${listener}/><img src="/hero.png" ref="pic"/><img src="/hero.png"/>`
    if (kind === 'html') await f.put('index.html', '<!doctype html>' + tags)
    else if (kind === 'react') await f.put('main.tsx', 'window.page=<>' + tags + '</>')
    else await f.put('App.vue', '<template>' + tags + '</template>')
    const report = await f.run()
    assert.equal(report.changes.protectedImages, 2)
    assert.equal(report.changes.generatedSrcsets, 1)
    assert.equal(report.changes.replacedUrls, 3)
  })

test('property-sensitive transition and fixed descendants leave unrelated overlays eligible', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const css = (cls) =>
    `.${cls}{position:fixed;top:0;left:0;width:100vw;height:100vh}.${cls}.${cls}-exit{top:-100vh;transition:top .12s linear}`
  await f.put(
    'bg.css',
    ['loader', 'preloader', 'splash', 'app-loader'].map(css).join('') + '.help{position:fixed;bottom:1px}',
  )
  await f.put(
    'index.html',
    `<!doctype html><link rel="stylesheet" href="./bg.css">
 <div class="loader"></div><div class="preloader"><button class="help"></button></div>
 <div class="app-loader"><p style="position:fixed"></p></div><div class="splash"></div>
 <script>document.querySelector(".loader").addEventListener("transitionend",({propertyName})=>{if(propertyName==="top")document.body.dataset.ready="yes"})</script>`,
  )
  const r = await f.run()
  assert.deepEqual(
    r.stabilizedOverlays.map((o) => o.selector),
    ['.splash.splash-exit'],
  )
  assert.deepEqual(r.protectedOverlays.map((o) => o.reason).sort(), [
    'fixed-descendant',
    'fixed-descendant',
    'transition-property',
  ])
})

test('verification labels keep the status code and explicitly limit its scope', async () => {
  const { verificationStatus } = await import('../dist/verify.js')
  for (const status of ['passed', 'failed', 'inconclusive'])
    assert.equal(
      verificationStatus(status),
      'Load checks and configured budgets ' + status + ' · Interactions not tested',
    )
})

test('mutable HTML candidates need an owned entry, layout and a proven writer', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await catalog(f)
  const doc = await f.read('index.html')
  const code =
    'const [photo]=[document.querySelector("#product")];window.swap=url=>photo.setAttribute("src",url)'
  await f.put('main.js', code)
  const product = async (opts = {}, config = {}) => {
    const r = await f.run({ images: {}, ...opts }, config)
    const tag = (await f.read('dist/index.html')).match(/<img id="product"[^>]+>/)[0]
    return { tag, report: r.references.find((x) => x.protection?.includes('src-write')) }
  }
  const ok = await product()
  assert.match(ok.tag, /srcset=/)
  assert.equal(ok.report.swap, 'responsive')
  for (const opts of [{ images: { responsive: false } }, { mode: 'audit' }, { exclude: 'main.js' }]) {
    const { tag } = await product(opts)
    assert.doesNotMatch(tag, /srcset|data-assettally-swap/)
  }
  for (const src of [
    code + ';photo.srcset="other.jpg 1x"',
    code + ';window.other=(i,v)=>i.src=v',
    code + ';window.clear=()=>photo.removeAttribute("src")',
    code + ';window.clear=()=>photo.toggleAttribute("src",false)',
    code.replace('photo.set', 'photo?.set'),
  ]) {
    await f.put('main.js', src)
    assert.doesNotMatch((await product()).tag, /srcset|data-assettally-swap/)
  }
  await f.put('main.js', code)
  await f.put('index.html', doc.replace('id="product"', 'id="product" no-assettally="responsive"'))
  assert.doesNotMatch((await product()).tag, /srcset|data-assettally-swap/)
  await f.put('index.html', doc)
  const { default: plugin } = await import('../dist/index.js')
  const changed = await product(
    {},
    {
      plugins: [
        {
          name: 'edit-writer',
          enforce: 'pre',
          transform(code, id) {
            if (id.endsWith('/main.js')) return '// changed\n' + code
          },
        },
        plugin({ report: 'detailed' }),
      ],
    },
  )
  assert.doesNotMatch(changed.tag, /srcset|data-assettally-swap/)
  assert.equal(changed.report.swap, 'fallback')
  assert.equal(changed.report.variantsBytes, undefined)
  const replaced = await product(
    {},
    {
      plugins: [
        plugin({ report: 'detailed' }),
        {
          name: 'replace-writer',
          enforce: 'post',
          transform(_, id) {
            if (id.endsWith('/main.js')) return code
          },
        },
      ],
    },
  )
  assert.doesNotMatch(replaced.tag, /srcset|data-assettally-swap/)
  assert.equal(replaced.report.swap, 'fallback')
})

test('square gallery checks the source shape, conflicting CSS, explicit quality and byte budgets', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const { default: sharp } = await import('sharp')
  const w = 1000
  let seed = 57
  const pixels = Buffer.alloc(w * w * 3)
  for (let i = 0; i < w * w; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const tone = 120 + Math.floor((seed / 4294967296 - 0.5) * 12)
    pixels.set([tone, tone + 20, tone + 40], 3 * i)
  }
  await sharp(pixels, { raw: { width: w, height: w, channels: 3 } })
    .jpeg({ quality: 92 })
    .toFile(join(f.root, 'public/test.jpg'))
  const css = 'img{max-width:100%}.hero{width:100%;aspect-ratio:1;object-fit:cover}.thumb img{width:40px}'
  const doc =
    '<link rel="stylesheet" href="./bg.css"><img class="hero" id="product" src="/test.jpg"><script type="module" src="./main.js"></script>'
  await f.put('index.html', doc)
  await f.put('main.js', 'const item=document.querySelector("#product");window.next=()=>item.src="/hero.png"')
  await f.put('bg.css', css)
  const first = async (images = {}) => (await f.run({ images })).references[0]
  const ok = await first()
  assert.equal(ok.swap, 'responsive')
  assert.equal(ok.sizes, '100vw')
  assert.ok(ok.variants.some((v) => v.width === 416 && v.bytes < ok.originalBytes))
  for (const settings of [
    { quality: 88 },
    { maxVariantBytes: 1 },
    { autoSizes: false },
    { responsive: false },
  ]) {
    assert.equal((await first(settings)).swap, undefined)
  }
  await f.put('index.html', doc.replace('/test.jpg', '/hero.png'))
  assert.equal((await first()).swap, undefined)
  await f.put('index.html', doc)
  for (const changed of [
    css.replace('ratio:1', 'ratio:2'),
    css + '.hero{transform:scale(2)}',
    css.replace('.thumb img', '.group img') + '.hero{height:400px}',
  ]) {
    await f.put('bg.css', changed)
    assert.equal((await first()).swap, undefined)
  }
  await f.put('bg.css', css)
  await f.put(
    'index.html',
    doc.replace('<img', '<div class="thumb"><img').replace('<script', '</div><script'),
  )
  assert.equal((await first()).swap, undefined)
})

test('gallery includes only traceable public URLs and respects per-source policies and base', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await slides(f)
  const run = async (options = {}) => f.run({ images: {}, ...options }, { base: '/shop/' })
  const r = await run()
  assert.equal(r.changes.swapSources, 2)
  assert.deepEqual(
    r.references[0].swapSources.map((x) => x.asset),
    ['public/item-2.png', 'public/item-3.png'],
  )
  for (const candidate of r.references[0].swapSources) assert.deepEqual(candidate.widths, [160, 320, 480])
  for (const images of [
    { runtimeSources: false },
    { dataSources: false },
    { runtimeResponsive: false },
    { responsive: false },
    { maxVariantBytes: 0 },
    { maxPublicBytes: 0 },
  ]) {
    assert.equal((await run({ images })).changes.swapSources, 0)
  }
  const ruled = await run({ rules: [{ name: 'keep', match: { asset: 'public/item-2.png' }, ignore: true }] })
  assert.deepEqual(
    ruled.references[0].swapSources.map((x) => x.asset),
    ['public/item-3.png'],
  )
  const script = 'const pic=document.getElementById("item");'
  await f.put('main.js', script + 'window.select=n=>pic.src=`./item-${n}.png`')
  assert.equal((await run()).changes.swapSources, 2)
  await f.put(
    'main.js',
    script +
      'const paths=["/item-2.png","/shop/item-3.png","./item-2.png?v=1","../item-2.png","https://example.org/item-2.png","./missing.png"];window.select=i=>pic.src=paths[i]',
  )
  const only = await run()
  assert.deepEqual(
    only.references[0].swapSources.map((x) => x.asset),
    ['public/item-3.png'],
  )
  await f.put(
    'main.js',
    script +
      'window.select=()=>pic.src="./item-2.png";window.other=()=>pic.setAttribute("src","./item-3.png")',
  )
  assert.equal((await run()).changes.swapSources, 2)
  await f.put(
    'index.html',
    (await f.read('index.html')).replace('id="item"', 'id="item" no-assettally="responsive"'),
  )
  assert.equal((await run()).changes.swapSources, 0)
})

test('a bounded thumbnail grid shares its first candidate, keeps ICC and preserves 3x choices under base', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const { default: sharp } = await import('sharp')
  const width = 1800,
    height = 1200
  const buf = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3
      buf[o] = x % 255
      buf[o + 1] = y % 255
      buf[o + 2] = (x + y) % 255
    }
  const tagged = await sharp(buf, { raw: { width, height, channels: 3 } })
    .withIccProfile('srgb')
    .jpeg({ quality: 99, chromaSubsampling: '4:4:4' })
    .toBuffer()
  for (const n of [1, 2, 3, 4]) await f.put('public/p' + n + '.jpg', tagged)
  await f.put(
    'index.html',
    '<link rel="stylesheet" href="./bg.css"><div class="container"><div class="main"><img id="photo" src="/p1.jpg"></div><div class="strip">' +
      [1, 2, 3, 4].map((n) => '<img src="/p' + n + '.jpg">').join('') +
      '</div></div><script type="module" src="./main.js"></script>',
  )
  await f.put(
    'main.js',
    'const main=document.querySelector("#photo");const images=document.querySelectorAll(".strip img");images.forEach(i=>i.onclick=e=>main.src=e.target.src)',
  )
  const css =
    '.container{max-width:760px}.main img,.strip img{width:100%}.strip{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}'
  await f.put('bg.css', css)
  const run = async (images = {}) => f.run({ images }, { base: '/store/' })
  const report = await run()
  const [main, first, second] = report.references
  assert.equal(report.changes.swapSources, 3)
  assert.deepEqual(main.variants, first.variants)
  assert.equal(main.sizes, first.sizes)
  assert.ok(main.widths.some((w) => w >= 1290))
  assert.equal(second.sizes, 'min(25vw, 190px)')
  assert.ok(second.widths.some((w) => w >= 323))
  const out = await f.read('dist/index.html')
  assert.match(out, /src="\/store\/p2.jpg"/)
  const metadata = await sharp(tagged).metadata()
  for (const path of new Set(out.match(/\/store\/assets\/[\w-]+\.(?:webp|jpg)/g))) {
    assert.ok(
      (await sharp(join(f.root, 'dist', path.slice('/store/'.length))).metadata()).icc.equals(metadata.icc),
    )
  }
  assert.deepEqual((await run()).references[0].swapSources, main.swapSources)
  const disabled = await run({ highDpr: false })
  assert.ok(!disabled.references[0].widths?.some((w) => w >= 1290))
  await f.put('bg.css', css + '.strip img{grid-column:span 2}')
  const conflict = await run()
  assert.notEqual(conflict.references[2].sizes, second.sizes)
})

test('entry writers keep responsive updates when the handler precedes the DOM lookup', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await catalog(f)
  const item = 'const photo=document.getElementById("product");'
  for (const code of [
    'function select(src){photo.src=src}' + item + 'window.select=select',
    'function select(src){list.forEach(pic=>pic.src=src)}const list=document.querySelectorAll("#product");window.select=select',
    'let list=document.querySelectorAll("#product");const alias=list;list=alias;window.select=src=>list[0].src=src',
    'const list=document.querySelectorAll("#product");for (const photo of list) photo.src="/hero.png"',
    'const list=Array.from(document.getElementsByTagName("img"));list[0].src="/hero.png"',
    'document.images[0].src="/hero.png"',
    'const list=document.querySelectorAll("#product");list[i].setAttribute("src",url)',
  ]) {
    await f.put('main.js', code)
    await f.run({ images: {} })
    assert.match(await f.read('dist/index.html'), /<img id="product"[^>]*data-assettally-swap/, code)
  }
  for (const write of ['Object.assign(photo,{src:url})', 'photo.setAttributeNS(null,"src",url)']) {
    await f.put('main.js', item + 'window.swap=url=>' + write)
    await f.run({ images: {} })
    const html = await f.read('dist/index.html')
    assert.doesNotMatch(html, /<img id="product"[^>]*srcset=/)
    assert.match(html, /<img id="still"[^>]*srcset=/)
  }
})

test('URL and loader geometry guards leave independent static images and overlays eligible', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await catalog(f)
  const css = await f.read('bg.css')
  await f.put('bg.css', css + css.replaceAll('loader', 'splash'))
  for (const read of ['mask.offsetTop', 'getComputedStyle(mask).top', 'style.getPropertyValue("top")']) {
    await f.put(
      'main.js',
      `
    const mask=document.querySelector('.loader')
    const style=getComputedStyle(mask)
    const thumbnail=document.querySelector('#still')
    window.openImage=()=>window.key=thumbnail.src
    window.unlocked=()=>parseFloat(${read})<0
  `,
    )
    const report = await f.run({ images: {} })
    const html = await f.read('dist/index.html')
    assert.match(html, /<img id="still"[^>]*srcset=[^>]*src="\/catalog.png"/)
    assert.match(html, /<img id="product"[^>]*src="[^"]+\.webp"/)
    assert.deepEqual(
      report.protectedOverlays.map((o) => o.reason),
      ['position-read'],
    )
    assert.deepEqual(
      report.stabilizedOverlays.map((o) => o.selector),
      ['.splash.splash-exit'],
    )
  }
  await f.put('index.html', (await f.read('index.html')).replace('Loading', '<button>help</button>'))
  await f.put('main.js', '')
  await f.put('bg.css', css + 'button{position:fixed;top:0}')
  assert.deepEqual(
    (await f.run()).protectedOverlays.map((o) => o.reason),
    ['fixed-descendant'],
  )
})

test('a read/write pair retains the original key with only a same-width encoding', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await catalog(f)
  await f.put(
    'main.js',
    `const pic=document.querySelector('#product')
 window.swap=url=>{const key=pic.src;pic.src=url;return key}`,
  )
  const { references } = await f.run({ images: { widths: [1440] } })
  const tag = async () => (await f.read('dist/index.html')).match(/<img id="product"[^>]*>/)[0]
  assert.match(await tag(), /srcset="[^"]+ 1x" src="\/catalog.png"/)
  assert.equal(references.find((r) => r.protection?.includes('src-read')).swap, 'responsive')
  await f.run({ images: { responsive: false } })
  assert.match(await tag(), /src="\/catalog.png"/)
  assert.doesNotMatch(await tag(), /srcset|data-assettally-swap/)
})
