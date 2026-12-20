import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, stat, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { fixture, markup, sizes, photo } from './fixtures.mjs'

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' real production build, per-reference exceptions, cache and hash invalidation', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const before = await f.read('index.html')
    const one = await f.run()
    assert.equal(one.counts.optimized, 4)
    assert.equal(one.counts.ignored, kind === 'html' ? 1 : 2)
    assert.ok(one.encoded > 0)
    assert.deepEqual(one.retainedPublic, ['hero.png'])
    assert.ok(one.optimizedFiles.length > 0)
    assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|node_modules|\.vite\//)
    const responsive = one.references.filter((x) => x.widths?.length)
    assert.equal(responsive.length, 2)
    assert.equal(
      one.variants,
      responsive.reduce((sum, x) => sum + x.widths.length, 0),
    )
    assert.ok(
      responsive.every(
        (x) => x.widths.includes(240) && x.variantsBytes < x.replacementBytes * x.widths.length,
      ),
    )
    assert.ok(one.references.some((r) => r.methods.includes('webp')))
    assert.equal(await f.read('index.html'), before)
    assert.ok(
      (await readFile(join(f.root, 'public/hero.png'))).equals(await readFile(join(f.root, 'dist/hero.png'))),
    )
    const files = await f.files()
    for (const file of files.filter((p) => /\.(html|css|js)$/.test(p))) {
      const text = await f.read('dist/' + file)
      assert.doesNotMatch(text, /no-assetta|@fs|[?]no-inline|\.assettally\/cache|node_modules\/\.vite/)
      assert.ok(!text.includes(f.root))
      if (kind === 'html') assert.doesNotMatch(text, /<script/)
    }
    for (const item of Object.values(JSON.parse(await f.read('dist/.vite/manifest.json'))))
      assert.ok(files.includes(item.file))
    const warm = await f.run()
    assert.equal(warm.buildId, one.buildId)
    assert.equal(warm.encoded, 0)
    assert.ok(warm.cached > 0)
    const excluded = await f.run({
      exclude: 'public/**',
      rules: [{ name: 'disable', match: { asset: 'source.png' }, ignore: true }],
    })
    assert.equal(excluded.encoded, 0)
    assert.equal(excluded.cached, 0)
    assert.equal(excluded.counts.optimized, undefined)
    assert.equal(excluded.counts.excluded, 2)
    assert.ok(
      excluded.references.some((r) => r.ignore && r.status === 'ignored' && r.reasons.includes('excluded')),
    )
    await photo(join(f.root, 'public/hero.png'), 'red')
    const changed = await f.run()
    assert.notEqual(changed.buildId, one.buildId)
    assert.ok(changed.encoded > 0 && changed.cached > 0)
    assert.notDeepEqual((await f.files()).sort(), files.sort())
  })

test('rules and page markers only subtract methods, audit consumes markers', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'index.html',
    markup +
      ['', 'webp', 'webp responsive', 'compress responsive', 'all', 'false']
        .map((v, i) => '<img src="/hero.png" ' + (i ? 'no-assettally="' + v + '"' : '') + ' />')
        .join(''),
  )
  const r = await f.run({ rules: [{ name: 'logo', match: { asset: 'public/*.png' }, quality: 93 }] })
  assert.deepEqual(
    r.references.map((x) => x.methods),
    [['compress', 'webp', 'responsive'], ['compress', 'responsive'], ['compress'], ['webp'], [], []],
  )
  assert.equal(r.references[1].parameters.quality, 93)
  const html = await f.read('dist/index.html')
  assert.match(html, /\.webp/)
  assert.doesNotMatch(html, /no-assetta/)
  assert.equal((html.match(/srcset=/g) ?? []).length, 2)
  for (const opts of [
    { mode: 'audit' },
    { images: false },
    { images: { webp: false, compress: false, responsive: false } },
  ]) {
    const r = await f.run(opts)
    assert.equal(r.encoded, 0)
    assert.doesNotMatch(await f.read('dist/index.html'), /no-assetta|srcset|webp/)
  }
})

test('default, lossless, preload, picture, existing srcset, invalid images and blocked URLs', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('public/broken.png', Buffer.alloc(80000))
  await f.put(
    'index.html',
    markup +
      `<link rel="preload" as="image" href="/hero.png">
    <img src="/hero.png"><picture><img src="./source.png"></picture>
    <img src="./source.png" srcset="./source.png 960w">
    <img src="./source.png"><img src="https://example.com/img.jpg">
    <img src="/broken.png">`,
  )
  const r = await f.run({ images: { strategy: 'lossless', sizes: '200px' } })
  assert.equal(r.counts.failed, 1)
  assert.equal(r.counts.unsupported, 4)
  assert.equal(r.counts.optimized, 1)
  assert.equal(r.variants, 0)
  const image = r.files.find((x) => x.type === 'images' && x.path.includes('assets/') && x.bytes < 20000)
  assert.ok(image)
  const raw = (p) => sharp(join(f.root, p)).ensureAlpha().raw().toBuffer()
  assert.ok((await raw('source.png')).equals(await raw('dist/' + image.path)))
})

test('relative base, MPA, custom output, publicDir, alias and no persistent cache', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await mkdir(join(f.root, 'sub'))
  await mkdir(join(f.root, 'static'))
  await photo(join(f.root, 'static/map.png'))
  await f.put('index.html', markup + '<img src="/map.png">')
  await f.put('sub/about.html', markup + '<img src="../source.png"><link rel="stylesheet" href="../bg.css">')
  await f.put('bg.css', '.hero{background:url("@art/source.png")}')
  const r = await f.run(
    { cache: false },
    {
      base: './',
      publicDir: 'static',
      resolve: { alias: { '@art': f.root } },
      build: {
        outDir: 'build',
        assetsDir: 'media',
        rollupOptions: { input: [join(f.root, 'index.html'), join(f.root, 'sub/about.html')] },
      },
    },
  )
  assert.equal(r.counts.optimized, 3)
  assert.match(await f.read('build/sub/about.html'), /\.\.\/media\//)
  assert.match(await f.read('build/index.html'), /\.\/media\//)
  assert.equal(r.cached, 0)
  await assert.rejects(stat(join(f.root, 'dist')))
})
test('React and Vue dynamic opt-outs fail before a side effect can run', async (t) => {
  for (const kind of ['vue', 'react']) {
    const f = await fixture(kind)
    t.after(f.clean)
    await f.put(
      kind === 'vue' ? 'App.vue' : 'main.tsx',
      kind === 'vue'
        ? '<template><img :no-assettally="choose()" src="/hero.png"></template>'
        : 'const app=<img src="/hero.png" no-assettally={choose()} />',
    )
    await assert.rejects(f.run(), /no-assettally must be static/)
  }
})
test('known hydration entry stays unmodified', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put(
    'main.tsx',
    `import {hydrateRoot} from 'react-dom/client';hydrateRoot(document.body,<img src="/hero.png"/>)`,
  )
  const r = await f.run()
  assert.equal(r.encoded, 0)
  assert.equal(r.counts.optimized, undefined)
})

test('named asset imports in React and Vue resolve one static barrel without rewriting other bindings', async (t) => {
  for (const kind of ['react', 'vue']) {
    const f = await fixture(kind)
    t.after(f.clean)
    await f.put(
      'assets.ts',
      "import photo from './source.png';export { photo as banner }; export const dynamic = () => photo",
    )
    const entry = kind === 'vue' ? 'App.vue' : 'main.tsx'
    await f.put(
      entry,
      (await f.read(entry)).replace(
        "import hero from './source.png'",
        "import {banner as hero} from './assets'",
      ),
    )
    const r = await f.run()
    const tags = r.references.filter((row) => row.importer === entry && row.asset === 'source.png')
    assert.deepEqual(
      tags.map((t) => t.status),
      ['optimized', 'ignored'],
    )
    assert.ok(tags[0].widths.length > 0)
    await f.put('assets.ts', "export { default as banner } from './source.png'")
    assert.equal((await f.run()).counts.optimized, 4)
    await f.put('assets.ts', 'export const banner = window.location.pathname')
    assert.equal((await f.run()).counts.optimized, 3)
  }
})
test('corrupt cache entry is regenerated and does not change the delivered site', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const cfg = { cacheDir: join(f.root, 'local-cache') }
  const cold = await f.run({}, cfg)
  const cache = join(f.root, 'local-cache/assettally')
  const image = (await readdir(cache)).find((p) => p.endsWith('.webp'))
  assert.ok(image)
  await writeFile(join(cache, image), 'truncated')
  const warm = await f.run({}, cfg)
  assert.equal(warm.encoded, 1)
  assert.ok(warm.cached > 0)
  assert.equal(cold.buildId, warm.buildId)
})
test('HTML escaped paths, author settings, explicit naming and same filenames', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await mkdir(join(f.root, '图 片'))
  await photo(join(f.root, '图 片/hero.png'), 'green')
  await f.put(
    'index.html',
    markup +
      '<img src="/hero.png" alt="hello" loading="eager" fetchpriority="high" width="480" height="240"><img src="./' +
      encodeURIComponent('图 片') +
      '/hero.png">',
  )
  const r = await f.run(
    { images: {} },
    {
      build: { assetsInlineLimit: 0, rollupOptions: { output: { assetFileNames: 'files/[hash][extname]' } } },
    },
  )
  assert.equal(r.counts.optimized, 2)
  assert.equal(r.variants, 0)
  const html = await f.read('dist/index.html')
  assert.match(html, /alt="hello" loading="eager" fetchpriority="high" width="480" height="240"/)
  assert.equal(new Set([...html.matchAll(/src="(\/files\/[^"]+)"/g)].map((m) => m[1])).size, 2)
})
test('JPEG EXIF rotation, unsupported animation and limit violations preserve the original', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await sharp(join(f.root, 'source.png'))
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toFile(join(f.root, 'public/rotate.jpg'))
  const png = await readFile(join(f.root, 'source.png'))
  await f.put('public/animated.png', Buffer.concat([png, Buffer.from('acTL')]))
  await f.put('public/large.png', Buffer.alloc(32 * 1024 * 1024 + 1))
  await f.put('index.html', markup + '<img src="/rotate.jpg"><img src="/animated.png"><img src="/large.png">')
  const r = await f.run()
  assert.equal(r.encoded, 0)
  assert.equal(r.counts.unsupported, 2)
  assert.equal(r.counts.limit, 1)
})

test('font analysis detects duplicate local files and HTML preload hints', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  for (const name of ['a', 'b']) await f.put('public/' + name + '.woff2', Buffer.alloc(64, 2))
  await f.put('index.html', markup + '<link rel="preload" as="font" href="/a.woff2">'.repeat(2))
  const detail = await f.run()
  assert.deepEqual(detail.duplicateFonts, [['a.woff2', 'b.woff2']])
  assert.equal(detail.duplicateFontPreloads.length, 1)
  const disabled = await f.run({ analyze: { fonts: false, js: false, css: false } })
  assert.equal(disabled.totals.fonts, undefined)
  assert.equal(disabled.totalBytes, detail.totalBytes)
  assert.equal(disabled.duplicateFontPreloads.length, 0)
})
test('explicit client markers are rejected for known hydration boundaries', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put(
    'main.tsx',
    "import {hydrateRoot} from 'react-dom/client';hydrateRoot(document.body,<img no-assettally src='/hero.png'/>)",
  )
  await assert.rejects(f.run(), /no-assettally requires a client-only build/)
})
test('no persistent cache gives reproducible names with a custom manifest', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const run = () => f.run({ cache: false }, { build: { manifest: 'assets.json' } })
  const a = await run()
  assert.doesNotMatch(await f.read('dist/assets.json'), /\.assettally-tmp-/)
  assert.equal((await run()).buildId, a.buildId)
})
