import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, photo, sizes } from './fixtures.mjs'
import { componentPreflight } from '../dist/cost.js'
import { entryStyle } from './p20.fixture.mjs'
import { inlineEntry } from '../dist/entry-style.js'
import { AnalysisCache } from '../dist/analysis-cache.js'
import { configure } from '../dist/config.js'
import { styleSample } from './p20.fixture.mjs'

test('bounded scans revisit later directories, new files and links on each build', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const config = {
    root: f.root,
    cacheDir: join(f.root, 'node_modules/.vite'),
    build: { outDir: 'dist' },
    publicDir: join(f.root, 'public'),
  }
  const scan = () => componentPreflight(config, 8192)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.bin'))
  await rename(join(f.root, 'public/hero.png'), join(f.root, 'hero.bin'))
  for (let i = 0; i < 18; i++) await mkdir(join(f.root, 'feature-' + String(i).padStart(2, '0')))
  const last = join(f.root, 'feature-17')
  assert.equal(await scan(), 'no-raster')
  await writeFile(join(last, 'photo.jpg'), 'tiny')
  assert.equal(await scan(), 'below-floor')
  await photo(join(last, 'photo.jpg'))
  assert.equal(await scan(), undefined)
  await rename(join(last, 'photo.jpg'), join(last, 'original.bin'))
  await symlink('original.bin', join(last, 'linked.png'))
  assert.equal(await scan(), undefined)
})

test('Vue skips plain-script forwarding but preserves dynamic rows, opt-outs and setup data sources', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put('bg.css', '')
  await rename(join(f.root, 'source.png'), join(f.root, 'source.bin'))
  await rename(join(f.root, 'public/hero.png'), join(f.root, 'hero.bin'))
  const classic = `<script>
 export default { setup() {return {user:{image:"/tiny.png"}, url:()=>"/tiny.png"}} }
 </script>
 <template><Widget :user="user"/><img :src="user.image"><img :src="url()"><img src="/tiny.png" no-assettally></template>`
  await f.put('App.vue', classic)
  await f.put('public/tiny.png', Buffer.alloc(1024))
  const cold = await f.run({ images: {} })
  assert.equal(cold.skippedPrepass, 'below-floor')
  assert.equal(cold.fastModules, 1)
  assert.equal(cold.counts.unsupported, 2)
  assert.equal(cold.counts.ignored, 1)
  assert.equal(cold.encoded, 0)
  assert.equal(cold.codecLoaded, false)
  await rename(join(f.root, 'public/tiny.png'), join(f.root, 'original.bin'))
  await f.put(
    'App.vue',
    '<script lang="ts" setup>const url=()=>"/remote.webp"</script><template><img :src="url()"></template>',
  )
  const empty = await f.run({ images: {} })
  assert.equal(empty.skippedPrepass, 'no-raster')
  assert.equal(empty.counts.unsupported, 1)
  assert.equal(empty.encoded, 0)
  await rename(join(f.root, 'hero.bin'), join(f.root, 'public/hero.png'))
  await f.put(
    'App.vue',
    `<script lang="ts" setup>const record={image:"/hero.png"}</script><template><img :src="record.image"/></template>`,
  )
  const next = await f.run()
  assert.equal(next.counts.optimized, 1)
  assert.equal(next.references[0].dataSource, 'object')
  assert.equal(next.fastModules, 0)
})

for (const kind of ['vue', 'react', 'html']) {
  test(
    kind + ' keeps deferred layout live for a supported image next to external and ignored sources',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const images =
        '<img src="https://example.org/remote.jpg" /><img src="/hero.png" no-assettally /><img style="width: 240px" src="/hero.png" />'
      await f.put('bg.css', '')
      if (kind === 'vue') await f.put('App.vue', '<template><section>' + images + '</section></template>')
      else if (kind === 'html')
        await f.put('index.html', '<!doctype html><html><body>' + images + '</body></html>')
      else
        await f.put(
          'main.tsx',
          'import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")!).render(<>' +
            images.replace('style="width: 240px"', 'style={{width:"240px"}}') +
            '</>)',
        )
      const r = await f.run({ images: { widths: sizes.widths, minBytes: 0 } })
      assert.equal(r.counts.ignored, 1)
      assert.equal(r.counts.unsupported, 1)
      assert.equal(r.counts.optimized, 1)
      assert.deepEqual(r.references.find((x) => x.status === 'optimized').widths, [240, 480])
      assert.equal((await f.run({ images: { widths: sizes.widths, minBytes: 0 } })).encoded, 0)
    },
  )
}

for (const kind of ['react', 'vue', 'html']) {
  test(
    kind + ' forecasts competition, rechecks HTML with a warm CSS cache, and preserves explicit choices',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await entryStyle(f, kind)
      const html = await f.read('index.html')
      const run = async (extra = {}) =>
        (await f.run({ images: false, ...extra }, { build: { manifest: false } })).renderBlocking
      await f.put('delay.css', styleSample(1060))
      const before = await run()
      assert.equal(before.styleDecision.action, 'inline')
      const image = '<img loading="eager" src="/hero.png">'
      await f.put('index.html', html.replace('</body>', image + '</body>'))
      const single = await run()
      assert.equal(single.styleDecision.reason, 'deferred-resource')
      assert.equal(single.styleDecision.secondaryRequests, 1)
      assert.equal(single.inlinedStyle.cached, true)
      const blocked = html.replace(
        '</body>',
        image + '<link rel="preload" as="fetch" href="/a.json" crossorigin></body>',
      )
      await f.put('index.html', blocked)
      const r = await run()
      assert.equal(r.styleDecision.lateRequests, 2)
      assert.equal(r.styleDecision.action, 'external')
      assert.deepEqual(
        r.styleDecision.estimates.map((x) => x.budgetBytes),
        [15000, 20000, 30000],
      )
      assert.deepEqual(
        r.styleDecision.estimates.map((x) => x.transferMs),
        [200, 500, 2000].map((n) => Math.ceil(r.styleDecision.gzipBytes / n)),
      )
      assert.match(await f.read('dist/index.html'), /rel="stylesheet"/)
      assert.equal((await run({ inlineCss: true })).styleDecision.reason, 'explicit')
      assert.equal((await run({ inlineCss: false })).styleDecision, undefined)
      assert.equal(await f.read('index.html'), blocked)
      await f.put('index.html', html.replace('</body>', image.replace('eager', 'lazy') + '</body>'))
      assert.equal((await run()).styleDecision.lateRequests, 0)
    },
  )
}

test('response spill, shared entry chunks and deferred scripts lower the automatic budget', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const filename = 'assets/app-12345678.css'
  const cache = new AnalysisCache(f.root, true)
  async function decide(prefix, body, shared = false) {
    const source =
      '<html><head>' +
      prefix +
      '<script type="module" crossorigin src="/main.js"></script><link rel="stylesheet" crossorigin href="/' +
      filename +
      '"></head><body>' +
      body +
      '</body></html>'
    const ctx = {
      enabled: true,
      critical: { page: 'index.html' },
      encoder: { analysis: cache },
      options: configure(),
      config: { root: f.root, base: '/', build: {}, server: {}, preview: {} },
    }
    const bundle = {
      'index.html': { type: 'asset', fileName: 'index.html', source },
      [filename]: { type: 'asset', fileName: filename, source: styleSample(shared ? 1960 : 820) },
      'main.js': {
        type: 'chunk',
        fileName: 'main.js',
        isEntry: true,
        code: '',
        imports: shared ? ['shared.js'] : [],
        viteMetadata: { importedCss: new Set([filename]) },
      },
      'shared.js': { type: 'chunk', fileName: 'shared.js', imports: [], code: '' },
    }
    await inlineEntry(ctx, bundle)
    return ctx.critical.styleDecision
  }
  const main = await decide('', '', true)
  assert.equal(main.reason, 'shared-entry')
  assert.equal(main.action, 'external')
  const tag = '<script defer src="/boot.js"></script>'
  const soft = await decide('', tag.repeat(3))
  assert.equal(soft.budgetBytes, 30000)
  assert.equal(soft.action, 'inline')
  const pressure = await decide('', tag.replace('defer', 'fetchpriority="high"').repeat(3))
  assert.equal(pressure.budgetBytes, 10000)
  assert.equal(pressure.action, 'external')
  const full = await decide(
    '<meta name="copy" content="' + '字'.repeat(8000) + '">',
    tag.replace('defer', 'fetchpriority="high"'),
  )
  assert.equal(full.budgetBytes, 15000 - (full.prefixBytes - 14 * 1024))
  assert.equal(full.action, 'external')
  assert.equal((await decide('', '<img loading="eager" fetchpriority="low" src="/low.png">')).lateRequests, 0)
})
