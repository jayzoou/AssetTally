import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, responsiveComponent, componentFixture, markup } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { equalRgba } from '../dist/images.js'

for (const kind of ['react', 'vue']) {
  const react = kind === 'react'
  const leaf = react ? 'Picture.tsx' : 'Picture.vue'
  const entry = react ? 'main.tsx' : 'App.vue'

  test(
    kind + ' forwarding uses the terminal layout only, honors policies and invalidates on changes',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await responsiveComponent(f, kind)
      const source = await f.read(leaf)
      const owner = await f.read(entry)
      const settings = { images: {} }
      const initial = await f.run(settings)
      const row = initial.references.find((x) => x.via)
      assert.deepEqual(initial.componentImages, { traced: 1, responsive: 1 })
      assert.deepEqual(row.widths, [416, 800])
      assert.equal(row.sizes, '100vw')
      assert.equal(row.layout.reserve, true)
      assert.equal(row.via.length, 2)
      assert.equal((await f.run(settings)).buildId, initial.buildId)
      assert.equal(await f.read(leaf), source)
      assert.equal(await f.read(entry), owner)
      const rule = await f.run({
        images: { autoSizes: false },
        rules: [{ name: 'manual', match: { importer: 'Picture.*' }, sizes: '200px', widths: [200] }],
      })
      assert.equal(rule.references.find((x) => x.via).sizes, '200px')
      assert.deepEqual(rule.references.find((x) => x.via).widths, [200])
      for (const images of [
        { componentResponsive: false },
        { autoSizes: false },
        { responsive: false },
        { strategy: 'lossless' },
      ]) {
        const r = await f.run({ images })
        assert.equal(r.componentImages.responsive, 0)
        assert.equal(r.variants, 0)
        assert.equal(r.references.find((x) => x.via).status, 'optimized')
      }
      await f.put(leaf, source.replace('100vw', '50vw'))
      const resized = await f.run(settings)
      assert.equal(resized.references.find((x) => x.via).sizes, '50vw')
      assert.notEqual(resized.buildId, initial.buildId)
      await f.put(leaf, source.replace('<img', '<img no-assettally="responsive"'))
      const opt = await f.run(settings)
      assert.equal(opt.componentImages.responsive, 0)
      assert.equal(opt.references.find((x) => x.via).status, 'optimized')
      await f.put(leaf, source.replace('<img', react ? '<img sizes="18px"' : '<img srcset="/hero.png 960w"'))
      assert.equal((await f.run(settings)).componentImages.traced, 0)
    },
  )

  test(
    kind + ' fixed container, multiple levels, original format fallback, manifest and early import',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await responsiveComponent(f, kind)
      if (react) {
        await f.put(
          leaf,
          `export const Photo=({src:pic})=><div style={{width:180}}><img style={{width:'100%',height:'auto'}} src={pic}/></div>`,
        )
        await f.put(
          'Middle.tsx',
          `import {Photo} from './Picture';export const PhotoLayer=(p)=><Photo src={p.src}/>`,
        )
        await f.put(
          'Card.tsx',
          (await f.read('Card.tsx')).replace(
            "Photo as Portrait} from './Picture'",
            "PhotoLayer as Portrait} from './Middle'",
          ),
        )
      } else {
        await f.put(
          leaf,
          `<script setup>defineProps(["src"])</script><template><div class="frame"><img class="inside" :src="src"/></div></template><style scoped>.frame{width:180px}.inside{width:100%;height:auto}</style>`,
        )
        await f.put(
          'Middle.vue',
          `<script setup>import Picture from './Picture.vue'
      defineProps({src:String})</script><template><Picture :src="src"/></template>`,
        )
        await f.put('Card.vue', (await f.read('Card.vue')).replace('./Picture.vue', './Middle.vue'))
      }
      const r = await f.run({ images: { compress: false, webp: false, maxVariants: 1 } }, { base: './' })
      const hit = r.references.find((x) => x.via)
      assert.equal(hit.via.length, 3)
      assert.equal(hit.sizes, '180px')
      assert.equal(hit.layout.source, 'component')
      assert.deepEqual(hit.widths, [180])
      assert.equal(hit.replacementBytes, undefined)
      assert.equal(r.pruned.length, 0)
      assert.match(await f.read('dist/.vite/manifest.json'), /source\.png/)
      assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /node_modules|\.assettally/)
    },
  )
}

test('Vue square wrappers resolve a slot variable with breakpoints and retain tagged PNG colors', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await componentFixture(f, 'vue')
  const pixels = Buffer.alloc(320 * 320 * 3)
  let seed = 3
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
  }
  const input = await sharp(pixels, { raw: { width: 320, height: 320, channels: 3 } })
    .withIccProfile('p3')
    .png()
    .toBuffer()
  await f.put('public/hero.png', input)
  await f.put(
    'App.vue',
    `<script setup>import Card from './Card.vue'
    import Row from './Row.vue'</script><template><Row><Card card-image="/hero.png" /></Row></template>`,
  )
  const root = `<template><section><slot/></section></template><style>:root{--size:136px}@media (max-width: 600px){:root{--size:72px}}</style>`
  await f.put('Row.vue', root)
  await f.put(
    'Card.vue',
    `<script setup>import Picture from './Picture.vue'
    defineProps({cardImage:String})</script><template><div class="circle"><Picture :src="cardImage"/></div></template>
    <style scoped>.circle{width:var(--size);height:var(--size)}.circle .frame{width:100%;height:100%}</style>`,
  )
  await f.put(
    'Picture.vue',
    `<script setup>defineProps({src:String})</script><template><div class="frame"><img :src="src"/></div></template><style scoped>img{width:100%;height:100%}</style>`,
  )
  const r = await f.run({ images: {} })
  const row = r.references.find((x) => x.via)
  assert.equal(row.sizes, '(max-width: 600px) 72px, 136px')
  assert.ok(row.widths.includes(144))
  assert.equal(row.layout.reserve, false)
  const { icc } = await sharp(input).metadata()
  for (const file of r.optimizedFiles) {
    const data = await readFile(join(f.root, 'dist', file.path))
    const meta = await sharp(data).metadata()
    assert.deepEqual(meta.icc, icc)
    const raw = async (img) => img.ensureAlpha().raw().toBuffer()
    const expected = sharp(input, { ignoreIcc: true }).resize({ width: meta.width })
    assert.ok(equalRgba(await raw(expected), await raw(sharp(data, { ignoreIcc: true })), false))
    const ref = await sharp(input).resize({ width: meta.width }).keepIccProfile().png().toBuffer()
    assert.ok(equalRgba(await raw(sharp(ref)), await raw(sharp(data)), false))
  }
  const card = await f.read('Card.vue')
  await f.put('Card.vue', card.replace('.circle{', '.circle{box-sizing:border-box;border:6px solid blue;'))
  const framed = (await f.run({ images: {} })).references.find((x) => x.via)
  assert.equal(framed.sizes, '(max-width: 600px) 60px, 124px')
  assert.equal(framed.layout.geometry.mode, 'square')
  assert.equal(
    (await f.run({ images: { containerSizes: false } })).references.find((x) => x.via).sizes,
    row.sizes,
  )
  await f.put('Card.vue', card.replace('.circle{', '.circle{box-sizing:content-box;border:6px solid blue;'))
  assert.equal((await f.run({ images: {} })).references.find((x) => x.via).sizes, row.sizes)
  await f.put('Card.vue', card.replace('class="circle"', 'class="circle" :class="customClass"'))
  assert.equal((await f.run({ images: {} })).variants, 0)
  await f.put('Card.vue', card)
  await f.put('Row.vue', root.replace('--size:72px', '--size:var(--other)'))
  assert.equal((await f.run({ images: {} })).variants, 0)
  await f.put('Row.vue', root)
  await f.put('public/hero.png', await sharp(input).resize(320, 180).png().toBuffer())
  assert.equal((await f.run({ images: {} })).variants, 0)
})

test('component controls preserve native responsive HTML and add no runtime', async (t) => {
  assert.throws(() => configure({ images: { componentResponsive: 1 } }), /componentResponsive/)
  const f = await fixture()
  t.after(f.clean)
  await f.put('index.html', markup + '<img style="width:100vw;height:auto" src="./source.png">')
  const build = async (componentResponsive) => f.run({ images: { componentResponsive, widths: [240] } })
  const on = await build(true)
  const off = await build(false)
  assert.equal(on.buildId, off.buildId)
  assert.deepEqual(on.componentImages, { traced: 0, responsive: 0 })
  const html = await f.read('dist/index.html')
  assert.match(html, /srcset=/)
  assert.doesNotMatch(html, /assetTallyMeta|<script/)
})
