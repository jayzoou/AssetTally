import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, mkdir, symlink, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { crc32 } from 'node:zlib'
import vue from '@vitejs/plugin-vue'
import sharp from 'sharp'
import assetTally from '../dist/index.js'
import { Encoder } from '../dist/images.js'
import { repack } from '../dist/public-png.js'
import { fixture, componentFixture, markup } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'

async function small() {
  return sharp(await screenshot(240, 240, 0.2))
    .ensureAlpha(0.6)
    .withIccProfile('srgb')
    .png({ compressionLevel: 0 })
    .toBuffer()
}
function withChunk(input, tag) {
  const chunk = Buffer.alloc(16)
  chunk.writeUInt32BE(4)
  chunk.write(tag, 4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 12)), 12)
  return Buffer.concat([input.subarray(0, 33), chunk, input.subarray(33)])
}
test('PNG recompression keeps profiles and pixels, rejecting signed, animated, private or damaged PNGs', async () => {
  const input = await small()
  const out = await repack(input)
  assert.ok(out && out.length < input.length)
  assert.deepEqual((await sharp(input).metadata()).icc, (await sharp(out).metadata()).icc)
  for (const ignoreIcc of [true, false]) {
    const raw = (data) => sharp(data, { ignoreIcc }).raw().toBuffer()
    assert.deepEqual(await raw(out), await raw(input))
  }
  for (const tag of ['caBX', 'acTL', 'dSIG', 'vpAg'])
    assert.equal(await repack(withChunk(input, tag)), undefined)
  assert.equal(await repack(input.subarray(0, -12)), undefined)
  const damaged = Buffer.from(input)
  damaged[damaged.length - 30] ^= 1
  assert.equal(await repack(damaged), undefined)
})
for (const kind of ['react', 'vue', 'html'])
  test(
    kind + ' keeps the public URL, format, source, and opt-outs while shrinking the deployed copy',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      const original = await small()
      await f.put('public/hero.png', original)
      await f.put('bg.css', '')
      const tag = '<img src="/hero.png" alt="hero" />'
      const page = async (content) => {
        if (kind === 'html') await f.put('index.html', markup + content + '</body></html>')
        if (kind === 'vue') await f.put('App.vue', '<template><div>' + content + '</div></template>')
        if (kind === 'react')
          await f.put(
            'main.tsx',
            `import {createRoot} from 'react-dom/client'
 createRoot(document.getElementById('app')!).render(<div>${content}</div>)`,
          )
      }
      await page(tag + tag)
      const run = (images = {}, opts = {}) =>
        f.run({ images }, { base: '/docs/', build: { manifest: true }, ...opts })
      const output = () => readFile(join(f.root, 'dist/hero.png'))
      const first = await run()
      assert.equal(first.publicCopies.length, 1)
      assert.deepEqual(first.retainedPublic, ['hero.png'])
      const copy = await output()
      assert.ok(copy.length < original.length)
      assert.equal(first.publicBytesSaved, original.length - copy.length)
      assert.deepEqual(copy, await repack(original))
      const warm = await run()
      assert.equal(warm.buildId, first.buildId)
      assert.equal(warm.publicCacheHits, 1)
      assert.equal((await f.run({ images: {}, cache: false }, { base: '/docs/' })).buildId, first.buildId)
      for (const images of [
        { recompressPublic: false },
        { prune: false },
        { maxPublicBytes: 0 },
        { compress: false },
      ]) {
        assert.equal((await run(images)).publicBytesSaved, 0)
        assert.deepEqual(await output(), original)
      }
      await page(tag + '<img src="/hero.png" srcset="/hero.png 1x" />')
      assert.equal((await run()).publicBytesSaved, 0)
      assert.deepEqual(await output(), original)
      await page(tag + '<img src="/hero.png" no-assettally="" />')
      assert.equal((await run()).publicBytesSaved, 0)
      assert.deepEqual(await output(), original)
      assert.deepEqual(await readFile(join(f.root, 'public/hero.png')), original)
    },
  )
test('invalid public options, disabled public copying, file name collisions and audit preserve owner control', async (t) => {
  assert.throws(() => assetTally({ images: { recompressPublic: 1 } }), /recompressPublic/)
  const f = await fixture()
  t.after(f.clean)
  const input = await small()
  await f.put('public/hero.png', input)
  await f.put('index.html', markup + '<img src="/hero.png"></body></html>')
  const none = await f.run({ images: {} }, { build: { copyPublicDir: false } })
  assert.equal(none.publicBytesSaved, 0)
  await assert.rejects(readFile(join(f.root, 'dist/hero.png')), { code: 'ENOENT' })
  assert.equal((await f.run({ mode: 'audit' })).publicBytesSaved, 0)
  const owned = await f.run(
    {},
    {
      plugins: [
        assetTally({ report: 'detailed' }),
        {
          name: 'owner',
          generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'hero.png', source: 'owner' })
          },
        },
      ],
    },
  )
  assert.equal(owned.publicBytesSaved, 0)
  assert.equal(await f.read('dist/hero.png'), 'owner')
})
async function vueWithSass(t) {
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
  return f
}
test('Vue can start an unrelated module while a shared layout probe is waiting', async (t) => {
  const f = await vueWithSass(t)
  if (!f) return
  // Solid placeholder images compress below the 1 KiB variant saving floor.
  const source = await screenshot(960, 480, 0.35)
  await f.put('source.png', source)
  await f.put('public/hero.png', source)
  await f.put(
    'Picture.vue',
    (await f.read('Picture.vue')) + '<style lang="scss">img{width:180px;height:auto}</style>',
  )
  let release,
    started = false,
    expired = false
  const gate = new Promise((r) => {
    release = r
  })
  const timer = setTimeout(() => {
    expired = true
    release()
  }, 8000)
  t.after(() => clearTimeout(timer))
  const result = await f.run(
    {},
    {
      plugins: [
        assetTally({ images: { minBytes: 0 }, report: 'detailed' }),
        vue(),
        {
          name: 'independent',
          transform(_, id) {
            if (id.endsWith('/main.ts')) release()
          },
        },
      ],
      css: {
        preprocessorOptions: {
          scss: {
            async additionalData(src, id) {
              if (id.endsWith('Picture.vue.scss')) {
                started = true
                await gate
              }
              return src
            },
          },
        },
      },
    },
  )
  assert.ok(started && !expired)
  assert.equal(result.concurrentPlans, 2)
  assert.equal(result.componentImages.responsive, 2)
  assert.equal(result.counts.failed ?? 0, 0)
})

test('Vue reuses a root theme only while its imports emit no CSS rules', async (t) => {
  const f = await vueWithSass(t)
  if (!f) return

  await f.put('_theme.scss', '@import "./vars";')
  await f.put('_vars.scss', '/** Palette **/ $ink: blue;')
  for (const file of ['App.vue', 'Card.vue', 'Picture.vue']) {
    await f.put(file, (await f.read(file)) + '<style scoped lang="scss">@import "/_theme.scss";</style>')
  }
  const run = (settings = {}, scss = {}) =>
    f.run(settings, { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'], ...scss } } } })
  const cold = await run()
  assert.equal(cold.sharedThemes, 2)
  assert.equal(cold.verifiedThemes, 0)
  const warm = await run()
  assert.equal(warm.verifiedThemes, 1)
  assert.equal(warm.sharedThemes, 2)
  assert.equal(warm.buildId, cold.buildId)
  // The same absolute import must resolve under the new build's root.
  const second = await vueWithSass(t)
  if (!second) return
  await second.put('_theme.scss', '$ink: red;')
  for (const file of ['App.vue', 'Card.vue', 'Picture.vue']) await second.put(file, await f.read(file))
  const other = await second.run(
    {},
    { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } } },
  )
  assert.equal(other.sharedThemes, 2)
  // A cached Sass worker from the first root must not hide CSS emitted
  // by the same import in a different Vite project.
  await second.put('_theme.scss', '.second-root {color:blue}')
  const distinct = await second.run(
    {},
    { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } } },
  )
  assert.equal(distinct.sharedThemes, 0)
  const sheets = (await second.files()).filter((file) => file.endsWith('.css'))
  assert.match(
    (await Promise.all(sheets.map((file) => second.read('dist/' + file)))).join(''),
    /\.second-root/,
  )
  assert.equal((await run({ cache: false })).sharedThemes, 0)
  assert.equal((await run({}, { additionalData: (s) => s })).sharedThemes, 0)
  assert.equal((await run({ mode: 'audit' })).sharedThemes, 0)
  assert.equal((await run({}, { quietDeps: true })).sharedThemes, 2)
  await f.put('_vars.scss', '.new-rule {color:red}')
  const changed = await run()
  assert.equal(changed.sharedThemes, 0)
  assert.equal(changed.verifiedThemes, 0)
  const css = (
    await Promise.all((await f.files()).filter((k) => k.endsWith('.css')).map((k) => f.read('dist/' + k)))
  ).join('')
  assert.match(css, /\.new-rule/)
  await f.put('_vars.scss', '$ink: red;')
  await f.put('postcss.config.cjs', 'module.exports={plugins:[]}')
  assert.equal((await run()).sharedThemes, 0)
})

test('a damaged cached public PNG is regenerated from the source bytes', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'png-cache')
  const original = await small()
  const first = new Encoder(dir, true)
  const copy = await first.publicPng(original, repack)
  assert.ok(copy)
  await first.analysis.save()
  const entry = (await readdir(dir)).find((name) => name.endsWith('.png'))
  const damaged = Buffer.from(copy)
  damaged[50] ^= 1
  await f.put('png-cache/' + entry, damaged)
  const second = new Encoder(dir, true)
  assert.deepEqual(await second.publicPng(original, repack), copy)
  assert.equal(second.stats.publicCacheHits, 0)
  assert.deepEqual(await readFile(join(dir, entry)), copy)
})
