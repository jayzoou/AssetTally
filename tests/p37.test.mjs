import test from 'node:test'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { decodeBudget, decodeCost, Encoder } from '../dist/images.js'
import { componentPreflight } from '../dist/cost.js'
import { finish } from '../dist/report.js'
import { configure } from '../dist/config.js'
import assetTally from '../dist/index.js'
import { fixture } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'

const mib = 1024 ** 2

test('light Vue reuses only previously loaded matching compilers and isolates projects', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const { loadedVue } = await import('../dist/vue.js?workspace')
  const own = createRequire(import.meta.url)
  const dom = own('@vue/compiler-dom')
  const sfc = own('@vue/compiler-sfc')
  const domVersion = own('@vue/compiler-dom/package.json').version
  for (const variant of ['same', 'dom-mismatch', 'sfc-mismatch', 'unloaded']) {
    const root = join(f.root, variant)
    const id = join(root, 'App.vue')
    const local = createRequire(id)
    for (const name of ['@vue/compiler-dom', '@vue/compiler-sfc']) {
      const dir = join(root, 'node_modules', name)
      await mkdir(dir, { recursive: true })
      const version = name.endsWith('dom') ? (variant === 'dom-mismatch' ? '0.0.0' : domVersion) : sfc.version
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }))
      const file = join(dir, 'index.js')
      await writeFile(file, 'throw Error("unexpected compiler evaluation")')
      if (variant !== 'unloaded') {
        const api = name.endsWith('dom')
          ? dom
          : variant === 'sfc-mismatch'
            ? { ...sfc, version: '0.0.0' }
            : sfc
        local.cache[file] = { loaded: true, exports: api }
        t.after(() => {
          delete local.cache[file]
        })
      }
    }
    const pair = loadedVue(id)
    if (variant === 'same') {
      assert.equal(pair.dom, dom)
      assert.equal(pair.parse, sfc.parse)
      assert.equal(loadedVue(id).dom, dom)
    } else assert.equal(pair, undefined)
  }
  assert.equal(loadedVue('relative.vue'), undefined)
})

test('admission bounds use the lower known memory reading, with a floor and a ceiling', () => {
  assert.equal(decodeBudget(0, 0), 96 * mib)
  assert.equal(decodeBudget(32 * mib, 0), 16 * mib)
  assert.equal(decodeBudget(640 * mib, 0), 80 * mib)
  assert.equal(decodeBudget(0, 256 * mib), 32 * mib)
  assert.equal(decodeBudget(2 ** 31, 1024 * mib), 48 * mib)
  assert.equal(decodeBudget(384 * mib, 2 ** 31), 48 * mib)
})
test('candidate estimates preserve RGB, alpha, compressed input and ICC costs', () => {
  const rgb = decodeCost(200, 40, 25, 3, false)
  assert.equal(rgb, 600 + 480 + 25)
  assert.equal(decodeCost(200, 40, 25, 4, false), rgb + 200)
  assert.equal(decodeCost(200, 40, 25, undefined, false), rgb + 200)
  assert.equal(decodeCost(200, 40, 25, 3, true), rgb + 160)
  assert.ok(decodeCost(200, 80, 25, 3, false) > rgb)
})
test('byte pressure queues independently of pixels, rejects safely, then admits an oversized candidate alone', async () => {
  const e = new Encoder('', false)
  const cap = e.stats.decodeBudgetBytes
  const events = []
  let release
  const gate = new Promise((r) => (release = r))
  const run = (n, weight) =>
    e.withSurfaces(
      12,
      async () => {
        events.push(n)
        if (n === 1) await gate
        if (n === 2) throw Error('bad input')
        if (n === 3) assert.equal(e.surfacePixels, 12)
      },
      weight,
    )
  const done = Promise.allSettled([run(1, cap - 100), run(2, 101), run(3, cap + 1), run(4, 1)])
  assert.deepEqual(events, [1])
  release()
  assert.equal((await done)[1].status, 'rejected')
  assert.deepEqual(events, [1, 2, 3, 4])
  assert.equal(e.stats.oversizedDecodes, 1)
  assert.ok(e.stats.decodeWaits >= 2)
  assert.equal(e.stats.peakDecodeBytes, cap + 1)
  assert.equal(e.surfaceQueue.length + e.surfacePixels + e.decodeBytes, 0)
})
test('two images share the last available byte without stalling', async () => {
  const e = new Encoder('', false)
  const cap = e.stats.decodeBudgetBytes
  await Promise.all([cap - 1, 1].map((bytes) => e.withSurfaces(1, async () => {}, bytes)))
  assert.equal(e.stats.peakDecodeBytes, cap)
  assert.equal(e.stats.decodeWaits, 0)
  assert.equal(e.decodeBytes, 0)
})
test('constrained medium cards retain per-image overlap, color and warm cache identity', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const files = []
  for (let i = 0; i < 2; i++) {
    const file = 'public/img' + i + '.png'
    await f.put(file, await screenshot(1920, 1080, 0.12 + i * 0.02, 3))
    files.push(join(f.root, file))
  }
  const policy = configure({}).decide({
    kind: 'img',
    asset: 'public/img.png',
    public: true,
    importer: 'App.tsx',
  }).p
  const card = { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true }
  const run = (e) => Promise.all(files.map((p) => e.optimize(p, policy, card, false, undefined, true)))
  const dir = join(f.root, 'limited')
  const signal = t.mock.method(process, 'availableMemory', () => 384 * mib)
  const e = new Encoder(dir, true)
  signal.mock.restore()
  const result = await run(e)
  assert.ok(e.stats.limitedMemory && e.stats.peakDecodeBytes > 0)
  assert.ok(e.stats.peakDecodeBytes <= e.stats.decodeBudgetBytes)
  if (availableParallelism() >= 4 && e.stats.decodeBudgetBytes >= 48 * mib)
    assert.equal(e.stats.mediumCards, 2)
  assert.ok(e.stats.peakSharedBytes <= 12 * mib)
  assert.equal(e.sharedBytes + e.surfacePixels + e.decodeBytes, 0)
  await e.trimCache()
  const normal = await run(new Encoder(join(f.root, 'normal'), false))
  for (let i = 0; i < 2; i++) {
    const bytes = (r) => Promise.all(r.variants.map((v) => readFile(v.path)))
    assert.ok(result[i].variants.length)
    assert.deepEqual(await bytes(result[i]), await bytes(normal[i]))
  }
  const warm = new Encoder(dir, true)
  assert.deepEqual(await run(warm), result)
  assert.equal(warm.stats.peakDecodeBytes + warm.stats.encoded, 0)
})
test('direct preflight revisits the second batch and rejects invalid text or new forwarding', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'source.bin'))
  const config = {
    root: f.root,
    publicDir: join(f.root, 'public'),
    build: { outDir: 'dist' },
    cacheDir: join(f.root, 'cache'),
  }
  const scan = () => componentPreflight(config, 128)
  for (let i = 0; i < 32; i++) await f.put('Page' + i + '.vue', '<template>页面</template>')
  assert.equal((await scan()).direct, true)
  await f.put('zz.vue', Buffer.from([0xff]))
  assert.equal(await scan(), undefined)
  await f.put('zz.vue', '<script setup>defineProps(["src"])</script><template><img :src="src"></template>')
  assert.equal(await scan(), undefined)
})
test('summary counts all files and unique widths across batches without evaluating detailed diagnostics', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'out')
  await mkdir(dir)
  const logs = []
  const ctx = {
    options: configure({}),
    config: { logger: { info: (s) => logs.push(s) } },
    rows: [
      { asset: 'a', status: 'optimized', widths: [90, 110] },
      { asset: 'a', status: 'optimized', widths: [90] },
    ],
    pruned: [],
    encoder: { stats: { cached: 2 } },
    get critical() {
      throw Error('unexpected detailed pass')
    },
  }
  for (let i = 0; i < 51; i++) await writeFile(join(dir, i + '.png'), '123')
  await finish(ctx, dir, { entries: [], outputs: new Set(['50.png']) }, performance.now())
  assert.equal(logs.length, 1)
  assert.match(logs[0], /2\/2 optimized.*2 widths.*2 cached/)
  assert.match(logs[0], /total 153 B/)
})
for (const kind of ['react', 'vue', 'html'])
  test(kind + ' default and detailed builds preserve identical output and lazy cache behavior', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const run = async (report) => {
      const { build } = await import('vite')
      await build({
        configFile: false,
        root: f.root,
        logLevel: 'silent',
        plugins: [...f.plugins(), assetTally(report === undefined ? {} : { report })],
      })
      const files = await readdir(join(f.root, 'dist'), { recursive: true, withFileTypes: true })
      return Promise.all(
        files
          .filter((x) => x.isFile())
          .map((x) => join(x.parentPath, x.name))
          .sort()
          .map(async (path) => [path, await readFile(path)]),
      )
    }
    const original = await run()
    assert.deepEqual(await run('detailed'), original)
    const warm = JSON.parse(await f.read('.assettally/build.json'))
    assert.ok(warm.counts.optimized && warm.cached)
    assert.equal(warm.peakDecodeBytes, 0)
    assert.deepEqual(await run(false), original)
  })
