import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { fixture } from './fixtures.mjs'
import { repeatedCards, repeatedSize } from './p25.fixture.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { configure } from '../dist/config.js'
import { Encoder, equalRgba } from '../dist/images.js'
import { jsxSites, vueSites } from '../dist/sources.js'

test('external-only JSX skips binding dependencies, without treating a string or comment as markup', () => {
  const remote = `const s='<img src="/bad.png"/>';/* <img src="/bad.png"> */export default ()=><section><img src="https://cdn.example/a.png"/><span><img src="http://example.org/b.jpg"/></span></section>`
  const out = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
  import {createRequire} from 'node:module'
  import {jsxSites,vueSites}from '${new URL('../dist/sources.js', import.meta.url).href}'
  const code=${JSON.stringify(remote)}
  const sites=jsxSites(code,false,undefined,()=>{throw Error('bound external images')},undefined,true)
  const vue=vueSites('<template><img src="https://cdn.example/a.jpg"></template>','Remote.vue',undefined,true)
  const modules=Object.keys(createRequire(import.meta.url).cache)
  console.log(JSON.stringify([sites.map(x=>x.attrs[0].value),vue.length,modules.some(p=>p.includes('/@babel/types/')||p.includes('/@vue/compiler-sfc/'))]))
 `,
    ],
    { encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(out), [['https://cdn.example/a.png', 'http://example.org/b.jpg'], 1, false])
})

test('a local reference, dynamic source, opt-out, picture, or spread preserves full JSX parsing', () => {
  const head = 'import src from "./x.png"; export default ()=><div><img src="https://example.org/a.png"/>'
  for (const item of [
    '<img src={src}/>',
    '<img src="/also.jpg"/>',
    '<img src={row.img}/>',
    '<img src="https://example.org/b.png" no-assettally/>',
    '<picture><img src="https://example.org/b.png"/></picture>',
    '<img src="https://example.org/b.png" {...props}/>',
  ]) {
    const code = head + item + '</div>'
    let captured = false
    const light = jsxSites(
      code,
      false,
      undefined,
      () => {
        captured = true
      },
      undefined,
      true,
    )
    assert.equal(captured, true, item)
    assert.deepEqual(light, jsxSites(code, false))
  }
})

test('light Vue templates retain exact attribute offsets, styles, imported bindings and ignore semantics', () => {
  for (const code of [
    '<script>const literal="<img src=hidden>"</script><template><div><img :src="row.logo" /></div></template>',
    '<script setup>import hero from "./hero.png"</script><template><img :src="hero"></template>',
    '<template><p>🌻</p>\r\n<picture><img src="/hero.png"></picture><img src="/abc.jpg" no-assettally></template>',
    '<template><img src="https://example.org/a.png?q=1&amp;x=2"></template><style scoped>.a{display:block}</style>',
    '<template lang="pug">img(src="/a.png")</template>',
    '<script setup>const a="test"</script><template><img src="/hero.png"><img v-bind:src="a"></template>',
    '<template><div v-for="i in items"><img :src="i.url"></div></template>',
  ])
    assert.deepEqual(vueSites(code, 'Page.vue', undefined, true), vueSites(code, 'Page.vue'), code)
})

test('repeated Vue sizes share a setup binding and keep the original source untouched', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const r = await repeatedCards(f)
  assert.equal(r.counts.optimized, 4)
  const scripts = await Promise.all(
    (await f.files()).filter((n) => n.endsWith('.js')).map((n) => f.read('dist/' + n)),
  )
  const occurrences = scripts.join('').split(repeatedSize).length - 1
  assert.ok(occurrences > 0 && occurrences <= 2, String(occurrences))
  assert.doesNotMatch(await f.read('App.vue'), /assetTallySizes[1-9]/)
})

test('large automatic covers share decoded pixels with a bounded plan and fresh cache entries', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/hero.png'
  async function run(images = {}) {
    const enc = new Encoder(join(f.root, 'cache25'), true)
    const p = configure({ images }).decide({ kind: 'img', asset, importer: 'Cover.tsx', public: true }).p
    const r = await enc.optimize(join(f.root, asset), p, cover, false, undefined, true)
    return { stats: enc.stats, files: r.variants }
  }
  const source = await screenshot(2800, 1440)
  await f.put(asset, source)
  const cold = await run()
  assert.equal(cold.stats.sharedDecodes, 1)
  assert.ok(cold.stats.decodeReuses > 0)
  assert.ok(cold.files.length >= 2)
  for (const file of cold.files) {
    const a = await sharp(source).resize(file.width).ensureAlpha().raw().toBuffer()
    const b = await sharp(file.path).ensureAlpha().raw().toBuffer()
    assert.ok(equalRgba(a, b, false))
  }
  const warm = await run()
  assert.deepEqual(warm.files, cold.files)
  assert.equal(warm.stats.sharedDecodes, 0)
  assert.equal(warm.stats.encoded, 0)
  for (const images of [{ widths: [320, 640] }, { maxVariants: 1 }, { highDpr: false }]) {
    const x = await run(images)
    assert.equal(x.stats.sharedDecodes, 0)
  }
  await f.put(asset, await screenshot(3000, 1510))
  assert.equal((await run()).stats.sharedDecodes, 0)
})

test('small square candidates retain both raw and managed ICC pixels and keep explicit widths', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const source = await sharp(await screenshot(256, 256, 0.6))
    .withIccProfile('srgb')
    .png({ compressionLevel: 0 })
    .toBuffer()
  const asset = 'public/hero.png'
  await f.put(asset, source)
  const enc = new Encoder(join(f.root, 'cache25'), false)
  const p = configure({ images: { widths: [144], sizes: '72px', minBytes: 0 } }).decide({
    asset,
    public: true,
    importer: 'Card.vue',
    kind: 'img',
  }).p
  const r = await enc.optimize(join(f.root, asset), p, { ...cover, slots: [72] }, false, undefined, true)
  assert.deepEqual(
    r.variants.map((x) => x.width),
    [144],
  )
  const file = r.variants[0].path
  assert.deepEqual((await sharp(source).metadata()).icc, (await sharp(file).metadata()).icc)
  for (const ignoreIcc of [true, false]) {
    const src = sharp(source, { ignoreIcc }).resize(144)
    const actual = await sharp(file, { ignoreIcc }).ensureAlpha().raw().toBuffer()
    const reference = await (ignoreIcc ? src : sharp(await src.keepIccProfile().png().toBuffer()))
      .ensureAlpha()
      .raw()
      .toBuffer()
    assert.ok(equalRgba(reference, actual, false))
  }
})

test('shared image props budget against the retained URL and never encode an unused full replacement', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/hero.png'
  const layout = {
    source: 'component',
    basis: 'container-bound',
    sizes: '96px',
    slots: [96, 158],
    reserve: false,
  }
  const source = await screenshot(288, 288, 0.45)
  await f.put(asset, source)
  const images = { widths: [160], compress: false, minBytes: 0 }
  const p = configure({ images }).decide({ asset, importer: 'Card.vue', kind: 'img', public: true }).p
  const enc = new Encoder(join(f.root, 'shared'), true)
  const result = await enc.optimize(join(f.root, asset), p, layout, true, undefined, true)
  assert.equal(result.full, undefined)
  assert.deepEqual(
    result.variants.map((x) => x.width),
    [160],
  )
  // A manual rung compares both the native PNG and lossless WebP.
  assert.equal(enc.stats.encoded, 2)
  assert.equal(enc.stats.predictedSkips, 1)
  const regular = await enc.optimize(join(f.root, asset), p, layout, false, undefined, true)
  assert.equal(regular.full.width, 288)
  assert.equal(enc.stats.encoded, 3)
})

test('profiled JPEG covers keep direct WebP bytes at configured quality and reuse cached files', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const asset = 'public/cover.jpg'
  const source = await sharp(
    Buffer.from(
      '<svg width="1920" height="1080"><rect width="1920" height="1080" fill="#243142"/><circle cx="670" cy="470" r="400" fill="#566583"/></svg>',
    ),
  )
    .withIccProfile('p3')
    .jpeg({ quality: 98 })
    .toBuffer()
  await f.put(asset, source)
  const p = configure({ images: { minBytes: 0, quality: 91 } }).decide({
    asset,
    public: true,
    importer: 'Gallery.tsx',
    kind: 'img',
  }).p
  const run = async () => {
    const encoder = new Encoder(join(f.root, 'jpeg-cache'), true)
    const result = await encoder.optimize(join(f.root, asset), p, cover, false, undefined, true)
    return { result, stats: encoder.stats }
  }
  const { result } = await run()
  assert.ok(result.variants?.length)
  for (const v of result.variants) {
    const direct = await sharp(source)
      .resize({ width: v.width, withoutEnlargement: true })
      .keepIccProfile()
      .webp({ quality: 91, smartSubsample: true })
      .toBuffer()
    assert.deepEqual(await readFile(v.path), direct)
  }
  const warm = await run()
  assert.deepEqual(warm.result.variants, result.variants)
  assert.equal(warm.stats.encoded, 0)
})
