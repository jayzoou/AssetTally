import test from 'node:test'
import assert from 'node:assert/strict'
import { configure, methods } from '../dist/config.js'
import { readMarker, jsxSites, htmlSites, vueSites } from '../dist/sources.js'
import { equalRgba, similar } from '../dist/images.js'
import assetTally from '../dist/index.js'

const use = { importer: 'src/views/Gallery.tsx', asset: 'public/screens/logo.png', public: true, kind: 'img' }
for (let mask = 0; mask < 8; mask++)
  test('method combination ' + mask, () => {
    const enabled = methods.filter((_, i) => mask & (1 << i))
    const images = Object.fromEntries(methods.map((m) => [m, enabled.includes(m)]))
    const config = configure({ images })
    assert.deepEqual(config.decide(use).enabled, enabled)
    assert.deepEqual(
      config.decide({ ...use, kind: 'background' }).enabled,
      enabled.filter((m) => m !== 'responsive'),
    )
    assert.deepEqual(config.decide({ ...use, ignore: true }).enabled, [])
    assert.deepEqual(
      config.decide({ ...use, ignore: ['webp'] }).enabled,
      enabled.filter((m) => m !== 'webp'),
    )
  })

test('global exclusions are final, method restrictions accumulate, arrays replace', () => {
  const rules = [
    {
      name: 'all',
      match: { asset: 'public/**' },
      strategy: 'lossless',
      ignore: ['webp'],
      widths: [100, 200],
    },
    {
      name: 'product',
      match: { kind: 'img', importer: 'src\\views\\*.tsx' },
      strategy: 'balanced',
      widths: [300, 300],
      quality: 94,
    },
  ]
  const d = configure({ rules }).decide(use)
  assert.deepEqual(d.hits, ['all', 'product'])
  assert.deepEqual(d.enabled, ['compress'])
  assert.deepEqual(d.p.widths, [300])
  assert.equal(d.p.quality, 94)
  assert.equal(d.origin.widths, 'product')
  for (const o of [
    { mode: 'audit' },
    { images: false },
    { images: { public: false } },
    { images: { elements: false } },
    { include: 'src/**' },
    { include: 'public/**', exclude: '**/screens/**' },
  ]) {
    assert.deepEqual(configure({ ...o, rules }).decide(use).enabled, [])
  }
  assert.deepEqual(configure({ rules }).decide({ ...use, ignore: ['compress'] }).enabled, [])
  assert.deepEqual(configure({}).decide(use, false).enabled, ['compress', 'responsive'])
})

test('configuration errors point at the offending option', () => {
  const rule = { name: 'foo', match: { kind: 'img' }, ignore: true }
  for (const [options, key] of [
    [{ bad: true }, 'options.bad'],
    [{ mode: 'fast' }, 'mode'],
    [{ images: { quality: 101 } }, 'quality'],
    [{ images: { sizes: 'bad"string' } }, 'sizes'],
    [{ images: { widths: [0] } }, 'widths'],
    [{ include: [] }, 'include'],
    [{ rules: [rule, rule] }, 'name'],
    [{ rules: [{ ...rule, ignore: ['bad'] }] }, 'ignore'],
    [{ rules: [{ ...rule, match: {} }] }, 'match'],
    [{ verify: { paths: ['https://third-party.example/'] } }, 'paths'],
    [{ verify: { viewports: [{ width: 0, height: 1 }] } }, 'viewports'],
    [{ images: { webp: 0 } }, 'webp'],
  ])
    assert.throws(
      () => assetTally(options),
      (e) => e.message.includes(key),
    )
})

test('both spellings, static lists, invalid tokens, dynamic bindings', () => {
  for (const attr of [
    'no-assettally',
    'no-assettaiiy',
    'no-assettally=""',
    'no-assettally="all"',
    'no-assettally="webp responsive webp"',
  ]) {
    const img = '<img ' + attr + ' />'
    const expected = attr.includes('webp') ? ['webp', 'responsive'] : true
    for (const site of [
      jsxSites(img, true)[0],
      htmlSites(img).sites[0],
      vueSites('<template>' + img + '</template>', 'App.vue')[0],
    ])
      assert.deepEqual(readMarker(site.attrs, assert.fail), expected)
  }
  let warnings = 0
  assert.equal(
    readMarker([{ value: 'false' }], () => warnings++),
    true,
  )
  assert.equal(
    readMarker([{ value: 'webp' }, { value: 'all' }], () => warnings++),
    true,
  )
  assert.equal(warnings, 2)
  assert.throws(
    () => readMarker(jsxSites('<img no-assettally={test()} />', false)[0].attrs, assert.fail),
    /static/,
  )
  assert.throws(
    () =>
      readMarker(vueSites('<template><img :no-assettally="flag"></template>', 'x.vue')[0].attrs, assert.fail),
    /static/,
  )
})

test('ambiguous bindings, picture, props and user components', () => {
  const sites = jsxSites(
    'import x from "./img.png"; function A(x){ return <><img src={x}/><Picture no-assettally/><picture><img src="/hero.jpg"/></picture><img {...x}/></> }',
    false,
  )
  assert.equal(sites.length, 3)
  assert.ok(sites[0].attrs[0].dynamic)
  assert.ok(sites[1].protected)
  assert.ok(sites[2].protected)
  assert.equal(jsxSites('const code="<img no-assettally />"', true).length, 0)
  assert.equal(htmlSites('<!--<img no-assettally>--><script>const s="<img>"</script>').sites.length, 0)
  assert.equal(vueSites('<template><MyImage no-assettally/></template>', 'logo.vue').length, 0)
})
test('quality gate rejects localized artifacts', () => {
  const ref = Buffer.alloc(3 * 32 * 32, 230)
  assert.ok(similar(ref, ref, 32))
  assert.ok(!similar(ref, Buffer.from(ref).fill(0, 0, 24), 32))
})

test('transparent pixels, fine edges and strict lossless equality', () => {
  const a = Buffer.from([30, 50, 80, 0, 100, 40, 200, 1])
  const b = Buffer.from([0, 0, 0, 0, 100, 40, 200, 1])
  assert.ok(equalRgba(a, b, false))
  assert.ok(!equalRgba(a, b, true))
  for (const index of [3, 4, 5, 6, 7]) {
    const changed = Buffer.from(b)
    changed[index]++
    assert.ok(!equalRgba(a, changed, false))
  }
})
