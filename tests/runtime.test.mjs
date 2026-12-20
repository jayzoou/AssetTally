import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { configure } from '../dist/config.js'
import { Encoder } from '../dist/images.js'
import { domSites } from '../dist/runtime.js'
import { fixture, photo, markup } from './fixtures.mjs'
import { runtimeFixture } from './runtime.fixture.mjs'

const scripts = async (f) =>
  (
    await Promise.all((await f.files()).filter((x) => x.endsWith('.js')).map((x) => f.read('dist/' + x)))
  ).join('\n')

for (const kind of ['html', 'react', 'vue'])
  test(kind + ' only reachable local JSON feeds exact runtime image bindings', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const entry = await runtimeFixture(f, kind)
    const source = await f.read(entry)
    await f.put('public/unreferenced.json', '{"image":"skipped.png"}')
    await photo(join(f.root, 'public/skipped.png'))
    const r = await f.run({ images: {} }, { base: '/demo/' })
    assert.deepEqual(r.runtimeImages, {
      files: 2,
      candidates: 1,
      bindings: kind === 'react' ? 2 : 1,
      optimized: 1,
    })
    assert.equal(r.imageAssets.identified, 1)
    assert.equal(r.dataImages.traced, 0)
    assert.equal(r.componentImages.traced, 0)
    assert.equal(r.optimizedFiles.length, 1)
    assert.equal(r.priorityImages, 0)
    assert.equal(r.references[0].runtimeKey, '/demo/hero.png')
    assert.equal(r.references[0].runtimeFile, 'public/data/list.json')
    assert.equal(r.references[0].asset, 'public/hero.png')
    assert.equal(r.references[0].sizes, undefined)
    assert.equal(await f.read(entry), source)
    for (const file of ['hero.png', 'data/list.json', 'data/root.json'])
      assert.deepEqual(
        await readFile(join(f.root, 'dist', file)),
        await readFile(join(f.root, 'public', file)),
      )
    assert.doesNotMatch(await scripts(f), /virtual:assettally|no-inline|\.vite\/assettally/)
    assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /node_modules|\.assettally\/cache/)
    const warm = await f.run({ images: {} }, { base: '/demo/' })
    assert.equal(warm.buildId, r.buildId)
    assert.equal(warm.encoded, 0)
    await f.put('public/data/list.json', '{"img":"skipped.png"}')
    const updated = await f.run({ images: {} })
    assert.equal(updated.references[0].asset, 'public/skipped.png')
    assert.notEqual(updated.buildId, r.buildId)
  })

test('runtime discovery protects excluded files, markers, authored hints and audit mode', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  const file = await runtimeFixture(f, 'react')
  const code = await f.read(file)
  for (const options of [
    { images: { runtimeSources: false } },
    { images: { public: false } },
    { images: { dataSources: false } },
    { images: false },
    { mode: 'audit' },
    { exclude: 'public/hero.png' },
    { rules: [{ name: 'protected', match: { importer: file }, ignore: true }] },
    { rules: [{ name: 'catalog', match: { importer: 'public/data/**' }, ignore: true }] },
  ]) {
    const r = await f.run({ images: {}, ...options })
    assert.equal(r.encoded, 0)
    assert.equal(r.optimizedFiles.length, 0)
    assert.equal(r.runtimeImages?.bindings ?? 0, 0)
  }
  for (const prop of [
    'no-assettally',
    'no-assettaiiy',
    'sizes="100vw"',
    'srcSet="x 1x"',
    'crossOrigin="anonymous"',
    '{...window.optionalProps}',
  ]) {
    await f.put(file, code.replaceAll('<img ', '<img ' + prop + ' '))
    const r = await f.run({ images: {} })
    assert.equal(r.encoded, 0)
    assert.doesNotMatch(await scripts(f), /no-assettally|no-assettaiiy/)
  }
  await f.put(file, code.replace('<img hidden', '<img no-assettally hidden'))
  const partial = await f.run({ images: {}, cache: false })
  assert.equal(partial.runtimeImages.bindings, 1)
  assert.equal(partial.counts.ignored, 1)
  assert.equal(partial.optimizedFiles.length, 1)
  await f.put(file, code)
  await f.put(
    'index.html',
    (await f.read('index.html')).replace(
      '</head>',
      '<link rel="preload" as="image" href="/hero.png"></head>',
    ),
  )
  assert.equal((await f.run({ images: {} })).encoded, 0)
})

test('remote, ambiguous, non-image and escaping data do not add output', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const file = await runtimeFixture(f, 'vue')
  const code = await f.read(file)
  await f.put(
    'public/data/list.json',
    JSON.stringify({
      image: [
        '/hero.png?raw',
        '/hero.png#v',
        '//invalid.host/hero.png',
        'https://example.org/hero.png',
        '../source.png',
        '%2e%2e/source.png',
        './missing.png',
        'hero.svg',
      ],
      link: 'hero.png',
      other: 'hero.png',
      jsonPath: '../test.json',
    }),
  )
  const run = async () => f.run({ images: {} })
  assert.equal((await run()).encoded, 0)
  await f.put('public/data/list.json', '{bad json')
  assert.equal((await run()).encoded, 0)
  await f.put('public/data/list.json', '{"image":"hero.png"}')
  await f.put(
    file,
    code.replace(
      "fetch(import.meta.env.BASE_URL+'data/root.json')",
      'fetch("https://example.org/data/root.json")',
    ),
  )
  assert.equal((await run()).encoded, 0)
  await f.put(file, code.replace('v-for=', 'no-assettally v-for='))
  assert.equal((await run()).encoded, 0)
  await f.put(file, code.replace('<img ', '<picture><img ').replace('</template>', '</picture></template>'))
  assert.equal((await run()).encoded, 0)
  await f.put(file, code)
  for (const config of [
    { base: './' },
    { base: 'https://cdn.example.org/path/' },
    { build: { copyPublicDir: false } },
  ])
    assert.equal((await f.run({ images: {} }, config)).encoded, 0)
})

test('public symlinks, oversized inputs and non-loaders are skipped', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await runtimeFixture(f, 'html')
  if (process.platform !== 'win32') {
    await symlink(join(f.root, 'source.png'), join(f.root, 'public/link.png'))
    await f.put('public/data/list.json', '{"image":"link.png"}')
    assert.equal((await f.run({ images: {} })).encoded, 0)
  }
  await f.put('public/data/list.json', '{"image":"hero.png"}' + ' '.repeat(262144))
  assert.equal((await f.run({ images: {} })).encoded, 0)
  await f.put('public/data/list.json', '{"image":"hero.png"}')
  await f.put(
    'main.js',
    `const data='/data/list.json';const im=new Image();im.src=window.src;document.body.append(im)`,
  )
  assert.equal((await f.run({ images: {} })).encoded, 0)
  await f.put('index.html', markup + '<h1>Static</h1></body></html>')
  const r = await f.run({ images: {} })
  assert.equal(r.runtimeImages, undefined)
  assert.doesNotMatch(await f.read('dist/index.html'), /<script/)
})

test('DOM detection requires a native local construction and an isolated write', () => {
  const count = (code) => domSites(code, 'app.js').length
  const src = 'const img=new Image();img.src=row.src;'
  assert.equal(count(src), 1)
  for (const code of [
    'const img={};img.src=row.src;',
    'img.src=row.src;',
    'const img=new Image();let result=(img.src=row.src)',
    'function load(Image){' + src + '}',
    src + 'img.srcset="x 2x";',
    src + 'img.setAttribute("no-assettally","");',
    'const img=new Image();function x(img){img.src=row.src}',
    'const img=document.createElement("script");img.src=row.src',
  ])
    assert.equal(count(code), 0, code)
})

test('runtime photo tuning never overrides explicit quality or a lossless rule', () => {
  const use = {
    kind: 'img',
    importer: 'Avatar.tsx',
    asset: 'public/face.jpg',
    public: true,
    runtime: true,
    via: ['public/data/people.json'],
  }
  const decide = (options) => configure(options).decide(use)
  const auto = decide({})
  assert.equal(auto.autoPhoto, true)
  assert.equal(auto.p.responsive, false)
  assert.equal(decide({ images: { quality: 88 } }).autoPhoto, false)
  const apply = (rule) =>
    decide({ rules: [{ name: 'profiles', match: { importer: 'public/data/**' }, ...rule }] })
  assert.equal(apply({ quality: 79 }).p.quality, 79)
  assert.equal(apply({ quality: 79 }).autoPhoto, false)
  assert.equal(apply({ strategy: 'lossless' }).autoPhoto, false)
  assert.deepEqual(apply({ ignore: ['webp'] }).enabled, ['compress'])
  assert.throws(() => configure({ images: { runtimeSources: 'true' } }), /runtimeSources/)
})

test('in-flight plan sharing is policy- and file-sensitive', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = join(f.root, 'source.png')
  const encoder = new Encoder(join(f.root, 'cache'), true)
  const policy = configure({ images: { minBytes: 0 } }).decide({
    kind: 'img',
    importer: 'index.html',
    asset: 'source.png',
    public: false,
  }).p
  const [a, b] = await Promise.all([encoder.optimize(file, policy), encoder.optimize(file, policy)])
  assert.equal(a.status, 'optimized')
  assert.deepEqual(a, b)
  assert.equal(encoder.stats.reusedPlans, 1)
  const other = await encoder.optimize(file, { ...policy, webp: false })
  assert.equal(other.full.format, 'png')
  await photo(file, '#c5ad43')
  const changed = await encoder.optimize(file, policy)
  assert.notEqual(a.full.path, changed.full.path)
  assert.equal(encoder.stats.reusedPlans, 1)
})
