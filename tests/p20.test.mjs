import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile, readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import sharp from 'sharp'
import { Encoder, equalRgba } from '../dist/images.js'
import { fixture, photo } from './fixtures.mjs'
import { entryStyle, styleSample } from './p20.fixture.mjs'
import { configure } from '../dist/config.js'
import { inlineEntry } from '../dist/entry-style.js'
import { installationKey } from '../dist/codec.js'
import { AnalysisCache } from '../dist/analysis-cache.js'
for (const kind of ['react', 'vue', 'html']) {
  test(
    kind + ' keeps a single private stylesheet at the entry link position across cold and warm builds',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const entry = await entryStyle(f, kind)
      const src = await f.read(entry),
        doc = await f.read('index.html')
      const run = async (options = {}, extra = {}) =>
        f.run(options, { base: '/nested/', build: { manifest: false }, ...extra })
      const cold = await run()
      const proof = cold.renderBlocking.inlinedStyle
      assert.ok(proof.gzipBytes >= 12288)
      assert.equal(proof.cached, false)
      const page = await f.read('dist/index.html')
      const style = page.match(/<style>([^<]+)<\/style>/)?.[1]
      assert.ok(style?.includes('#app'))
      assert.equal(proof.bytes, Buffer.byteLength(style))
      assert.equal(proof.gzipBytes, gzipSync(style).length)
      assert.ok(!(await f.files()).includes(proof.file))
      assert.ok(!page.includes(proof.file))
      const warm = await run()
      assert.equal(warm.buildId, cold.buildId)
      assert.equal(warm.renderBlocking.inlinedStyle.cached, true)
      assert.equal((await run({ cache: false })).renderBlocking.inlinedStyle.cached, false)
      assert.equal(await f.read(entry), src)
      assert.equal(await f.read('index.html'), doc)
      await f.put('delay.css', styleSample(1024))
      const changed = await run()
      assert.notEqual(changed.buildId, cold.buildId)
      assert.equal(changed.renderBlocking.inlinedStyle.cached, false)
      for (const options of [
        { mode: 'audit' },
        { inlineCss: false },
        { renderBlocking: false },
        { exclude: 'delay.css' },
        { include: '**/*.png' },
      ]) {
        assert.equal((await run(options)).renderBlocking.inlinedStyle, undefined)
        assert.match(await f.read('dist/index.html'), /rel="stylesheet"/)
      }
    },
  )
}
test('entry CSS respects existing policies, filters, manifests, deployment headers and relative bases', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await entryStyle(f, 'html')
  const doc = await f.read('index.html')
  const check = async (extra = {}) =>
    (await f.run({}, { build: { manifest: false }, ...extra })).renderBlocking.inlinedStyle
  assert.ok(await check())
  assert.equal(await check({ base: './' }), undefined)
  assert.equal(await check({ build: { manifest: true } }), undefined)
  assert.equal(await check({ build: { sourcemap: true } }), undefined)
  assert.equal(await check({ html: { cspNonce: 'site-nonce' } }), undefined)
  assert.equal(
    await check({ preview: { headers: { 'Content-Security-Policy': "default-src 'self'" } } }),
    undefined,
  )
  for (const attr of ['no-assettally', 'media="screen"', 'disabled', 'onload="init()"']) {
    await f.put('index.html', doc.replace('<link ', '<link ' + attr + ' '))
    assert.equal(await check(), undefined, attr)
  }
  await f.put(
    'index.html',
    doc.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="style-src 'self'">`),
  )
  assert.equal(await check(), undefined)
  await f.put('index.html', doc)
  await f.put('vercel.json', '{"rewrites":[]}')
  assert.ok(await check())
  await f.put('vercel.json', '{"headers":[]}')
  assert.equal(await check(), undefined)
  await f.put('vercel.json', '{}')
  await f.put('public/_headers', "/*\n Content-Security-Policy: style-src 'self'")
  assert.equal(await check(), undefined)
  assert.throws(() => configure({ inlineCss: 'always' }), /inlineCss/)
})
test('CSS URL semantics, shared references and raw-text safety win over forced inlining', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const href = '/assets/index-abc123XY.css'
  const file = href.slice(1)
  const tag = '<link rel="stylesheet" crossorigin href="' + href + '">'
  const attempt = async (css, head = tag, extra = {}) => {
    const page = {
      type: 'asset',
      fileName: 'index.html',
      source: '<!doctype html><html><head>' + head + '</head><body></body></html>',
    }
    const config = { root: f.root, base: '/', build: {}, server: {}, preview: {} }
    const ctx = {
      enabled: true,
      critical: { page: 'index.html' },
      options: configure({ inlineCss: true }),
      config,
      encoder: { analysis: new AnalysisCache(f.root, false) },
    }
    const bundle = { 'index.html': page, [file]: { type: 'asset', fileName: file, source: css }, ...extra }
    await inlineEntry(ctx, bundle)
    const proof = ctx.critical.inlinedStyle
    assert.equal(!!bundle[file], !proof)
    assert.equal(page.source.includes('<style>'), !!proof)
    return !!proof
  }
  assert.ok(await attempt('body{background:url(/assets/img.png)}'))
  assert.ok(
    await attempt('@import "https://example.test/font.css"; div{background:url(data:image/gif;base64,A)}'),
  )
  for (const css of [
    'a{background:url(../a.png)}',
    'div{mask:url(#s)}',
    '@import "other.css";',
    '@import url(./a.css);',
    'body{background:u\\72l(img.png)}',
    'body{background:image-set("hero.jpg" 1x)}',
    'a{content:"</StYlE><script>"}',
    '@charset "utf-8";',
    '/*# sourceMappingURL=file.css.map */',
    styleSample(2800),
  ])
    assert.equal(await attempt(css), false, css.slice(0, 40))
  for (const head of [
    tag + tag,
    tag.replace('crossorigin', 'media="print"'),
    tag.replace('crossorigin', 'integrity="abc"'),
    '<link rel="preload" as="style" href="' + href + '">' + tag,
    tag + '<base href="/">',
  ])
    assert.equal(await attempt('body{}', head), false)
  for (const other of [
    { fileName: 'second.html', type: 'asset', source: 'x' },
    { fileName: 'deps.js', type: 'chunk', code: 'import "' + href + '"' },
    { fileName: 'lazy.js', type: 'chunk', code: '', viteMetadata: { importedCss: new Set([file]) } },
    { fileName: 'meta.json', type: 'asset', source: JSON.stringify([file]) },
  ])
    assert.equal(await attempt('body{}', tag, { extra: other }), false)
})
test('a complete codec hit verifies bytes without loading Sharp, partial hits rebuild only misses', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const cacheDir = join(f.root, 'cache')
  const run = (opts) => f.run(opts, { cacheDir })
  const cold = await run()
  assert.ok(cold.codecLoaded && cold.encoded > 0)
  const warm = await run()
  assert.equal(warm.buildId, cold.buildId)
  assert.equal(warm.encoded, 0)
  if (await installationKey()) {
    assert.ok(warm.codecCacheHit)
    assert.equal(warm.codecLoaded, false)
  }
  const folder = join(cacheDir, 'assettally')
  const { readdir } = await import('node:fs/promises')
  const name = (await readdir(folder)).find((n) => n.endsWith('.webp'))
  assert.ok(name)
  const bytes = await readFile(join(folder, name))
  await writeFile(join(folder, name), 'corrupt')
  const restored = await run()
  assert.ok(restored.codecLoaded && restored.encoded > 0 && restored.encoded < cold.encoded)
  assert.deepEqual(await readFile(join(folder, name)), bytes)
  assert.equal(restored.buildId, cold.buildId)
  await photo(join(f.root, 'source.png'), '#867636')
  const update = await run()
  assert.ok(update.codecLoaded && update.encoded > 0)
  assert.notEqual(update.buildId, cold.buildId)
  const bypass = await run({ cache: false })
  assert.equal(bypass.codecCacheHit, false)
  assert.ok(bypass.codecLoaded)
  assert.equal(update.buildId, bypass.buildId)
  await writeFile(join(folder, 'analysis-v1.json'), 'truncated')
  const repair = await run()
  assert.ok(repair.codecLoaded && !repair.codecCacheHit)
  assert.equal(repair.buildId, update.buildId)
})

test('inferred public PNG geometry skips duplicate fallback encoding while explicit widths keep both candidates', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = 'public/hero.png'
  const source = await sharp(join(f.root, file)).resize(512, 300).png({ compressionLevel: 0 }).toBuffer()
  await f.put(file, source)
  const layout = { sizes: '192px', geometry: { mobileWidth: 192 } }
  async function run(images, folder) {
    const encoder = new Encoder(join(f.root, folder), true)
    const policy = configure({ images }).decide({
      asset: file,
      public: true,
      kind: 'img',
      importer: 'Card.vue',
    }).p
    const result = await encoder.optimize(join(f.root, file), policy, layout, false, undefined, true)
    return { stats: encoder.stats, variants: result.variants ?? [] }
  }
  const auto = await run({}, 'auto')
  const manual = await run({ sizes: '192px', widths: [192, 384] }, 'manual')
  assert.ok(auto.stats.predictedSkips > 0)
  assert.equal(manual.stats.predictedSkips, 0)
  assert.ok(auto.stats.encoded < manual.stats.encoded)
  const small = auto.variants.find((v) => v.width === 192)
  assert.equal(small?.format, 'webp')
  assert.deepEqual(
    manual.variants.map((v) => v.width),
    [192, 384],
  )
  const ref = await sharp(source).resize(small.width).ensureAlpha().raw().toBuffer()
  const actual = await sharp(small.path).ensureAlpha().raw().toBuffer()
  assert.ok(equalRgba(ref, actual, false))
  const warm = await run({}, 'auto')
  assert.equal(warm.stats.encoded, 0)
  assert.deepEqual(warm.variants, auto.variants)
})
