import sharp from 'sharp'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture, photo } from './fixtures.mjs'
import { responsiveFixture } from './p12.fixture.mjs'

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' runtime slots produce source sets and respect policy', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const entry = await responsiveFixture(f, kind)
    const text = await f.read(entry)
    const config = { base: '/gallery/', cacheDir: join(f.root, 'local-cache') }
    const run = (images = {}, other = {}) => f.run({ images, ...other }, config)
    const first = await run()
    assert.equal(first.runtimeImages.responsive, 1)
    assert.equal(first.dataImages.responsive, 0)
    assert.equal(first.runtimeImages.bindings, kind === 'react' ? 2 : 1)
    assert.equal(first.references.length, 1)
    assert.equal(first.references[0].sizes, '120px')
    assert.ok(first.references[0].widths.includes(240))
    assert.equal(first.priorityImages, 0)
    assert.equal(await f.read(entry), text)
    assert.deepEqual(
      await readFile(join(f.root, 'public/hero.png')),
      await readFile(join(f.root, 'dist/hero.png')),
    )
    assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|local-cache/)
    const second = await run()
    assert.equal(second.encoded, 0)
    assert.ok(second.analysisCacheHits > 0)
    assert.equal(first.buildId, second.buildId)
    for (const opt of [
      { runtimeResponsive: false },
      { autoSizes: false },
      { responsive: false },
      { maxVariantBytes: 0 },
      { strategy: 'lossless' },
    ]) {
      const off = await run(opt)
      assert.equal(off.imageAssets.responsive, 0)
      assert.equal(off.imageAssets.optimized, 1)
    }
    const manual = await run({ sizes: '180px', widths: [180, 360] })
    assert.equal(manual.references[0].sizes, '180px')
    assert.deepEqual(manual.references[0].widths, [180, 360])
    const ignored = await run(
      {},
      { rules: [{ name: 'skip', match: { importer: 'public/data/**' }, ignore: ['responsive'] }] },
    )
    assert.equal(ignored.variants, 0)
    const clean = await run({}, { cache: false })
    assert.equal(clean.analysisCacheHits, 0)
    assert.ok(clean.encoded > 0)
    assert.equal(clean.buildId, first.buildId)
    const path = join(f.root, 'local-cache/assettally/analysis-v1.json')
    await writeFile(path, 'corrupt')
    const repaired = await run()
    assert.equal(repaired.buildId, first.buildId)
    assert.equal(repaired.analysisCacheHits, 0)
    assert.ok((await run()).analysisCacheHits > 0)
    await f.put(entry, text.replaceAll('120', '168'))
    const resized = await run()
    assert.equal(resized.references[0].sizes, '168px')
    assert.notEqual(resized.buildId, first.buildId)
    await photo(join(f.root, 'public/hero.png'), '#765432')
    const changed = await run()
    assert.ok(changed.encoded > 0)
    assert.notEqual(changed.buildId, resized.buildId)
  })

test('JSON component slots bound hidden thumbnails, refresh CSS and invalidate reachable modules', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  // A solid PNG compresses to a few bytes and correctly fails the savings guard.
  const pixels = Buffer.alloc(360 * 360 * 3)
  let seed = 12345
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
  }
  await sharp(pixels, { raw: { width: 360, height: 360, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toFile(join(f.root, 'public/tile.png'))
  await f.put('bg.css', '')
  await f.put('public/cards.json', JSON.stringify({ component: 'CardList', items: [{ img: 'tile.png' }] }))
  await f.put(
    'main.tsx',
    `import "./route.js"
 fetch('/cards.json').then(r=>r.json()).then(data=>{
   window.grid=data.items.map(item=><img className="cache-image" src={item.img}/>)
 })`,
  )
  await f.put('route.js', 'import "./CardList.jsx"')
  await f.put(
    'CardList.jsx',
    `import "./cards.css"
 function Avatar({src}){return <img src={src}/>}
 export default function CardList({item}){return <Avatar src={item.img} className="post-avatar"/>}`,
  )
  const sheet = (px) => `.list{--edge:${px}px}@media (max-width:500px){.list{--edge:70px}}
 .post-avatar{width:var(--edge);height:var(--edge)}`
  await f.put('cards.css', sheet(96))
  const run = () => f.run({ images: {} })
  const first = await run()
  assert.equal(first.runtimeImages.responsive, 1)
  assert.equal(first.references.find((r) => r.widths)?.sizes, '(max-width:500px) 70px, 96px')
  const legacy = await f.run({ images: { highDpr: false } })
  assert.equal(legacy.references.find((r) => r.widths)?.sizes, '96px')
  const warm = await run()
  assert.equal(warm.buildId, first.buildId)
  assert.ok(warm.analysisCacheHits > 0)
  await f.put('cards.css', sheet(112))
  assert.equal((await run()).references.find((r) => r.widths)?.sizes, '(max-width:500px) 70px, 112px')
  for (const css of [
    sheet(144) + '.post-avatar{transform:scale(2)}',
    sheet('unknown'),
    sheet(80).replace('height:var(--edge)', 'height:50%'),
  ]) {
    await f.put('cards.css', css)
    assert.equal((await run()).variants, 0)
  }
  await f.put('cards.css', sheet(96))
  await f.put('route.js', 'export const stub=1')
  assert.equal((await run()).variants, 0)
  await f.put('route.js', 'import "./CardList.jsx"')
  assert.equal((await run()).buildId, first.buildId)
  await f.put(
    'public/cards.json',
    JSON.stringify([{ component: 'CardList', items: [{ img: 'tile.png' }] }, { img: 'tile.png' }]),
  )
  assert.equal((await run()).variants, 0)
})

test('existing responsive markup and per-image opt outs are respected with runtime layouts', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const entry = await responsiveFixture(f, 'vue')
  const code = await f.read(entry)
  for (const prop of [
    'no-assettally="responsive"',
    'sizes="88px"',
    'srcset="/hero.png 2x"',
    'v-bind="row"',
  ]) {
    await f.put(entry, code.replace('<img ', '<img ' + prop + ' '))
    const r = await f.run({ images: {} })
    assert.equal(r.variants, 0)
    assert.equal(r.imageAssets.optimized, prop.startsWith('no-') ? 1 : 0)
  }
})
