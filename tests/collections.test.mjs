import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, markup } from './fixtures.mjs'
import { cardImage, collectionFixture } from './collections.fixture.mjs'
import { configure } from '../dist/config.js'
import { htmlSites } from '../dist/markup.js'
import { inferLayout } from '../dist/layout.js'
import { Encoder, equalRgba } from '../dist/images.js'

for (const kind of ['react', 'vue']) {
  test(kind + ' collects record props from multiple callers without mutating shared data', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await collectionFixture(f, kind)
    const orig = await f.read('items.ts')
    const r = await f.run({ images: {} })
    assert.deepEqual(r.imageAssets, { identified: 2, optimized: 2, responsive: 2 })
    assert.equal(r.dataImages.traced, 2)
    assert.equal(await f.read('items.ts'), orig)
    assert.deepEqual(
      r.references
        .filter((x) => x.dataSource)
        .map((x) => x.asset)
        .sort(),
      ['public/hero.png', 'public/second.png'],
    )
    assert.equal((await f.run({ images: { dataSources: false } })).dataImages.traced, 0)
    assert.equal((await f.run({ images: { componentResponsive: false } })).dataImages.traced, 0)
    const excluded = await f.run({ images: {}, exclude: 'public/second.png' })
    assert.equal(excluded.imageAssets.optimized, 1)
    const entry = kind === 'react' ? 'main.tsx' : 'App.vue'
    await f.put(
      entry,
      (await f.read(entry))
        .replace('{DB}', '{records,other}')
        .replace('DB.home', 'records')
        .replace('DB.more', 'other'),
    )
    assert.equal((await f.run({ images: {} })).dataImages.traced, 2)
  })

  test(kind + ' reads values, entry tuples and nested destructuring but skips dynamic records', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const script = `const rows={ a:{detail:{src:'/hero.png'}}, b:{detail:{src:'https://example.invalid/no.jpg'}} }`
    await f.put('bg.css', 'img{width:160px;height:auto}')
    if (kind === 'react') {
      await f.put(
        'main.tsx',
        `import {createRoot} from 'react-dom/client'
      ${script}
      const get=()=>rows
      createRoot(document.getElementById("app")!).render(<>
      {Object.entries(rows).map(([k,{detail:{src:photo}}])=><img key={k} src={photo}/>)}
      {Object.values(rows).map(({detail:{src:url}})=><img src={url}/>)}
      {Object.entries(rows).map(pair=><img src={pair[1].detail.src}/>)}
      {Object.entries(rows).map(([key,value])=><img src={key}/>)}
      {Object.values(get()).map(row=><img src={row.detail.src}/>)}
      {Object.values(rows).map(row=><img src={row.detail.src} sizes="120px" srcSet="/hero.png 960w"/>)}
      </>)`,
      )
    } else {
      await f.put(
        'App.vue',
        `<script setup>${script};const get=()=>rows</script>
      <template>
       <img v-for="([key,row],i) in Object.entries(rows)" :src="row.detail.src">
       <img v-for="{detail:{src:pic}} in Object.values(rows)" :src="pic">
       <img v-for="pair in Object.entries(rows)" :src="pair[1].detail.src">
       <img v-for="(row,key) in rows" :src="key">
       <img v-for="row in get()" :src="row.detail.src">
       <img v-for="row in rows" :src="row.detail.src" srcset="/hero.png 960w" sizes="120px">
      </template>`,
      )
    }
    const r = await f.run({ images: {} })
    assert.equal(r.dataImages.responsive, 3)
    assert.equal(r.imageAssets.identified, 1)
  })
}
test('shadowed Object, computed properties, oversized collections and getters are left alone', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  const items = Array.from({ length: 129 }, (_, i) => 'k' + i + ':{src:"/hero.png"}').join(',')
  await f.put(
    'main.tsx',
    `export function Example(Object){return Object.values({a:{src:"/hero.png"}}).map(x=><img src={x.src}/>)}
 const values={${items}};const x={["a"]:{src:"/hero.png"}};const y={get a(){throw Error()}}
 export const Page=()=>[Object.values(values).map(v=><img src={v.src}/>),Object.values(x).map(v=><img src={v.src}/>),Object.values(y).map(v=><img src={v.src}/>)]`,
  )
  assert.equal((await f.run({ images: {} })).dataImages.traced, 0)
})
test('capped cover can only shrink vertically, conflicting utilities and custom breakpoints stay conservative', () => {
  const utility = {
    preflight: true,
    utilities: true,
    defaultBreakpoints: true,
    screens: new Map(),
    rules: [],
  }
  const mount = { tag: 'div', attrs: [{ name: 'class', value: 'mx-auto w-full md:w-3/4 lg:w-3/5' }] }
  const layout = (token = '', sheet = utility) =>
    inferLayout(
      htmlSites('<img class="w-full max-h-80 object-cover ' + token + '">').sites[0],
      [sheet],
      true,
      mount,
    )
  assert.equal(layout('hover:scale-[1.02]').sizes, '102vw')
  assert.equal(layout().reserve, true)
  const site = {
    ...htmlSites('<img class="w-full max-h-80 object-cover hover:scale-[1.02]">').sites[0],
    syntax: 'jsx',
  }
  assert.equal(
    inferLayout(site, [utility], true, mount).sizes,
    '(min-width: 64rem) 61.2vw, (min-width: 48rem) 76.5vw, 102vw',
  )
  assert.equal(inferLayout(site, [{ ...utility, defaultBreakpoints: false }], true, mount).sizes, '102vw')
  for (const extra of [
    'md:h-32',
    'aspect-square',
    'scale-125',
    'hover:scale-[1.25]',
    '[width:400px]',
    'min-h-60',
    'object-contain',
  ])
    assert.equal(layout(extra), undefined, extra)
})
test('native HTML enforces candidate byte limit without changing author choices or the fallback', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  for (const maxVariantBytes of [-1, 1.25, 'auto'])
    assert.throws(() => configure({ images: { maxVariantBytes } }), /maxVariantBytes/)
  await f.put(
    'index.html',
    markup +
      '<img src="/hero.png" style="width:180px;height:auto"><img src="/hero.png" srcset="/hero.png 960w" sizes="80px">',
  )
  await f.put('public/hero.png', await cardImage())
  const limited = await f.run({ images: { maxVariantBytes: 1 } })
  assert.equal(limited.variants, 0)
  assert.match(await f.read('dist/index.html'), /sizes="80px"/)
  const regular = await f.run({ images: { maxVariantBytes: 65536 } })
  assert.ok(regular.variants > 0)
  assert.ok(regular.references[0].variantsBytes <= 65536)
})
test('lossless resizing retains straight RGB even at partially transparent edges', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const data = await cardImage()
  await f.put('public/alpha.png', data)
  await f.put('index.html', markup + '<img src="/alpha.png">')
  const options = { images: { widths: [400], sizes: '400px', minBytes: 0 } }
  const r = await f.run(options)
  assert.equal(r.references[0].variants[0].format, 'webp')
  const original = await sharp(data).resize(400).ensureAlpha().raw().toBuffer()
  const candidates = (await f.files()).filter((x) => x.endsWith('.webp'))
  let matched = false
  for (const file of candidates) {
    const image = sharp(await readFile(join(f.root, 'dist', file)))
    if ((await image.metadata()).width !== 400) continue
    matched = equalRgba(original, await image.ensureAlpha().raw().toBuffer(), false)
  }
  assert.ok(matched)
  assert.equal((await f.run(options)).encoded, 0)
})

test('copied lazy cards encode at most once per accepted width and obey manual settings', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, '.candidate-cache'),
    file = join(f.root, 'public/hero.png')
  await f.put('public/hero.png', await cardImage())
  const use = { asset: 'public/hero.png', public: true, kind: 'img', importer: 'index.html' }
  const policy = (images) => configure({ images }).decide(use).p
  const layout = { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true }
  const encoder = new Encoder(dir, true)
  const r = await encoder.optimize(file, policy({}), layout, false, undefined, true)
  assert.equal(r.full, undefined)
  assert.equal(encoder.stats.encoded, 2)
  assert.ok(r.variants.length > 0)
  assert.ok(r.variants.every((v) => v.format === 'webp'))
  assert.ok(r.variants.reduce((n, v) => n + v.bytes, 0) <= 512 * 1024)
  const warm = new Encoder(dir, true)
  const next = await warm.optimize(file, policy({}), layout, false, undefined, true)
  assert.deepEqual(next, r)
  assert.equal(warm.stats.encoded, 0)
  const custom = await warm.optimize(
    file,
    policy({ widths: [260], webp: false }),
    layout,
    false,
    undefined,
    true,
  )
  assert.deepEqual(
    custom.variants.map((x) => [x.width, x.format]),
    [[260, 'png']],
  )
  const zero = new Encoder(dir, true)
  const disabled = await zero.optimize(file, policy({ maxVariantBytes: 0 }), layout, false, undefined, true)
  assert.deepEqual(disabled.variants, [])
  assert.equal(zero.stats.encoded, 0)
})

test('profiled public JPEG cards retain the RGB profile, reject rotation and honor disabled WebP', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const source = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#6282ab' } })
    .composite([
      {
        input: Buffer.from(
          '<svg width="1920" height="1080"><circle cx="600" cy="580" r="330" fill="#6177ce"/></svg>',
        ),
      },
    ])
    .withIccProfile('srgb')
    .jpeg({ quality: 98 })
    .toBuffer()
  const file = join(f.root, 'public/poster.jpg')
  await f.put('public/poster.jpg', source)
  const layout = {
    source: 'tailwind',
    basis: 'viewport-bound',
    sizes: '100vw',
    reserve: true,
    cappedCover: true,
  }
  const encoder = new Encoder(join(f.root, '.cache'), true)
  const build = async (images) =>
    encoder.optimize(
      file,
      configure({ images: { minBytes: 0, ...images } }).decide({
        asset: 'public/poster.jpg',
        public: true,
        importer: 'Grid.tsx',
        kind: 'img',
      }).p,
      layout,
      false,
      undefined,
      true,
    )
  const r = await build({})
  assert.ok(r.variants?.length)
  const { icc } = await sharp(source).metadata()
  assert.ok(icc)
  for (const v of r.variants) {
    assert.equal(v.format, 'webp')
    assert.deepEqual((await sharp(v.path).metadata()).icc, icc)
  }
  assert.equal((await build({ webp: false })).status, 'unsupported')
  await f.put('public/poster.jpg', await sharp(source).withMetadata({ orientation: 6 }).jpeg().toBuffer())
  assert.equal((await build({})).status, 'unsupported')
})
