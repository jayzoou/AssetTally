import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { fullMemoryBudget, fixture, componentFixture } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { configure } from '../dist/config.js'
import { Encoder } from '../dist/images.js'
import { moduleSheets } from '../dist/layout.js'
import { htmlSites } from '../dist/markup.js'
import { viteShell } from '../dist/shell.js'

const policy = configure({}).decide({
  kind: 'img',
  asset: 'public/hero.png',
  importer: 'Photo.tsx',
  public: true,
}).p
const run = (e, path) => e.optimize(path, policy, cover, false, undefined, true)

test('native pixel admission is FIFO, releases rejected jobs and permits a large job alone', async (t) => {
  const enc = new Encoder('', false)
  let release
  const hold = new Promise((done) => {
    release = done
  })
  const timer = setTimeout(release, 3000)
  t.after(() => clearTimeout(timer))
  const events = []
  const first = enc.withSurfaces(11_000_000, async () => {
    events.push('first')
    await hold
  })
  const second = enc.withSurfaces(24_000_000, async () => {
    events.push('second')
    throw Error('codec failed')
  })
  const last = enc.withSurfaces(1_000_000, async () => {
    events.push('last')
  })
  const all = Promise.allSettled([first, second, last])
  assert.deepEqual(events, ['first'])
  release()
  assert.equal((await all)[1].reason.message, 'codec failed')
  assert.deepEqual(events, ['first', 'second', 'last'])
  assert.equal(enc.stats.surfaceWaits, 2)
  assert.equal(enc.stats.peakSurfacePixels, 24_000_000)
  assert.equal(enc.surfacePixels, 0)
  assert.equal(enc.surfaceQueue.length, 0)
})

for (const channels of [3, 4])
  test(
    channels + '-channel overlapping covers honor the shared byte cap and match serial and cached files',
    async (t) => {
      fullMemoryBudget(t)
      const f = await fixture()
      t.after(f.clean)
      const files = ['public/a.png', 'public/b.png']
      const width = 2800,
        height = 1440
      // Two RGB sources fit 24 MiB. Adding an alpha channel to both makes
      // the same dimensions exceed the pool, even when all pixels are opaque.
      for (const [i, p] of files.entries()) {
        const rgb = await screenshot(width, height, 0.12 + i * 0.03)
        await f.put(
          p,
          channels === 3 ? rgb : await sharp(rgb).ensureAlpha().png({ compressionLevel: 0 }).toBuffer(),
        )
      }
      const dir = join(f.root, 'pool')
      const enc = new Encoder(dir, true)
      // Wait after opening each first surface, independent of filesystem speed.
      const original = enc.encode.bind(enc)
      let release
      const gate = new Promise((done) => {
        release = done
      })
      const timer = setTimeout(release, 6000)
      t.after(() => clearTimeout(timer))
      let count = 0
      t.mock.method(enc, 'encode', async (...args) => {
        const open = args.at(-1)
        if (open)
          args[args.length - 1] = async () => {
            const ref = await open()
            if (++count === 2) release()
            await gate
            return ref
          }
        return original(...args)
      })
      const paths = files.map((p) => join(f.root, p))
      const rows = await Promise.all(paths.map((p) => run(enc, p)))
      const admitted = channels === 3 ? 2 : 1
      assert.equal(enc.stats.sharedDecodes, admitted)
      assert.equal(enc.stats.streamedDecodes, 2 - admitted)
      assert.equal(enc.stats.peakSharedBytes, admitted * width * height * channels)
      assert.ok(enc.stats.peakSharedBytes <= 24 * 1024 * 1024)
      assert.equal(enc.sharedBytes, 0)
      assert.equal(enc.surfacePixels, 0)
      await enc.trimCache()
      const serial = new Encoder(join(f.root, 'serial'), false)
      const warm = new Encoder(dir, true)
      const filesOf = async (row) => Promise.all(row.variants.map((v) => readFile(v.path)))
      for (const [i, path] of paths.entries()) {
        assert.ok(rows[i].variants.length >= 2)
        assert.deepEqual(await filesOf(await run(serial, path)), await filesOf(rows[i]))
        assert.deepEqual(await run(warm, path), rows[i])
      }
      assert.equal(warm.stats.peakSharedBytes + warm.stats.peakSurfacePixels + warm.stats.encoded, 0)
    },
  )

for (const alpha of [255, 128])
  test('shared RGBA checks the last pixel before compacting alpha ' + alpha, async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const width = 1800,
      height = 900
    const pixels = await sharp(await screenshot(width, height, 0.18))
      .ensureAlpha()
      .raw()
      .toBuffer()
    pixels[pixels.length - 1] = alpha
    const source = await sharp(pixels, { raw: { width, height, channels: 4 } })
      .png({ compressionLevel: 0 })
      .toBuffer()
    const path = join(f.root, 'public/hero.png')
    await f.put('public/hero.png', source)
    const enc = new Encoder(join(f.root, 'rgba'), true)
    const row = await run(enc, path)
    assert.equal(enc.stats.sharedDecodes, 1)
    assert.equal(enc.stats.opaqueDecodes, Number(alpha === 255))
    assert.ok(row.variants.length)
    for (const v of row.variants) {
      const expected = await sharp(source).resize(v.width).ensureAlpha().raw().toBuffer()
      const got = await sharp(v.path).ensureAlpha().raw().toBuffer()
      assert.ok(expected.equals(got))
    }
    assert.ok(source.equals(await readFile(path)))
  })

test('Vue decorative Sass is cacheable, visible content and stale partials are not', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await componentFixture(f, 'vue')
  const source = await f.read('Picture.vue')
  await f.put('_theme.scss', '@import "./slot";')
  await f.put('_slot.scss', '$slot:180px;')
  const build = () =>
    f.run(
      { images: { minBytes: 0 } },
      {
        cacheDir: join(f.root, 'cache'),
        css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } },
      },
    )
  const put = (value) =>
    f.put(
      'Picture.vue',
      source +
        '<style lang="scss">@import "./theme";img{width:$slot;height:auto} .line:before{content:"' +
        value +
        '"}</style>',
    )
  for (const value of ['', ' ', 'visible copy']) {
    await put(value)
    const cold = await build()
    const warm = await build()
    assert.equal(warm.buildId, cold.buildId)
    assert.equal(warm.scssCacheHits > 0, !value.trim())
  }
  assert.ok(!(await f.read('cache/assettally/analysis-v1.json')).includes('visible copy'))
  await put('')
  const prev = await build()
  await f.put('_slot.scss', '$slot:280px;')
  const changed = await build()
  assert.equal(changed.scssCacheHits, 0)
  assert.notEqual(changed.buildId, prev.buildId)
})

test('literal external stylesheet hints match full HTML order and preserve the Vite entry', () => {
  const link =
    '<link href="https://fonts.example.org/css?family=Inter:400,700" rel="stylesheet" type="text/css">'
  const shell =
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
    link +
    '<title>Page</title></head><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>'
  const built = shell
    .replace(/<script.*?<\/script>/, '')
    .replace(
      '</head>',
      '<script type="module" crossorigin src="/app.js"></script><link rel="stylesheet" crossorigin href="/app.css"></head>',
    )
  for (const code of [shell, built]) {
    assert.ok(viteShell(code))
    assert.deepEqual(htmlSites(code), htmlSites(code + '<!-- fallback -->'))
    for (const attr of ['media="print"', 'disabled', 'onload="go()"', 'no-assettally'])
      assert.equal(viteShell(code.replace(' type="text/css"', ' ' + attr)), undefined)
  }
})

test('entry stylesheet discovery preserves aliases and falls back on comments, templates and late imports', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const imports = `import {createApp} from 'vue';
import App from './App.vue';
import '@/bg.css';
createApp(App).mount('#root')`
  const sheets = async (s) => {
    const lookups = []
    await moduleSheets(f.root, join(f.root, 'entry.js'), s, { cache: new Map() }, async (url) => {
      lookups.push(url)
      return join(f.root, 'bg.css')
    })
    return lookups
  }
  assert.deepEqual(await sheets(imports), ['@/bg.css'])
  assert.deepEqual(await sheets("/* import './skip.css'; */\n" + imports), ['@/bg.css'])
  assert.deepEqual(await sheets("const fake=`import './skip.css';`;"), [])
  assert.deepEqual(await sheets(imports + ";\nimport './second.css';"), ['@/bg.css', './second.css'])
})

test('Sass root reads preserve DFS order, de-duplicate cycles and refresh sibling changes', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'root.scss',
    ["@use './one';", "@use './missing';", "@use './two';", "@use './one';"].join('\n'),
  )
  await f.put('one.scss', "@use './nested';\nhtml{font-size:12px;}")
  await f.put('nested.scss', "@use './root';\nhtml{font-size:13px;}")
  await f.put('two.scss', 'html{font-size:14px;}')
  const scan = async () => {
    const out = await moduleSheets(
      f.root,
      join(f.root, 'entry.js'),
      "import './root.scss';",
      { cache: new Map() },
      async () => undefined,
      true,
    )
    return out.flatMap((s) => s.geometry.map((v) => v.props['font-size']))
  }
  assert.deepEqual(await scan(), ['12px', '13px', '14px'])
  await f.put('two.scss', 'html{font-size:15px;}')
  assert.deepEqual(await scan(), ['12px', '13px', '15px'])
})

test('a rejected native open releases both reservations for the next plan', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('public/hero.png', await screenshot(1800, 900, 0.18))
  const e = new Encoder(join(f.root, 'failure'), true)
  const original = e.encode.bind(e)
  let planned = false
  t.mock.method(e, 'encode', async (...args) => {
    const open = args.at(-1)
    if (open && !planned) {
      planned = true
      args[args.length - 1] = async () => {
        await open()
        throw Error('interrupted surface')
      }
    }
    return original(...args)
  })
  await assert.rejects(run(e, join(f.root, 'public/hero.png')), /interrupted surface/)
  assert.equal(e.surfacePixels + e.sharedBytes, 0)
  assert.ok((await run(e, join(f.root, 'public/hero.png'))).variants.length)
  assert.equal(e.surfacePixels + e.sharedBytes, 0)
})
