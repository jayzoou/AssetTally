import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { rename } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, backgroundFixture, markup } from './fixtures.mjs'
import { cssSites, htmlSites } from '../dist/markup.js'
import { mobileBackground } from '../dist/backgrounds.js'
import { similar } from '../dist/images.js'

const image = 'url("./source.png")'
const gradient = 'linear-gradient(to bottom,rgba(0,0,0,.3),#000)'
const rules = 'background-position:center;background-repeat:no-repeat;background-size:cover'
const style = '.hero{max-height:220px;background:' + gradient + ',' + image + ';' + rules + '}'

test('layer offsets, shorthand order, height caps and conservative fallback', () => {
  for (const [value, before, after] of [
    [gradient + ',' + image, gradient + ',', ''],
    [image + ',' + gradient, '', ',' + gradient],
    [gradient + ',' + image + ',' + gradient, gradient + ',', ',' + gradient],
  ]) {
    const css = '.hero{height:auto;max-height:320px;background:' + value + ';' + rules + '}'
    const [s] = cssSites(css)
    const { start, end } = s.attrs[0]
    assert.equal(css.slice(start, end), image)
    assert.deepEqual(s.background.layers, { before, after })
    assert.equal(mobileBackground(s.background, 2000, 1000, false).width, 1280)
  }
  const header =
    'header.masthead{background-color:#444;background:' +
    image +
    ' no-repeat center center;background-size:cover;'
  assert.equal(cssSites(header + 'height:200px}')[0].background.height, 200)
  for (const tail of [
    'padding:8rem 0}',
    'height:200px;min-height:20rem}',
    'height:200px;background-repeat:repeat}',
    'height:200px}@media(min-width:768px){header.masthead{padding:4rem}}',
  ]) {
    const [site] = cssSites(header + tail)
    assert.equal(site.attrs[0].value, './source.png')
    assert.equal(site.background && mobileBackground(site.background, 2000, 1000, true), undefined)
  }
  for (const value of [
    image + ',' + image,
    'image-set(' + image + ' 1x)',
    'var(--bg),' + image,
    'linear-gradient(red,var(--end)),' + image,
    image + ' -40px 0',
    'cross-fade(' + image + ',red,20%)',
  ])
    assert.deepEqual(cssSites('.hero{background:' + value + '}'), [])
  assert.equal(htmlSites('<div style="background:url(&quot;./source.png&quot;)"></div>').sites.length, 0)
})

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' CSS preserves gradients, scoped selectors and fallback levels', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await backgroundFixture(f, kind, style)
    const run = async (config = {}) => {
      const r = await f.run({ images: {}, ...config }, { base: '/docs/' })
      const css = (
        await Promise.all((await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)))
      ).join('')
      return { r, css }
    }
    const { r, css } = await run()
    assert.equal(r.responsiveBackgrounds, 1)
    assert.equal(r.priorityImages, kind === 'html' ? 1 : 0)
    assert.equal((css.match(/linear-gradient\(/g) ?? []).length, 2)
    assert.equal((css.match(/\/docs\/assets\//g) ?? []).length, 2)
    assert.doesNotMatch(css, /no-inline|\.vite/)
    if (kind === 'vue') assert.ok((css.match(/data-v-/g) ?? []).length >= 2)
    const same = await run({
      rules: [{ name: 'keep geometry', match: { kind: 'background' }, ignore: ['responsive'] }],
    })
    assert.equal(same.r.responsiveBackgrounds, 0)
    assert.equal(same.r.counts.optimized, 1)
    assert.equal((same.css.match(/linear-gradient\(/g) ?? []).length, 1)
  })

test('HTML style-only pages, both quotes, opt-out and img marker sharing', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const body = `<section style="background-image: url('./source.png')"></section>
  <aside style='color:red;background: ${gradient}, ${image}'></aside>
  <span no-assettally style="background-image:url(./source.png)"></span>`
  await f.put('index.html', markup + body)
  const r = await f.run({ images: {} }, { base: './' })
  assert.equal(r.counts.optimized, 2)
  assert.equal(r.counts.ignored, 1)
  assert.equal(r.imageAssets.identified, 1)
  assert.equal(r.responsiveBackgrounds, 0)
  const html = await f.read('dist/index.html')
  assert.doesNotMatch(html, /no-assettally|\.vite\/|no-inline|<script/)
  assert.equal((html.match(/\.webp/g) ?? []).length, 2)
  assert.match(html, /\.png/)
  assert.match(html, /linear-gradient/)
  await f.put(
    'index.html',
    markup + `<img src="/hero.png" no-assettally style="background:url('./source.png')">`,
  )
  const ignored = await f.run({ images: {} })
  assert.equal(ignored.counts.ignored, 2)
  assert.equal(ignored.encoded, 0)
  assert.doesNotMatch(await f.read('dist/index.html'), /no-assettally/)
})

test('reused background and img share an asset, while author preloads block all rewrites', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await backgroundFixture(f, 'html', style.replace('max-height:220px', 'min-height:35rem'))
  const plain = (await f.read('index.html')).replace('</body>', '<img src="./source.png"></body>')
  await f.put('index.html', plain)
  const result = await f.run({ images: {} })
  assert.equal(result.counts.optimized, 2)
  assert.equal(result.optimizedFiles.length, 1)
  assert.equal(result.priorityImages, 0)
  assert.equal(result.variants, 0)
  assert.ok(result.reused > 0)
  await f.put(
    'index.html',
    plain.replace('</head>', '<link rel="preload" as="image" href="./source.png"></head>'),
  )
  const managed = await f.run({ images: {} })
  assert.equal(managed.encoded, 0)
  assert.equal(managed.priorityImages, 0)
})

test('a shared masthead stays out of the preload queue when CSS also uses it below the fold', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const css =
    '.hero{padding:8rem 0;background:' +
    image +
    ' no-repeat center center;background-size:cover}@media(min-width:768px){.hero{padding:12rem 0}}'
  await backgroundFixture(f, 'html', css)
  assert.equal((await f.run({ images: {} })).priorityImages, 1)
  await f.put(
    'bg.css',
    css + '.footer{background:' + image + ' no-repeat center center;background-size:cover}',
  )
  const r = await f.run({ images: {} })
  assert.equal(r.priorityImages, 0)
  assert.equal(r.counts.optimized, 2)
  assert.equal(r.responsiveBackgrounds, 0)
  assert.equal(r.optimizedFiles.length, 1)
  assert.doesNotMatch(await f.read('dist/index.html'), /rel="preload"/)
})

test('dense JPEG uses one probe per source, validates the entire output and honors quality overrides', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const input = await sharp({ create: { width: 800, height: 480, channels: 3, background: '#9fadbe' } })
    .composite([
      {
        input: Buffer.from(
          '<svg width="800" height="480"><circle cx="400" cy="220" r="80" fill="white"/></svg>',
        ),
      },
    ])
    .jpeg({ quality: 100 })
    .toBuffer()
  const data = Buffer.concat([input, Buffer.alloc(270000)])
  await f.put('photo.jpg', data)
  await f.put('index.html', markup + '<link rel="stylesheet" href="./bg.css">')
  await f.put(
    'bg.css',
    '.a{background:url("./photo.jpg") no-repeat center center;background-size:cover}.b{background:url("./photo.jpg")}',
  )
  const run = (config = {}) => f.run({ images: {}, ...config })
  const r = await run()
  assert.equal(r.photoProbes, 1)
  assert.ok(r.encoded <= 2)
  assert.equal(r.optimizedFiles.length, 1)
  assert.equal(r.references[0].webpQuality, r.references[1].webpQuality)
  const raw = (img) => sharp(img).raw().toBuffer()
  assert.ok(similar(await raw(data), await raw(join(f.root, 'dist', r.optimizedFiles[0].path)), 800))
  const warm = await run()
  assert.equal(warm.encoded, 0)
  assert.equal(warm.photoProbes, 0)
  assert.ok(warm.analysisCacheHits >= 2)
  assert.equal(warm.buildId, r.buildId)
  for (const opts of [
    { images: { quality: 88 } },
    { images: { strategy: 'lossless' } },
    { images: { webp: false } },
    { rules: [{ name: 'explicit', match: { kind: 'background' }, quality: 96 }] },
  ])
    assert.equal((await run(opts)).photoProbes, 0)
})

test('skip impossible savings before decode, preserve explicit responsive widths', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('index.html', markup + '<img src="./source.png">')
  for (const options of [{ minSavingsPercent: 100 }, { minSavingsBytes: 1e7 }]) {
    const r = await f.run({ images: options })
    assert.equal(r.predictedSkips, 1)
    assert.equal(r.encoded, 0)
    assert.equal(r.counts['no-benefit'], 1)
    const manual = await f.run({ images: { ...options, widths: [200], sizes: '100vw' } })
    assert.equal(manual.references[0].replacementBytes, undefined)
    assert.deepEqual(manual.references[0].widths, [200])
  }
})

for (const kind of ['react', 'vue'])
  test(
    kind + ' preflight resets per build, respects small images and retains markers processing',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await f.put('bg.css', '')
      const entry = kind === 'react' ? 'main.tsx' : 'App.vue'
      await f.put(
        entry,
        kind === 'react'
          ? 'import {createRoot} from "react-dom/client";createRoot(document.body).render(<img no-assettally src="https://example.com/hero.png"/>)'
          : '<template><img no-assettally src="https://example.com/hero.png"></template>',
      )
      for (const file of ['source.png', 'public/hero.png'])
        await rename(join(f.root, file), join(f.root, file + '.orig'))
      const run = (images = {}) => f.run({ images })
      const empty = await run()
      assert.equal(empty.skippedPrepass, 'no-raster')
      assert.equal(empty.counts.ignored, 1)
      assert.equal(empty.encoded, 0)
      await f.put('tiny.png', Buffer.alloc(1024))
      assert.equal((await run()).skippedPrepass, 'below-floor')
      assert.equal((await run({ minBytes: 0 })).skippedPrepass, undefined)
      await rename(join(f.root, 'source.png.orig'), join(f.root, 'source.png'))
      assert.equal((await run()).skippedPrepass, undefined)
    },
  )
