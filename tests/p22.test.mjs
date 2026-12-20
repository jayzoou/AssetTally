import test from 'node:test'
import assert from 'node:assert/strict'
import { rename, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, sizes } from './fixtures.mjs'
import { inlineEntry } from '../dist/entry-style.js'
import { AnalysisCache } from '../dist/analysis-cache.js'
import { styleSample } from './p20.fixture.mjs'
import { smallEntry } from './p22.fixture.mjs'
import { screenshot } from './p15.fixture.mjs'
import { Encoder, equalRgba } from '../dist/images.js'
import { configure } from '../dist/config.js'
import sharp from 'sharp'
import assetTally from '../dist/index.js'

for (const kind of ['react', 'vue', 'html']) {
  test(
    kind + ' verifies the entry-to-CSS edge, competing resources and the response budget on every build',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const file = await smallEntry(f, kind)
      const initial = await f.read(file)
      const html = await f.read('index.html')
      const run = async (opt = {}) =>
        (await f.run({ images: false, ...opt }, { base: '/nested/', build: { manifest: false } }))
          .renderBlocking
      const cold = await run()
      assert.equal(cold.styleDecision?.reason, 'direct-entry')
      assert.equal(cold.entryDependency.direct, true)
      assert.equal(cold.entryDependency.staticChunks, 1)
      assert.equal(cold.entryDependency.competingRequests, 0)
      assert.ok(cold.inlinedStyle.gzipBytes + cold.entryDependency.documentBytes <= 14 * 1024)
      assert.equal((await run()).inlinedStyle.cached, true)
      assert.equal((await run({ inlineCss: false })).inlinedStyle, undefined)
      assert.equal((await run({ renderBlocking: false })).inlinedStyle, undefined)
      for (const tag of [
        '<link rel="preload" as="image" href="/hero.png">',
        '<meta name="x" content="' + 'x'.repeat(12500) + '">',
      ]) {
        await f.put('index.html', html.replace('</head>', tag + '</head>'))
        assert.equal((await run()).inlinedStyle, undefined)
        assert.match(await f.read('dist/index.html'), /rel="stylesheet"/)
      }
      await f.put('index.html', html)
      const css = await f.read('delay.css')
      await f.put('delay.css', '@import "https://example.org/other.css";' + css)
      const nested = await run()
      assert.equal(nested.entryDependency.nestedImport, true)
      assert.equal(nested.inlinedStyle, undefined)
      assert.ok((await run({ inlineCss: true })).inlinedStyle)
      await f.put('delay.css', css)
      await f.put('public/_headers', '/*\n Content-Security-Policy: style-src self')
      assert.equal((await run()).inlinedStyle, undefined)
      assert.equal(await f.read(file), initial)
    },
  )
}

for (const kind of ['vue', 'react']) {
  test(
    kind +
      ' skips a repository screenshot without losing marker checks, rewritten sources or text-only font hints',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const vue = kind === 'vue'
      const file = vue ? 'App.vue' : 'main.tsx'
      await rename(join(f.root, 'public/hero.png'), join(f.root, 'screenshot.png'))
      const app = (text) =>
        vue
          ? '<template><div>' + text + '</div></template>'
          : 'import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")!).render(<div>' +
            text +
            '</div>)'
      const text = '<p ' + (vue ? 'class' : 'className') + '="copy">Introduction text</p>'
      const run = () => f.run({ images: {} })
      await f.put(file, app(text))
      await f.put('reading.woff2', Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(6900)]))
      await f.put(
        'bg.css',
        '@font-face{font-family:Reading;src:url("./reading.woff2") format("woff2");font-weight:400;font-display:swap}.copy{font-family:Reading,sans-serif}',
      )
      const a = await run()
      assert.equal(a.skippedPrepass, 'no-consumer')
      assert.equal(a.buildTier, 'light')
      assert.equal(a.criticalFont?.family, 'Reading')
      assert.equal(a.encoded, 0)
      await f.put(file, app('<img class="preview" src="https://example.org/logo.png" />'))
      assert.equal((await run()).skippedPrepass, 'no-consumer')
      const rewritten = await f.run(
        {},
        {
          plugins: [
            {
              name: 'rewrite-image',
              enforce: 'pre',
              transform(code, id) {
                if (id.endsWith('/' + file))
                  return vue
                    ? app('<img src="./source.png" />')
                    : 'import hero from "./source.png";' + app('<img src={hero} />')
              },
            },
            ...f.plugins(),
            assetTally({ report: 'detailed', images: sizes }),
          ],
        },
      )
      assert.equal(rewritten.counts.optimized, 1)
      await f.put(file, app('<img src="./source.png" no-assettally />'))
      assert.equal((await run()).counts.ignored, 1)
      await f.put(file, app(text))
      await f.put('data.ts', 'const load=()=>fetch("/data.json")')
      assert.equal((await run()).buildTier, 'graph')
      await f.put('data.ts', '')
      await symlink('source.png', join(f.root, 'copy.png'))
      assert.equal((await run()).buildTier, 'graph')
    },
  )
}

test('large public-only Vue graph rechecks leaf props, native bindings, JSON loaders and JSX on each build', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.orig'))
  await f.put('bg.css', '')
  for (let i = 0; i < 16; i++)
    await f.put('Label' + i + '.vue', '<template><strong>Label</strong></template>')
  const direct =
    '<script setup>const data={photo:"/hero.png"}</script><template><img :src="data.photo" /></template>'
  await f.put('App.vue', direct)
  const run = () => f.run({ images: { sizes: '240px', widths: [240, 480] } })
  const a = await run()
  assert.equal(a.buildTier, 'direct')
  assert.equal(a.counts.optimized, 1)
  assert.deepEqual(a.references[0].widths, [240, 480])
  assert.equal((await run()).encoded, 0)
  await f.put(
    'App.vue',
    '<script setup>import Photo from "./Photo.vue"</script><template><Photo src="/hero.png"/></template>',
  )
  await f.put(
    'Photo.vue',
    '<script setup>defineProps({src:String})</script><template><img :src="src"/></template>',
  )
  const b = await run()
  assert.equal(b.buildTier, 'graph')
  assert.equal(b.componentImages.responsive, 1)
  await f.put('App.vue', direct)
  await f.put('Photo.vue', '<template><img src="/hero.png"></template>')
  await f.put('api.ts', 'const data=fetch("/data.json")')
  assert.equal((await run()).buildTier, 'graph')
  await f.put('api.ts', 'const data=answer.json()')
  assert.equal((await run()).buildTier, 'direct')
  await f.put('Page.jsx', 'export default ({src})=><img src={src}/>')
  assert.equal((await run()).buildTier, 'graph')
})

test('direct Vue tier warms only one reachable public hero via real static and dynamic imports', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.orig'))
  await f.put('bg.css', '')
  for (let i = 0; i < 16; i++) await f.put('Label' + i + '.vue', '<template>label</template>')
  await f.put('App.vue', '<template><main>App</main></template>')
  const original = await f.read('main.ts')
  const template = '<template><img src="/hero.png" width="240" alt="hero"/></template>'
  await f.put('HeroWidget.vue', template)
  await f.put(
    'Landing.vue',
    '<script setup>import HeroWidget from "./HeroWidget.vue"</script><template><HeroWidget/></template>',
  )
  const run = (images = {}) => f.run({ images })
  await f.put('main.ts', original + '\n// import("./Landing.vue")')
  const unused = await run()
  assert.equal(unused.buildTier, 'direct')
  assert.equal(unused.earlyImages, 0)
  assert.equal(unused.encoded, 0)
  await f.put('main.ts', original + '\nwindow.openLanding=()=>import("./Landing.vue")')
  const cold = await run()
  assert.equal(cold.earlyImages, 1)
  assert.ok(cold.reusedPlans > 0)
  const warm = await run()
  assert.equal(warm.earlyImages, 0)
  assert.equal(warm.moduleAnalysisSkips, 1)
  assert.equal(warm.encoded, 0)
  assert.equal(warm.buildId, cold.buildId)
  assert.equal((await run({ priority: false })).earlyImages, 0)
  const pixels = await sharp(join(f.root, 'public/hero.png')).negate().png({ compressionLevel: 0 }).toBuffer()
  const backup = join(f.root, 'hero.backup')
  await rename(join(f.root, 'public/hero.png'), backup)
  await f.put('public/hero.png', pixels)
  const updated = await run()
  assert.ok(updated.encoded > 0)
  assert.notEqual(updated.buildId, cold.buildId)
  await rename(backup, join(f.root, 'public/hero.png'))
  await f.put('Banner.vue', template)
  const ambiguous = await run()
  assert.equal(ambiguous.earlyImages, 0)
  assert.equal(ambiguous.buildId, cold.buildId)
})

test('public PNG estimates the next candidate only after validating a small rung and the fallback', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/hero.png'
  const input = await screenshot(609, 420, 0.12)
  await f.put(asset, input)
  const layout = {
    source: 'tailwind',
    basis: 'container-bound',
    sizes: '75vw',
    reserve: true,
    geometry: { mode: 'block', mobileWidth: 281, compactWidth: 245, wideWidth: 291 },
  }
  const run = async (images = {}) => {
    const enc = new Encoder(join(f.root, 'cache22'), true)
    const p = configure({ images }).decide({ asset, public: true, kind: 'img', importer: 'Hero.vue' }).p
    const result = await enc.optimize(join(f.root, asset), p, layout, false, undefined, true)
    return { result, stats: enc.stats }
  }
  const base = await run()
  const first = base.result.variants[0]
  assert.equal(first.width, 288)
  const maxVariantBytes = first.bytes + 128
  const limited = await run({ maxVariantBytes })
  assert.equal(limited.stats.skippedVariants, 1)
  assert.deepEqual(limited.result.variants, [first])
  assert.equal(limited.result.full?.bytes, base.result.full?.bytes)
  const pixels = async (image) => image.ensureAlpha().raw().toBuffer()
  assert.ok(equalRgba(await pixels(sharp(input).resize(first.width)), await pixels(sharp(first.path)), false))
  assert.equal((await run({ maxVariantBytes, widths: [288, 496], sizes: '75vw' })).stats.skippedVariants, 0)
  assert.equal((await run({ maxVariantBytes, webp: false })).stats.skippedVariants, 0)
})

test('small sheets stay external for ambiguous, cyclic, shared or incomplete static dependency chains', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = 'assets/shared-12345678.css'
  const html =
    '<html><head><script type="module" crossorigin src="/main.js"></script><link rel="stylesheet" crossorigin href="/' +
    file +
    '"></head><body></body></html>'
  const cache = new AnalysisCache(f.root, true)
  for (const [imports, direct, share] of [
    [undefined, true, false],
    [['external'], true, false],
    [[], false, false],
    [['other.js'], true, false],
    [[], true, true],
  ]) {
    const page = { type: 'asset', fileName: 'index.html', source: html }
    const chunk = (name, imports, owns) => ({
      type: 'chunk',
      fileName: name,
      isEntry: name === 'main.js',
      code: '',
      imports,
      viteMetadata: { importedCss: new Set(owns ? [file] : []) },
    })
    const bundle = {
      'index.html': page,
      [file]: { type: 'asset', fileName: file, source: styleSample(200) },
      'main.js': chunk('main.js', imports, direct),
      'other.js': chunk('other.js', ['main.js'], share),
    }
    const ctx = {
      enabled: true,
      critical: { page: 'index.html' },
      encoder: { analysis: cache },
      config: { root: f.root, base: '/', build: {}, server: {}, preview: {} },
      options: configure(),
    }
    await inlineEntry(ctx, bundle)
    assert.equal(page.source, html)
    assert.ok(bundle[file])
    if (imports?.[0] === 'other.js') assert.equal(ctx.critical.entryDependency.staticChunks, 2)
  }
})
