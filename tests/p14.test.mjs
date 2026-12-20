import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { fixture, smallPng } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { Encoder, equalRgba } from '../dist/images.js'

const use = { asset: 'public/hero.png', importer: 'index.html', kind: 'img', public: true }
const lazy = { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true }
const policy = (images) => configure({ images }).decide(use).p
const setup = async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = join(f.root, 'public/hero.png')
  const cache = join(f.root, 'cache14')
  const run = async (images = {}, layout = lazy, cacheEnabled = true) => {
    const enc = new Encoder(cache, cacheEnabled)
    const p = policy(images)
    const plan = () => enc.optimize(file, p, layout, false, undefined, true)
    const [a, b] = await Promise.all([plan(), plan()])
    assert.equal(a, b)
    assert.equal(enc.stats.reusedPlans, 1)
    return { r: a, stats: enc.stats, widths: a.variants?.map((x) => x.width) }
  }
  return { file, run }
}

test('one bounded decode supplies both lazy widths without changing straight alpha or color', async (t) => {
  const { file, run } = await setup(t)
  const input = await sharp(
    Buffer.from(
      '<svg width="1920" height="1080"><rect width="1920" height="1080" fill="#203040" opacity=".1"/><circle cx="870" cy="550" r="461.25" fill="#de983a" opacity=".68"/></svg>',
    ),
  )
    .png({ compressionLevel: 0 })
    .toBuffer()
  await writeFile(file, input)
  const { r, stats, widths } = await run()
  assert.deepEqual(widths, [640, 1120])
  assert.equal(stats.sharedDecodes, 1)
  assert.equal(stats.decodeReuses, 1)
  assert.equal(stats.encoded, 2)
  for (const v of r.variants) {
    const reference = await sharp(input).resize(v.width).ensureAlpha().raw().toBuffer()
    const decoded = await sharp(v.path).ensureAlpha().raw().toBuffer()
    assert.ok(equalRgba(reference, decoded, false))
  }
  const warm = await run()
  assert.equal(warm.stats.sharedDecodes, 0)
  assert.equal(warm.stats.decodeReuses, 0)
  assert.equal(warm.stats.encoded, 0)
  assert.equal(warm.stats.cached, 2)
  assert.deepEqual(warm.r, r)
  const cold = await run({}, lazy, false)
  assert.deepEqual(cold.widths, widths)
  assert.equal(cold.stats.sharedDecodes, 1)
  assert.equal(cold.stats.decodeReuses, 1)
  const off = await run({ maxVariantPixels: 0 })
  assert.deepEqual(off.widths, [])
  assert.equal(off.stats.sharedDecodes, 0)
})

test('automatic width selection leaves profiles, large surfaces and manual ladders on their guarded paths', async (t) => {
  const { file, run } = await setup(t)
  const original = await smallPng(48)
  for (const [edge, profile] of [
    [720, true],
    [1740, false],
  ]) {
    const img = sharp(original).resize(edge, edge)
    await (profile ? img.withIccProfile('srgb') : img).png({ compressionLevel: 0 }).toFile(file)
    const { stats, r, widths } = await run(
      { widths: [144, 288], webp: false },
      { ...lazy, slots: [96], sizes: '96px' },
    )
    assert.deepEqual(widths, [144, 288])
    assert.equal(stats.sharedDecodes, 0)
    assert.equal(stats.decodeReuses, 0)
    const icc = (await sharp(file).metadata()).icc
    for (const v of r.variants) {
      assert.equal(v.format, 'png')
      if (profile) assert.deepEqual((await sharp(v.path).metadata()).icc, icc)
    }
  }
})

test('uniform viewport candidates span 430px at 3x while overrides and source limits still win', async (t) => {
  const { file, run } = await setup(t)
  await sharp(await smallPng(96))
    .resize(1920, 960, { fit: 'fill' })
    .png({ compressionLevel: 0 })
    .toFile(file)
  const layout = { source: 'css', basis: 'viewport-bound', sizes: '100vw', reserve: true }
  const { widths } = await run({ webp: false }, layout)
  assert.ok(widths.includes(1296))
  assert.deepEqual((await run({ webp: false, widths: [320, 800] }, layout)).widths, [320, 800])
  const old = await run({ webp: false, highDpr: false }, layout)
  assert.ok(!old.widths.includes(1296))
  assert.ok(old.widths.includes(1088))
  const constrained = await run({ maxVariantPixels: 640 * 320 - 1 })
  assert.deepEqual(constrained.widths, [])
  assert.equal(constrained.stats.encoded, 0)
})
