import assetTally from '../dist/index.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { availableParallelism } from 'node:os'
import { mkdir, readFile, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fullMemoryBudget, fixture, componentFixture } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { Encoder } from '../dist/images.js'
import { configure } from '../dist/config.js'

const policy = (images = {}) =>
  configure({ images }).decide({ asset: 'public/a.png', public: true, kind: 'img', importer: 'Card.vue' }).p
const optimize = (encoder, file, options = {}) =>
  encoder.optimize(file, policy(options), cover, false, undefined, true)

test('mixed card probes wait for large permits and release the queue after errors', async (t) => {
  fullMemoryBudget(t)
  const f = await fixture()
  t.after(f.clean)
  const enc = new Encoder(join(f.root, 'mix'), true, true)
  const files = await Promise.all(
    Array.from({ length: 7 }, async (_, i) => {
      const file = 'public/card' + i + '.png'
      // Each small compressed input expands beyond the light card allowance.
      await f.put(file, i === 4 ? Buffer.alloc(90000) : await screenshot(2000, 1000, 0.105 + 0.01 * i, 6))
      return join(f.root, file)
    }),
  )
  let running = 0,
    peak = 0
  const encode = enc.encode.bind(enc)
  let release
  const gate = new Promise((done) => {
    release = done
  })
  const timer = setTimeout(release, 5000)
  t.after(() => clearTimeout(timer))
  t.mock.method(enc, 'encode', async (...args) => {
    peak = Math.max(peak, ++running)
    try {
      await gate
      return await encode(...args)
    } finally {
      running--
    }
  })
  const result = Promise.allSettled(files.map((file) => optimize(enc, file, { maxVariants: 1 })))
  for (let i = 0; i < 200 && !enc.stats.cardWaits; i++) await new Promise((done) => setTimeout(done, 10))
  release()
  const rows = await result
  assert.ok(enc.stats.cardWaits > 0)
  assert.equal(rows.filter((r) => r.status === 'rejected').length, 1)
  assert.equal(peak, 2)
  assert.equal(enc.stats.peakPlans, 3)
  assert.equal(enc.active + enc.large + enc.waiting.length + enc.queue.length, 0)
  for (const n of ['queueMs', 'prepareMs', 'encodeMs', 'validateMs', 'writeMs'])
    assert.ok(enc.pipeline[n] > 0, n)
  const warm = new Encoder(join(f.root, 'mix'), true, true)
  assert.deepEqual(await optimize(warm, files[0], { maxVariants: 1 }), rows[0].value)
  assert.equal(warm.pipeline.encodeMs, 0)
  assert.equal(warm.pipeline.validateMs, 0)
})

test('two large public covers start together in a mixed batch without changing candidate bytes', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'order')
  const enc = new Encoder(dir, true, true)
  const small = await screenshot(1600, 800, 0.18, 6)
  const big = await screenshot(1920, 960, 0.1)
  const names = ['a', 'b', 'c']
  for (const n of names) await f.put('public/' + n + '.png', n === 'a' ? small : big)
  const order = []
  const process = enc.process.bind(enc)
  t.mock.method(enc, 'process', async (path, ...args) => {
    order.push(path.split(/[\\/]/).pop())
    return process(path, ...args)
  })
  // Hold all three slots to exercise the queue independently of fs order.
  enc.active = 3
  const pending = []
  for (const [i, n] of names.entries()) {
    pending.push(optimize(enc, join(f.root, 'public/' + n + '.png')))
    for (let j = 0; j < 200 && enc.queue.length <= i; j++) await new Promise((done) => setTimeout(done, 5))
    assert.equal(enc.queue.length, i + 1)
  }
  enc.active = 0
  enc.flushCovers()
  const rows = await Promise.all(pending)
  assert.equal(enc.stats.coverPromotions, 2)
  assert.deepEqual(order, ['b.png', 'c.png', 'a.png'])
  assert.ok(enc.pipeline.sharedDecodeMs > 0)
  const other = new Encoder(join(f.root, 'serial'), false)
  const r = await optimize(other, join(f.root, 'public/b.png'))
  const copies = async (result) => Promise.all(result.variants.map((v) => readFile(v.path)))
  assert.ok(r.variants.length)
  assert.deepEqual(await copies(rows[1]), await copies(r))
  assert.deepEqual(rows[1], rows[2])
  const manual = new Encoder(join(f.root, 'manual'), true)
  await optimize(manual, join(f.root, 'public/a.png'), { widths: [320], sizes: '320px' })
  assert.equal(manual.stats.cardProbes, 0)
})

test('a cold worker shares checksummed candidates, cache metadata and failures with its owner', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'codec')
  const enc = new Encoder(dir, true, true)
  t.after(() => enc.closeLane())
  await enc.coordinate()
  await f.put('public/a.png', await screenshot(1536, 768, 0.2))
  await f.put('public/bad.png', Buffer.alloc(81920))
  const file = join(f.root, 'public/a.png')
  const [a, b] = await Promise.all([optimize(enc, file), optimize(enc, file)])
  assert.deepEqual(a, b)
  assert.ok(a.variants.length)
  assert.equal(enc.stats.imageWorker, availableParallelism() >= 4)
  assert.equal(enc.stats.workerFallbacks, 0)
  assert.equal(enc.stats.reusedPlans, 1)
  assert.ok(enc.pipeline.encodeMs > 0)
  await assert.rejects(optimize(enc, join(f.root, 'public/bad.png')))
  await enc.closeLane()
  await enc.trimCache()
  const next = new Encoder(dir, true, true)
  await next.coordinate()
  assert.deepEqual(await optimize(next, file), a)
  assert.equal(next.stats.imageWorker, false)
  assert.equal(next.stats.encoded, 0)
  assert.ok(next.analysis.hits > 0)
  const off = new Encoder(join(f.root, 'off'), false)
  await off.coordinate()
  assert.equal(off.lane, undefined)
})

test('a stopped worker hands unresolved image plans back to the local queue', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const enc = new Encoder(join(f.root, 'fallback'), true)
  await enc.coordinate()
  const pending = optimize(enc, join(f.root, 'public/hero.png'))
  await enc.closeLane()
  const result = await pending
  assert.equal(result.width, 960)
  assert.equal(enc.stats.workerFallbacks, availableParallelism() >= 4 ? 1 : 0)
  assert.equal(enc.active, 0)
})

test('Vue theme sharing keeps literal rules, Sass dependencies and selector extensions', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  if (process.env.ASSETTALLY_TEST_SASS) {
    await mkdir(join(f.root, 'node_modules'), { recursive: true })
    await symlink(process.env.ASSETTALLY_TEST_SASS, join(f.root, 'node_modules/sass'), 'dir')
  }
  try {
    createRequire(join(f.root, 'package.json')).resolve('sass')
  } catch {
    return t.skip('Sass unavailable')
  }
  await componentFixture(f, 'vue')
  const files = ['App.vue', 'Card.vue', 'Picture.vue']
  const sources = await Promise.all(files.map((n) => f.read(n)))
  const write = async (rules) =>
    Promise.all(
      files.map((n, i) =>
        f.put(n, sources[i] + '<style lang="scss">@import "/theme.scss";' + rules[i] + '</style>'),
      ),
    )
  const run = () => f.run({}, { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } } })
  const css = async () =>
    (
      await Promise.all((await f.files()).filter((n) => n.endsWith('.css')).map((n) => f.read('dist/' + n)))
    ).join('')
  await f.put('theme.scss', '$x:123px;')
  await write(['.wrap{.a{width:100%}}', '.b{width:72px}', '.c{height:91px}'])
  assert.equal((await run()).sharedThemes, 2)
  assert.match(await css(), /72px/)
  assert.match(await css(), /91px/)
  await write(['.wrap{.a{width:100%}}', '.b{width:$x}', '.c{height:$x}'])
  assert.equal((await run()).sharedThemes, 0)
  assert.match(await css(), /123px/)
  await f.put('theme.scss', '.alias{@extend .target !optional}')
  await write(files.map((_, i) => '.target{height:' + (i + 12) + 'px}'))
  assert.equal((await run()).sharedThemes, 0)
  assert.match(await css(), /\.alias/)
})

test('a Vue Sass gallery coordinates only a cold build and reproduces warm files', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  if (process.env.ASSETTALLY_TEST_SASS) {
    await mkdir(join(f.root, 'node_modules'), { recursive: true })
    await symlink(process.env.ASSETTALLY_TEST_SASS, join(f.root, 'node_modules/sass'), 'dir')
  }
  try {
    createRequire(join(f.root, 'package.json')).resolve('sass')
  } catch {
    return t.skip('Sass unavailable')
  }
  await componentFixture(f, 'vue')

  const modules = Array.from({ length: 8 }, (_, i) => 'Row' + i)
  const source = await screenshot(960, 480, 0.2)
  for (const name of modules) {
    await f.put('public/' + name + '.png', source)
    await f.put(
      name + '.vue',
      `<script setup>import Card from './Card.vue'</script>
   <template><Card card-image="/${name}.png"/></template><style lang="scss">.a{width:100%}</style>`,
    )
  }
  await f.put(
    'App.vue',
    '<script setup>\n' +
      modules.map((name) => 'import ' + name + " from './" + name + ".vue'").join('\n') +
      '\n</script><template><main>' +
      modules.map((name) => '<' + name + '/>').join('') +
      '</main></template>',
  )
  await f.put(
    'Picture.vue',
    (await f.read('Picture.vue')) + '<style lang="scss">img{width:180px;height:auto}</style>',
  )
  let release
  const started = new Promise((r) => (release = r))
  const timer = setTimeout(release, 6000)
  t.after(() => clearTimeout(timer))
  const run = () =>
    f.run(
      { images: { minBytes: 0 } },
      {
        plugins: [
          ...f.plugins(),
          assetTally({ report: 'detailed', images: { minBytes: 0 } }),
          {
            name: 'started',
            transform(_, id) {
              if (id.endsWith('/main.ts')) release()
            },
          },
        ],
        css: {
          preprocessorOptions: {
            scss: {
              async additionalData(src, id) {
                if (id.endsWith('Picture.vue.scss')) await started
                return src
              },
            },
          },
        },
      },
    )
  const cold = await run()
  assert.equal(cold.imageWorker, availableParallelism() >= 4)
  assert.equal(cold.workerFallbacks, 0)
  assert.equal(cold.componentImages.responsive, 8)
  assert.ok(cold.imagePipeline.encodeMs > 0)
  const warm = await run()
  assert.equal(warm.imageWorker, false)
  assert.equal(warm.encoded, 0)
  assert.equal(warm.imagePipeline.encodeMs, 0)
  assert.equal(warm.buildId, cold.buildId)
})
