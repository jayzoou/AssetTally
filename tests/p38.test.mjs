import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { stat, utimes } from 'node:fs/promises'
import { deflateRawSync } from 'node:zlib'
import { fixture, backgroundFixture, photo } from './fixtures.mjs'
import { Encoder, feedbackBudget } from '../dist/images.js'
import { AnalysisCache } from '../dist/analysis-cache.js'
import { loadSheets } from '../dist/layout.js'
import { cssSites, stylesheetSites } from '../dist/markup.js'

const mib = 1024 ** 2
const padding = '/*' + 'x'.repeat(33000) + '*/'
const hero =
  '.hero{height:220px;background:linear-gradient(red,blue),url("./source.png") center / cover no-repeat}'

test('live budget honors pressure, headroom, unknown signals and the initial ceiling', () => {
  const budget = (growth, available = 0, room = Infinity) =>
    feedbackBudget(96 * mib, growth * mib, available * mib, room * mib) / mib
  assert.equal(budget(-10), 96)
  assert.equal(budget(212), 86)
  assert.equal(budget(500), 64)
  assert.equal(budget(500, 320), 40)
  assert.equal(budget(50, 1024, 160), 20)
  assert.equal(budget(0, 0, -1), 16)
})

function signals(t) {
  const state = { rss: 200, available: 2048 }
  t.mock.method(process.memoryUsage, 'rss', () => state.rss * mib)
  t.mock.method(process, 'availableMemory', () => state.available * mib)
  t.mock.method(process, 'constrainedMemory', () => 0)
  return state
}
test('RSS growth queues work, a failed task releases its permit, recovery drains in FIFO order', async (t) => {
  const state = signals(t)
  const e = new Encoder('', false)
  const entered = []
  const { promise, resolve } = Promise.withResolvers()
  const first = e.withSurfaces(
    2,
    async () => {
      entered.push(1)
      await promise
      throw Error('decode')
    },
    48 * mib,
  )
  state.rss = 510
  const second = e.withSurfaces(
    2,
    async () => {
      entered.push(2)
    },
    32 * mib,
  )
  const third = e.withSurfaces(
    2,
    async () => {
      entered.push(3)
    },
    8 * mib,
  )
  assert.deepEqual(entered, [1])
  assert.equal(e.stats.feedbackWaits, 1)
  assert.equal(e.stats.minDecodeBudgetBytes, 64 * mib)
  assert.equal(e.stats.peakSampledRss, 510 * mib)
  state.rss = 220
  resolve()
  await assert.rejects(first, /decode/)
  await Promise.all([second, third])
  assert.deepEqual(entered, [1, 2, 3])
  assert.equal(e.liveLimit, 96 * mib)
  assert.equal(e.surfacePixels + e.decodeBytes + e.surfaceQueue.length, 0)
})
test('memory headroom can fall mid-build and recover with hysteresis without stalling a single large job', async (t) => {
  const state = signals(t)
  const e = new Encoder('', false)
  const job = () => e.withSurfaces(4, async () => e.liveLimit / mib, 60 * mib)
  assert.equal(await job(), 96)
  state.available = 128
  assert.equal(await job(), 16)
  state.available = 144
  assert.equal(await job(), 16)
  state.available = 192
  assert.equal(await job(), 24)
  state.available = 0
  assert.equal(await job(), 96)
  assert.equal(e.stats.memorySamples, 5)
})
test('RSS is subtracted from a known container limit even when free memory is unknown', async (t) => {
  const state = signals(t)
  t.mock.method(process, 'constrainedMemory', () => 512 * mib)
  state.available = 0
  const e = new Encoder('', false)
  assert.equal(e.stats.decodeBudgetBytes, 48 * mib)
  state.rss = 320
  await e.withSurfaces(1, async () => {})
  assert.equal(e.liveLimit, 24 * mib)
})

for (const kind of ['html', 'react', 'vue'])
  test(
    kind + ' repeated Vite builds keep CSS and images identical and skip warm memory probes',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await backgroundFixture(f, kind, padding + hero)
      const run = () => f.run({ images: {} }, { base: '/demo/' })
      const cold = await run()
      const warm = await run()
      assert.ok(cold.memorySamples > 0 && cold.encoded > 0)
      assert.equal(warm.memorySamples + warm.encoded + warm.peakSampledRss, 0)
      assert.deepEqual(warm.references, cold.references)
      assert.deepEqual(warm.files, cold.files)
      assert.equal(warm.backgroundCacheHits, 1)
      assert.equal(warm.layoutCacheHits, kind === 'react' ? 1 : 0)
    },
  )

test('CSS replay restores live URL tokens, gradient layers and earlier cross-rule height vetoes', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const styles = { analysis: new AnalysisCache(f.root, true) }
  const blocks = new Set(['.hero'])
  const css =
    padding +
    hero +
    '@media(min-width:500px){.hero{padding:10px}}.b{background:url(data:image/svg+xml,red)}' +
    hero.replace('.hero', '.last')
  const read = (input = css, context = blocks) => stylesheetSites(styles, 'sheet.css', input, context)
  const live = await read()
  const hit = await read()
  assert.deepEqual(JSON.parse(JSON.stringify(hit)), JSON.parse(JSON.stringify(live)))
  assert.equal(hit[0].background.height, undefined)
  assert.equal(hit.at(-1).background.height, 220)
  assert.ok(hit.at(-1).background.layers.before.includes('gradient'))
  assert.equal(styles.backgroundHits, 1)
  const altered = css.replace('source.png', 'second.png')
  assert.equal((await read(altered))[0].attrs[0].value, './second.png')
  assert.equal((await read(altered, new Set()))[0].background, undefined)
  assert.equal(styles.backgroundHits, 1)
  const [key, value] = [...styles.analysis.entries][0]
  assert.ok(!value.json.includes('source.png'))
  styles.analysis.put(key, { ...JSON.parse(value.json), positions: [[10, Infinity]] })
  assert.deepEqual(await read(altered, new Set()), cssSites(altered, new Set()))
  assert.equal(styles.backgroundHits, 1)
})

test('large sheet facts survive a process boundary and invalidate with equal size and mtime', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const path = join(f.root, 'bg.css')
  const css = padding + '.hero{width:220px;display:grid}'
  const get = async (analysis = new AnalysisCache(f.root, true)) => {
    const styles = { analysis, cache: new Map() }
    const [sheet] = await loadSheets(
      f.root,
      join(f.root, 'index.html'),
      styles,
      async () => {},
      ['./bg.css'],
      [],
    )
    await analysis.save()
    return { sheet, hits: styles.layoutHits ?? 0 }
  }
  await f.put('bg.css', css)
  const old = await stat(path)
  const cold = await get()
  const warm = await get()
  assert.equal(warm.hits, 1)
  assert.deepEqual(warm.sheet, cold.sheet)
  assert.equal(Object.getPrototypeOf(warm.sheet.geometry[0].props), null)
  await f.put('bg.css', css.replace('220', '340'))
  await utimes(path, old.atime, old.mtime)
  const changed = await get()
  assert.equal(changed.hits, 0)
  assert.equal(changed.sheet.rules[0].box.width, '340px')
  const cache = new AnalysisCache(f.root, true)
  await cache.hasIndex()
  const [key, value] = [...cache.entries].find(([key]) => key.startsWith('sheet:'))
  for (const data of ['malformed', deflateRawSync(Buffer.alloc(600000)).toString('base64')]) {
    cache.put(key, { ...JSON.parse(value.json), data })
    assert.deepEqual(await get(cache), changed)
  }
})

test('earlier transforms, cache opt-out, small sheets and expanded selector lists use live input', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const path = join(f.root, 'bg.css')
  const css = padding + hero
  await f.put('bg.css', css)
  const load = async (styles) =>
    loadSheets(f.root, join(f.root, 'index.html'), styles, async () => {}, ['./bg.css'], [])
  const styles = { cache: new Map() }
  await load(styles)
  assert.ok(styles.parsedCss.has(path))
  const edited = css.replace('220', '250')
  assert.equal((await stylesheetSites(styles, path, edited))[0].background.height, 250)
  assert.equal(styles.parsedCss.size, 0)
  const analysis = new AnalysisCache(f.root, true)
  for (const text of [
    hero,
    padding +
      Array.from({ length: 1024 }, (_, i) => '.c' + i).join(',') +
      '{width:var(--' +
      'x'.repeat(900) +
      ')}',
  ]) {
    await f.put('bg.css', text)
    const [sheet] = await load({ analysis, cache: new Map() })
    assert.ok(sheet.rules.length)
    assert.equal(analysis.entries.size, 0)
  }
})

test('mixed HTML refreshes layout and background facts after a same-length change and skips replay with cache off', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const input = padding + '.bg{width:220px;background-image:url("./source.png")}'
  await f.put('bg.css', input)
  const run = () => f.run()
  await run()
  const warm = await run()
  assert.equal(warm.layoutCacheHits, 1)
  assert.equal(warm.backgroundCacheHits, 1)
  const path = join(f.root, 'bg.css')
  const info = await stat(path)
  await f.put('bg.css', input.replace('220px', '430px'))
  await utimes(path, info.atime, info.mtime)
  const changed = await run()
  assert.equal(changed.layoutCacheHits + changed.backgroundCacheHits, 0)
  const independent = await f.run({ cache: false })
  assert.equal(independent.layoutCacheHits + independent.backgroundCacheHits, 0)
  assert.deepEqual(changed.references, independent.references)
  assert.deepEqual(changed.files, independent.files)
})

test('cached CSS locations never pin a previous image when only image bytes change', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('bg.css', padding + '.bg{background:url("./source.png")}')
  const cold = await f.run()
  const path = join(f.root, 'source.png')
  const original = await stat(path)
  await photo(path, '#b12a55')
  assert.equal((await stat(path)).size, original.size)
  await utimes(path, original.atime, original.mtime)
  const hot = await f.run()
  assert.equal(hot.backgroundCacheHits, 1)
  assert.ok(hot.encoded > 0)
  assert.notDeepEqual(hot.files, cold.files)
  const independent = await f.run({ cache: false })
  assert.deepEqual(hot.files, independent.files)
  assert.deepEqual(hot.references, independent.references)
})

test('layout entries have an independent per-record cap inside the shared analysis budget', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const a = new AnalysisCache(f.root, true)
  const value = 'x'.repeat(9000)
  a.put('regular', value)
  a.put('sheet:too-large', 'x'.repeat(65536))
  for (let i = 0; i < 60; i++) a.put('sheet:' + i, 'x'.repeat(60000))
  a.put('sheet:small', value)
  assert.ok(a.bytes <= 2 * mib && a.entries.size < 60)
  assert.ok(!a.entries.has('sheet:0'))
  await a.save()
  const b = new AnalysisCache(f.root, true)
  assert.equal(await b.get('sheet:small'), value)
  b.put('regular', value)
  b.put('sheet:too-large', 'x'.repeat(65536))
  assert.equal(await b.get('regular'), undefined)
  assert.equal(await b.get('sheet:too-large'), undefined)
  assert.ok((await stat(join(f.root, 'analysis-v1.json'))).size <= 2 * mib)
})

test('constrained startup avoids double throttling but still honors falling available memory', async (t) => {
  const state = signals(t)
  state.available = 384
  const e = new Encoder('', false)
  const run = () => e.withSurfaces(10, async () => e.liveLimit / mib)
  assert.equal(await run(), 48)
  state.rss += 400
  assert.equal(await run(), 48)
  state.available = 192
  assert.equal(await run(), 24)
  state.available = 384
  assert.equal(await run(), 48)
})
