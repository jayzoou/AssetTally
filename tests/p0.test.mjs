import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { fixture, componentFixture, markup } from './fixtures.mjs'
import assetTally from '../dist/index.js'

for (const kind of ['react', 'vue']) {
  test(kind + ' two-hop forwarding, public URL, rules on child, opt out and stable builds', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await componentFixture(f, kind)
    const single = { images: { componentResponsive: false, sizes: '240px', widths: [240, 480] } }
    const r = await f.run(single)
    const via = r.references.filter((row) => row.via)
    assert.deepEqual(
      via.map((x) => x.asset),
      ['source.png', 'public/hero.png'],
    )
    assert.ok(
      via.every((a) => a.status === 'optimized' && a.via.length === 2 && !a.methods.includes('responsive')),
    )
    assert.equal(r.variants, 0)
    assert.deepEqual(r.retainedPublic, ['hero.png'])
    assert.equal((await f.run(single)).buildId, r.buildId)
    assert.equal((await f.run({ images: {} })).variants, 0)
    const sized = await f.run()
    assert.equal(sized.componentImages.responsive, 2)
    assert.ok(sized.references.filter((x) => x.via).every((row) => row.sizes === '240px'))
    assert.deepEqual((await f.run({ images: { components: false } })).optimizedFiles, [])
    assert.equal((await f.run({ mode: 'audit' })).encoded, 0)
    assert.equal((await f.run({ images: { public: false } })).counts.optimized, 1)
    const guarded = await f.run({
      rules: [{ name: 'skip-child', match: { importer: 'Picture.*' }, ignore: true }],
    })
    assert.equal(guarded.counts.ignored, 2)
    const path = kind === 'react' ? 'Picture.tsx' : 'Picture.vue'
    const before = await f.read(path)
    await f.put(path, before.replace('<img ', '<img no-assettally="webp" '))
    const partial = await f.run()
    assert.ok(partial.references.filter((x) => x.via).every((x) => !x.methods.includes('webp')))
    await f.put(path, before.replace('<img ', '<img no-assettally '))
    const ignored = await f.run()
    assert.equal(ignored.references.filter((x) => x.via && x.status === 'ignored').length, 2)
    assert.equal(ignored.cached, 0)
    assert.equal(ignored.encoded, 0)
  })
  test(
    kind + ' ambiguous or non-image uses, spread and manually managed responsive media stay unchanged',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await componentFixture(f, kind)
      const react = kind === 'react'
      const path = react ? 'Picture.tsx' : 'Picture.vue'
      const before = await f.read(path)
      const variations = react
        ? [
            before.replace('<img', '<img data-href={props.src}'),
            before.replace('<img', '<img {...props}'),
            before.replace('<img', '<img srcSet="./source.png 2x"'),
            before.replace('{props.src}', "{props.src.replace('s','x')}"),
            before.replace('<img', '<picture><img').replace('/>', '/></picture>'),
            before.replace('<img', '<img data-object={JSON.stringify(props)}'),
          ]
        : [
            before.replace('<img', '<img :data-href="props.src"'),
            before.replace('<img', '<img v-bind="$attrs"'),
            before.replace('<img', '<img srcset="./source.png 2x"'),
            before.replace(':src="src"', ':src="src + 1"'),
            before.replace('<img', '<picture><img').replace('/>', '/></picture>'),
            before.replace('</script>', '; const send = () => console.log(props.src)</script>'),
          ]
      for (const code of variations) {
        await f.put(path, code)
        const r = await f.run()
        assert.equal(r.counts.optimized, undefined, code)
        assert.equal(r.prunedBytes, 0)
      }
    },
  )
}

test('React local wrapper, shadowed names, dynamic props and cycles', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('bg.css', '')
  const main = `import {createRoot} from "react-dom/client"
 const Photo=({src})=><img src={src}/>
 createRoot(document.body).render(<Photo src="/hero.png"/>)`
  await f.put('main.tsx', main)
  assert.equal((await f.run()).counts.optimized, 1)
  for (const value of [
    main.replace(
      'createRoot(document.body)',
      'function Test(Photo){return <Photo src="/hero.png"/>} createRoot(document.body)',
    ),
    main.replace('src="/hero.png"', 'src={location.pathname}'),
    main.replace('<img src={src}/>', '<Photo src={src}/>'),
    main.replace('src="/hero.png"', 'src="/hero.png" {...window.props}'),
  ]) {
    await f.put('main.tsx', value)
    assert.equal((await f.run()).counts.optimized, undefined)
  }
})

test('unused barrel originals disappear from bundle and manifest, user files and shared originals stay', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('bg.css', '')
  await f.put('barrel.ts', "import photo from './source.png';export {photo}; export const label='hero'")
  const code = `import {createRoot} from 'react-dom/client'
 import {photo,label} from './barrel'
 createRoot(document.getElementById('app')!).render(<img src={photo} alt={label}/>)`
  await f.put('main.tsx', code)
  const size = (await stat(join(f.root, 'source.png'))).size
  const keep = await f.run({ images: { prune: false } })
  assert.equal(keep.prunedBytes, 0)
  assert.ok(keep.files.some((x) => x.bytes === size && x.path.startsWith('assets/source-')))
  const clean = await f.run({ images: {} })
  assert.equal(clean.prunedBytes, size)
  assert.deepEqual(
    clean.pruned.map((x) => x.asset),
    ['source.png'],
  )
  assert.ok(!clean.files.some((x) => x.bytes === size && x.path.startsWith('assets/source-')))
  assert.equal((await stat(join(f.root, 'source.png'))).size, size)
  assert.equal(await f.read('main.tsx'), code)
  assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /source\.png/)
  for (const item of Object.values(JSON.parse(await f.read('dist/.vite/manifest.json'))))
    assert.ok((await f.files()).includes(item.file))
  const custom = await f.run(
    { images: {} },
    { build: { rollupOptions: { output: { assetFileNames: 'media/fixed-[name][extname]' } } } },
  )
  assert.equal(custom.prunedBytes, 0)
  assert.ok(custom.files.some((x) => x.path === 'media/fixed-source.png'))
  const alias = await f.run({ images: {} }, { build: { manifest: 'files.json' } })
  assert.equal(alias.prunedBytes, size)
  assert.doesNotMatch(await f.read('dist/files.json'), /source\.png/)
  for (const suffix of [';window.url=photo', ';import("./lazy")']) {
    await f.put('lazy.ts', "import photo from './source.png';window.saved=photo")
    await f.put('main.tsx', code + suffix)
    const shared = await f.run()
    assert.equal(shared.prunedBytes, 0)
    assert.ok(shared.files.some((x) => x.bytes === size && x.path.startsWith('assets/source-')))
  }
  await f.put('main.tsx', code)
  await f.put('bg.css', '.wall { background:url("./source.png") }')
  const css = await f.run({ images: { backgrounds: false } })
  assert.equal(css.prunedBytes, 0)
  assert.ok(css.files.some((x) => x.bytes === size && x.path.startsWith('assets/source-')))
})

test('Vue public paths through a wrapper keep the original, preserve embedded RGB profiles and pixels', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await mkdir(join(f.root, 'public/pics'))
  await f.put('bg.css', '')
  const tagged = await sharp(join(f.root, 'source.png'))
    .withIccProfile('srgb')
    .png({ compressionLevel: 0 })
    .toBuffer()
  await f.put('public/pics/art.png', tagged)
  await f.put('Photo.vue', '<script setup>defineProps(["src"])</script><template><img :src="src"></template>')
  await f.put(
    'App.vue',
    '<script setup>import Photo from "./Photo.vue"</script><template><Photo src="pics/art.png"/></template>',
  )
  const r = await f.run()
  assert.equal(r.counts.optimized, 1)
  assert.equal(r.variants, 0)
  assert.equal(r.prunedBytes, 0)
  assert.deepEqual(await readFile(join(f.root, 'dist/pics/art.png')), tagged)
  const img = sharp(join(f.root, 'dist', r.optimizedFiles[0].path))
  assert.deepEqual((await img.metadata()).icc, (await sharp(tagged).metadata()).icc)
  assert.ok(
    (await img.ensureAlpha().raw().toBuffer()).equals(await sharp(tagged).ensureAlpha().raw().toBuffer()),
  )
})

test('HTML centered backgrounds stay eligible, sprite offsets, public assets and preloads stay intact', async (t) => {
  const f = await fixture('html')
  t.after(f.clean)
  await f.put(
    'index.html',
    markup +
      '<link rel="preload" as="image" href="/hero.png"><link rel="stylesheet" href="./bg.css"><img src="/hero.png">',
  )
  await f.put(
    'bg.css',
    '.map {background-image:url("./source.png");background-position:center} .sprite {background-image:url("./source.png");background-position:-96px 0}',
  )
  const r = await f.run()
  assert.equal(r.counts.optimized, 1)
  assert.equal(r.prunedBytes, 0)
  assert.equal(r.counts.unsupported, 1)
  assert.ok(r.files.some((x) => x.path.endsWith('hero.png')))
  assert.ok(r.files.some((x) => x.path.match(/source-.*png$/)))
  assert.doesNotMatch(await f.read('dist/index.html'), /<script/)
  for (const k of ['components', 'prune'])
    assert.throws(() => assetTally({ images: { [k]: 1 } }), /Invalid option/)
})

test('Vue typed destructured prop and a second non-image use', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put('bg.css', '')
  await f.put(
    'App.vue',
    '<script setup>import Profile from "./Profile.vue"</script><template><Profile src="/hero.png"/></template>',
  )
  const original =
    '<script setup lang="ts">const {src}=defineProps<{src:string}>()</script><template><img :src="src"/></template>'
  await f.put('Profile.vue', original)
  assert.equal((await f.run()).counts.optimized, 1)
  await f.put('Profile.vue', original.replace('</script>', ';console.log(src)</script>'))
  assert.equal((await f.run()).counts.optimized, undefined)
})
test('Vue two-hop bare public URL and a non-trivial color profile', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await componentFixture(f, 'vue')
  await mkdir(join(f.root, 'public/images'))
  const source = await sharp(join(f.root, 'source.png'))
    .withIccProfile('p3')
    .png({ compressionLevel: 0 })
    .toBuffer()
  await f.put('public/images/avatar.png', source)
  await f.put(
    'App.vue',
    '<script setup>import Card from "./Card.vue"</script><template><Card card-image="images/avatar.png"/></template>',
  )
  const r = await f.run()
  assert.equal(r.references.filter((x) => x.via).length, 1)
  assert.equal(r.variants, 0)
  const image = r.optimizedFiles[0]
  if (image) {
    const destination = join(f.root, 'dist', image.path)
    const icc = await sharp(source).metadata()
    assert.deepEqual((await sharp(destination).metadata()).icc, icc.icc)
    const pixels = (pic) => sharp(pic, { ignoreIcc: true }).ensureAlpha().raw().toBuffer()
    assert.ok((await pixels(source)).equals(await pixels(destination)))
  } else assert.equal(r.counts['no-benefit'], 1)
})

test('rejected encodings reuse only identical recipes and inputs', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const jpeg = async (color) =>
    sharp({ create: { width: 512, height: 256, channels: 3, background: color } })
      .composite([
        {
          input: Buffer.from(
            '<svg width="512" height="256"><path stroke="white" stroke-width="2" d="M1 2L510 80L1 100L510 170L1 254M1 254L510 2"/></svg>',
          ),
        },
      ])
      .jpeg({ quality: 98 })
      .toBuffer()
  await f.put('public/lines.jpg', await jpeg('#247cb5'))
  await f.put('index.html', markup + '<img src="/lines.jpg">')
  const run = (quality = 1) =>
    f.run({ images: { quality, minBytes: 0, compress: false, minSavingsBytes: 0 } })
  const cold = await run()
  assert.equal(cold.counts['no-benefit'], 1)
  const warm = await run()
  assert.equal(warm.encoded, 0)
  assert.equal(warm.cachedRejections, 1)
  assert.equal(cold.buildId, warm.buildId)
  assert.equal((await run(93)).encoded, 1)
  await f.put('public/lines.jpg', await jpeg('#226040'))
  assert.equal((await run()).encoded, 1)
})
