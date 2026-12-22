import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import sharp from 'sharp'
import { clearPhoto, similar } from '../dist/images.js'
import { fixture } from './fixtures.mjs'
import { product } from './compatibility.fixture.mjs'

test('native JPEGs pass the pixel guard, preserve lower widths and honor overrides and byte limits', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await product(f)
  const run = async (images = {}, rules) =>
    (await f.run({ images: { webp: false, ...images }, rules: rules ?? [] })).references[0]
  const row = await run()
  assert.equal(row.layout.galleryLayout, 'flex')
  assert.equal(row.jpegQuality, 76)
  assert.ok(row.originalBytes - row.replacementBytes >= 8192)
  assert.ok(row.variantsBytes + row.replacementBytes <= row.publicBudget)
  assert.deepEqual(row.widths, [432, 864])
  const html = await f.read('dist/index.html')
  assert.match(html, /src="\/product-1.jpg"/)
  const path = html.match(/(\/assets\/[^ ,"]+\.jpg) 1280w/)[1]
  const output = sharp(join(f.root, 'dist', path))
  assert.equal((await output.metadata()).width, 1280)
  const reference = await sharp(join(f.root, 'public/product-1.jpg')).raw().toBuffer()
  assert.ok(clearPhoto(reference, await output.raw().toBuffer(), 1280))
  assert.equal((await run()).jpegQuality, row.jpegQuality)
  const cap = await run({ maxPublicBytes: row.originalBytes })
  assert.equal(cap.jpegQuality, undefined)
  assert.deepEqual(cap.widths, row.widths)
  for (const options of [
    { quality: 88 },
    { compress: false },
    { highDpr: false },
    { strategy: 'lossless' },
    { minSavingsPercent: 95 },
    { maxPublicBytes: 0 },
    { autoSizes: false },
    { containerSizes: false },
    { runtimeResponsive: false },
  ])
    assert.equal((await run(options)).jpegQuality, undefined, JSON.stringify(options))
  const restricted = await run({}, [{ name: 'fixed', match: { asset: 'public/product-2.jpg' }, quality: 88 }])
  assert.equal(restricted.jpegQuality, 76)
  assert.equal(restricted.swapSources.length, 1)
  assert.equal(restricted.swapSources[0].jpegQuality, undefined)
})

test('same-width comparison rejects a flat shift and a loss of local texture even if the window test passes', () => {
  const a = Buffer.alloc(192 * 192 * 3, 130),
    b = Buffer.alloc(a.length, 133)
  assert.ok(similar(a, b, 192))
  assert.equal(clearPhoto(a, b, 192), false)
  for (let i = 0; i < a.length; i++) if (i % 2 === 0) a[i]++
  b.fill(130)
  assert.ok(similar(a, b, 192))
  assert.equal(clearPhoto(a, b, 192), false)
  assert.ok(clearPhoto(a, a, 192))
})

test('shared flex and carousel source sizes keep intrinsic desktop width and decline conflicting styles', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  for (const mode of ['flex', 'carousel']) {
    await product(f, mode)
    const run = async () => f.run({ images: {} }, { base: '/shop/' })
    const r = await run()
    const main = r.references.find((row) => row.swap === 'responsive')
    assert.equal(main.layout.galleryLayout, mode)
    assert.equal(main.swapSources.length, 1)
    assert.equal(main.swapSources[0].asset, 'public/product-2.jpg')
    for (const row of r.references) {
      assert.equal(row.sizes, main.sizes)
      assert.match(row.sizes, /^\(min-width: 900px\) 1280px, min\(1280px, /)
      assert.ok(row.retainedSrc)
    }
    if (mode === 'flex') assert.match(main.sizes, /max\(100vw, 18rem, 26rem\)/)
    const css = await f.read('bg.css')
    if (mode === 'flex') {
      const large =
        '/*' + ' '.repeat(33000) + '*/' + css.replace('50%', '42.5%').replace('only screen', 'screen')
      await f.put('bg.css', large)
      const cold = await run()
      assert.equal(cold.references[0].layout.galleryLayout, 'flex')
      assert.deepEqual((await run()).references[0].layout, cold.references[0].layout)
    }
    for (const conflict of [
      '#hero:hover{transform:scale(2)}',
      'main{min-width:800px}',
      'section{width:140%}',
      'img{height:320px!important}',
      '.slide{grid-column:span 2}.modal{transform:scale(1.5)}',
    ]) {
      await f.put('bg.css', css + conflict)
      assert.ok(
        (await run()).references.every((row) => !row.layout?.galleryLayout),
        conflict,
      )
    }
  }
})

test(
  'gallery admission overlaps independent sources but spends its byte budget in declaration order',
  { timeout: 5000 },
  async (t) => {
    const { Gallery } = await import('../dist/gallery.js')
    const f = await fixture()
    t.after(f.clean)
    const urls = ['first.jpg', 'missing.jpg', 'bad.jpg', 'second.jpg', 'small.jpg']
    for (const file of urls) if (file !== 'missing.jpg') await f.put('public/' + file, file)
    const sizes = '100vw',
      row = { asset: 'public/hero.png', importer: 'index.html' }
    const ctx = {
      config: {
        root: f.root,
        publicDir: join(f.root, 'public'),
        build: { copyPublicDir: true, outDir: 'dist' },
        base: '/',
      },
      protectedFiles: new Set(),
      options: {
        decide: () => ({
          enabled: ['responsive'],
          p: { responsive: true, maxVariantPixels: 1e7, maxVariantBytes: 1e7 },
        }),
      },
      encoder: {
        async optimize(path) {
          if (path.endsWith('bad.jpg')) throw Error('unsupported')
          if (path.endsWith('first.jpg')) await second
          if (path.endsWith('second.jpg')) release()
          return { width: 1600, full: { path, bytes: (path.endsWith('small.jpg') ? 2 : 6) * 1024 ** 2 } }
        },
      },
    }
    let release
    const second = new Promise((resolve) => {
      release = resolve
    })
    const files = await new Gallery().plan(ctx, join(f.root, 'index.html'), row, urls, undefined, sizes)
    assert.deepEqual(
      files.map((r) => r.url),
      ['/first.jpg', '/small.jpg'],
    )
    assert.deepEqual(
      row.swapSources.map((r) => r.asset),
      ['public/first.jpg', 'public/small.jpg'],
    )
  },
)
