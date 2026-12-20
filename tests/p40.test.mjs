import assert from 'node:assert/strict'
import { mkdir, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fixture } from './fixtures.mjs'
import { runtimeFixture } from './runtime.fixture.mjs'
import { screenshot } from './p15.fixture.mjs'
import { transferImpact, verificationLines } from '../dist/verify.js'
import { finish } from '../dist/report.js'
import { configure } from '../dist/config.js'
import { squareLayout } from '../dist/runtime-layout.js'
import { resolveConfig } from 'vite'

test('transfer savings are signed, measured separately and handle a missing denominator', () => {
  const impact = transferImpact(
    { bytes: 1200, imageBytes: 0, afterBytes: 2000 },
    { bytes: 800, imageBytes: 200, afterBytes: 2010 },
  )
  assert.deepEqual(impact.initial, { savedBytes: 400, savedPercent: 33.33 })
  assert.deepEqual(impact.images, { savedBytes: -200, savedPercent: null })
  assert.deepEqual(impact.afterScroll, { savedBytes: -10, savedPercent: -0.5 })
  const page = {
    route: '/items',
    viewport: { width: 390, dpr: 3 },
    metrics: { bytes: 800, lcp: 1300, cls: 0 },
  }
  const [none, summary] = verificationLines({
    pages: [page, { ...page, impact, delta: { lcp: 40, fcp: -22.3456, cls: 0, layoutChanged: true } }],
  })
  assert.match(none, /no comparable baseline/)
  assert.match(
    summary,
    /390px @3x.*initial down 400 B \(33.33%\).*images up 200 B · after scroll up 10 B.*ΔFCP -22.346 ms · ΔLCP \+40 ms.*layout changed/,
  )
})

test('summary accounts for deduplicated files, pruned originals and public savings once, including growth', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'output')
  await mkdir(dir)
  await f.put('output/image.webp', '123456')
  await f.put('output/unrelated.png', '1')
  const logs = []
  const ctx = {
    config: { logger: { info: (s) => logs.push(s) } },
    rows: [{ status: 'optimized' }, { status: 'optimized' }],
    pruned: [{ bytes: 12 }],
    publicCopies: [{ before: 8, after: 6 }],
    encoder: { stats: { encoded: 1, cached: 0 } },
  }
  for (const report of ['summary', 'summary', false]) {
    ctx.options = configure({ report })
    await finish(ctx, dir, { entries: [], outputs: new Set(['image.webp', 'image.webp']) }, performance.now())
    ctx.pruned = []
  }
  assert.equal(logs.length, 2)
  assert.match(
    logs[0],
    /1 encoded · 0 cached · build window .*\n  Image files: -8 B net \(6 generated, 12 pruned, 2 saved on public copies\)/,
  )
  assert.match(logs[1], /Image files: \+4 B net.*verify --baseline/)
  assert.doesNotMatch(logs[0], /verify --baseline/)
})

for (const kind of ['react', 'vue', 'html']) {
  test(
    kind + ' deduplicates cyclic JSON references in FIFO order and accounts for cold and warm builds',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await runtimeFixture(f, kind)
      const children = Array.from({ length: 12 }, (_, i) => ({ jsonPath: '/data/' + i + '.json' }))
      await f.put('public/data/root.json', JSON.stringify({ jsonPath: '/data/list.json', children }))
      for (const [i, { jsonPath }] of children.entries())
        await f.put(
          'public' + jsonPath,
          i === 4
            ? 'bad JSON'
            : JSON.stringify({ image: i % 2 ? '/hero.png' : 'hero.png', file: '/data/root.json' }),
        )
      const first = await f.run()
      const warm = await f.run()
      assert.equal(first.buildId, warm.buildId)
      assert.equal(first.runtimeImages.files, 13)
      assert.equal(first.runtimeImages.candidates, 1)
      for (const report of [first, warm]) {
        assert.ok(report.references.some((x) => x.runtimeFile === 'public/data/list.json'))
        assert.equal(report.timings.stages.runtimeCatalog.calls, 1)
        assert.equal(report.timings.pending, 0)
        assert.equal(report.impact.runtime.sassProbes, 0)
        const files = new Set(report.optimizedFiles.map((x) => x.path))
        const generated = report.files.filter((x) => files.has(x.path)).reduce((n, f) => n + f.bytes, 0)
        assert.ok(generated > 0)
        assert.equal(report.generatedImageBytes, generated)
        assert.equal(report.impact.netImageBytes, generated - report.prunedBytes - report.publicBytesSaved)
        const { cost } = report.impact
        assert.equal(cost.buildWindowMs, report.elapsedMs)
        assert.equal(cost.trackedWallMs, report.timings.trackedWallMs)
        assert.equal(
          cost.longestStage.wallMs,
          Math.max(...Object.values(report.timings.stages).map((x) => x.wallMs)),
        )
        assert.equal(cost.encoded, report.encoded)
        assert.equal(cost.cached, report.cached)
      }
      assert.equal(warm.encoded, 0)
      assert.ok(warm.cached > 0)
      await f.put('public/data/list.json', '{"items":[]}')
      const changed = await f.run()
      assert.ok(changed.references.some((x) => x.runtimeFile === 'public/data/0.json'))
      const audit = await f.run({ mode: 'audit' })
      assert.equal(audit.impact.netImageBytes, 0)
    },
  )
}

async function thumbnail(t) {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('public/hero.png', await screenshot(360, 360, 1))
  await f.put('bg.css', '')
  await f.put(
    'main.tsx',
    'import "./Badge";fetch("/cards.json").then(r=>r.json()).then(d=>window.items=d.items.map(item=><img className="cache-image" src={item.img}/>))',
  )
  await f.put('public/cards.json', JSON.stringify({ component: 'Badge', items: [{ img: 'hero.png' }] }))
  await f.put(
    'Badge.tsx',
    'import "./badge.scss";export const Badge=({item})=><Avatar src={item.img} className="badge"/>',
  )
  await f.put('badge.scss', '@import "./theme";.badge{width:$edge;height:$edge}')
  await f.put('_theme.scss', '@import "./tokens";')
  await f.put('_tokens.scss', '$edge:80px;')
  return f
}
const sizes = (r) => r.references.find((x) => x.runtime && x.sizes)?.sizes
const css = { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } }
test('React thumbnail Sass follows transitive live input bytes and ignores incomparable cache entries', async (t) => {
  const f = await thumbnail(t)
  const run = (options = {}, styles = css) => f.run({ images: {}, ...options }, { css: styles })
  const first = await run()
  const warm = await run()
  assert.equal(sizes(first), '80px')
  assert.equal(first.buildId, warm.buildId)
  assert.deepEqual(first.impact.runtime, { sassHits: 0, sassProbes: 1 })
  assert.equal(first.timings.stages.runtimeSass.calls, 1)
  assert.deepEqual(warm.impact.runtime, { sassHits: 1, sassProbes: 0 })
  assert.equal(warm.timings.stages.runtimeSass, undefined)
  const path = join(f.root, '_tokens.scss')
  const info = await stat(path)
  await f.put('_tokens.scss', '$edge:96px;')
  await utimes(path, info.atime, info.mtime)
  const edited = await run()
  assert.equal(sizes(edited), '96px')
  assert.equal(edited.impact.runtime.sassHits, 0)
  assert.equal((await run()).impact.runtime.sassHits, 1)
  for (const result of [
    await run({ cache: false }),
    await run({}, { ...css, postcss: { plugins: [] } }),
    await run(
      {},
      { preprocessorOptions: { scss: { ...css.preprocessorOptions.scss, additionalData: '$color:red;' } } },
    ),
  ]) {
    assert.equal(sizes(result), '96px')
    assert.deepEqual(result.impact.runtime, { sassHits: 0, sassProbes: 1 })
  }
  await f.put(
    'public/cards.json',
    JSON.stringify([
      { component: 'Badge', items: [{ img: 'hero.png' }] },
      { component: 'Other', items: [{ img: '/hero.png' }] },
    ]),
  )
  const multiple = await run()
  assert.equal(sizes(multiple), undefined)
  assert.equal(multiple.timings.stages.runtimeSass, undefined)
  assert.equal(multiple.impact.runtime.sassHits, 0)
})

test('private Sass probe rejects corrupted measurements and ambiguous or newly shadowed partials', async (t) => {
  const f = await thumbnail(t)
  const slot = { selector: 'badge', sheet: join(f.root, 'badge.scss') }
  const entries = new Map()
  const run = async (cache = true) => {
    const config = await resolveConfig({ configFile: false, root: f.root, css, logLevel: 'silent' }, 'build')
    const runtime = {}
    const ctx = {
      config,
      runtime,
      options: configure({ cache }),
      encoder: {
        analysis: {
          get: async (key, accept) => (accept(entries.get(key)) ? entries.get(key) : undefined),
          put: (key, value) => entries.set(key, value),
        },
      },
    }
    const layout = await squareLayout(ctx, slot)
    return [layout?.sizes, runtime.sassHits ?? 0]
  }
  assert.deepEqual(await run(), ['80px', 0])
  assert.deepEqual(await run(), ['80px', 1])
  entries.set([...entries.keys()][0], { sizes: '80px" onload="bad', slots: [80] })
  assert.deepEqual(await run(), ['80px', 0])
  await f.put('_tokens.import.scss', '$edge:72px;')
  // Vite's importer may resolve the original before Sass checks import-only
  // alternatives. The uncached compiler is authoritative in ambiguous cases.
  const native = await run(false)
  assert.ok(['72px', '80px'].includes(native[0]))
  assert.deepEqual(await run(), native)
  assert.deepEqual(await run(), native)
  await mkdir(join(f.root, 'node_modules/colors/scss'), { recursive: true })
  await f.put('node_modules/colors/package.json', '{"name":"colors","version":"1.0.0"}')
  await f.put('node_modules/colors/scss/_size.scss', '$edge:98px;')
  await f.put('_theme.scss', '@import "colors/scss/_size.scss";')
  assert.deepEqual(await run(), ['98px', 0])
  assert.deepEqual(await run(), ['98px', 1])
  await mkdir(join(f.root, 'colors/scss'), { recursive: true })
  await f.put('colors/scss/_size.scss', '$edge:68px;')
  const shadowed = await run(false)
  assert.ok(['68px', '98px'].includes(shadowed[0]))
  assert.deepEqual(await run(), shadowed)
  assert.deepEqual(await run(), shadowed)
  // Install a previously absent dependency after caching the local partial.
  await mkdir(join(f.root, 'tokens-local/scss'), { recursive: true })
  await f.put('tokens-local/scss/_width.scss', '$edge:88px;')
  await f.put('_theme.scss', '@import "tokens-local/scss/_width.scss";')
  assert.deepEqual(await run(), ['88px', 0])
  assert.deepEqual(await run(), ['88px', 1])
  await mkdir(join(f.root, 'node_modules/tokens-local/scss'), { recursive: true })
  await f.put('node_modules/tokens-local/package.json', '{"name":"tokens-local","version":"1.0.0"}')
  await f.put('node_modules/tokens-local/scss/_width.scss', '$edge:62px;')
  const installed = await run(false)
  assert.ok(['62px', '88px'].includes(installed[0]))
  assert.deepEqual(await run(), installed)
  assert.deepEqual(await run(), installed)
})

test('ordinary React consumers skip the private Sass probe and late thumbnail consumers share one catalog', async (t) => {
  const f = await thumbnail(t)
  const shared = await f.read('main.tsx')
  const ordinary = shared.replace('className="cache-image" ', '')
  await f.put('main.tsx', ordinary)
  const direct = await f.run({ images: {} }, { css })
  assert.equal(direct.timings.stages.runtimeCatalog.calls, 1)
  assert.equal(direct.timings.stages.runtimeLayouts, undefined)
  assert.equal(direct.impact.runtime.sassProbes, 0)
  await f.put(
    'main.tsx',
    ordinary + ';' + shared.slice(shared.indexOf('fetch(')).replace('window.items', 'window.cache'),
  )
  const both = await f.run({ images: {} }, { css })
  assert.equal(both.timings.stages.runtimeCatalog.calls, 1)
  assert.equal(both.timings.stages.runtimeLayouts.calls, 1)
  assert.equal(both.impact.runtime.sassProbes, 1)
  assert.ok(both.references.some((r) => r.runtime && r.sizes === '80px'))
  assert.ok(both.references.some((r) => r.runtime && !r.sizes))
})

test('runtime catalog retains file and byte limits even when siblings are read concurrently', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await runtimeFixture(f, 'react')
  const names = Array.from({ length: 40 }, (_, i) => ({ jsonPath: '/data/' + i + '.json' }))
  await f.put('public/data/root.json', JSON.stringify(names))
  for (const [i, { jsonPath }] of names.entries())
    await f.put('public' + jsonPath, i === 31 ? '{"image":"hero.png"}' : '{}')
  const limited = await f.run()
  assert.equal(limited.runtimeImages.files, 32)
  assert.equal(limited.runtimeImages.candidates, 0)
  for (let i = 0; i < 5; i++)
    await f.put(
      'public/data/' + i + '.json',
      JSON.stringify({ padding: 'x'.repeat(240000), ...(i === 4 ? { image: 'hero.png' } : {}) }),
    )
  const full = await f.run()
  assert.equal(full.runtimeImages.candidates, 0)
  await f.put('public/data/3.json', '{}')
  const next = await f.run()
  assert.equal(next.runtimeImages.candidates, 1)
  assert.ok(next.references.some((r) => r.runtimeFile === 'public/data/4.json'))
})
