import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture } from './fixtures.mjs'
import { screenshot, cover } from './p15.fixture.mjs'
import { Encoder } from '../dist/images.js'
import { configure } from '../dist/config.js'
import { createLane } from '../dist/image-lane.js'
import { OfflineRequests } from '../dist/observation.js'
import { viteShell } from '../dist/shell.js'
import { htmlSites } from '../dist/markup.js'

const policy = configure({ images: {} }).decide({
  asset: 'public/a.png',
  public: true,
  kind: 'img',
  importer: 'Photo.tsx',
}).p

test(
  'cold isolated encoder exits after IPC disconnect, releases memory before render and shares hot cache entries',
  { timeout: 20000 },
  async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const dir = join(f.root, 'codec')
    const enc = new Encoder(dir, true, true)
    enc.lane = createLane(enc, dir, true, true)
    t.after(() => enc.closeLane())
    await f.put('public/a.png', await screenshot(1000, 562, 0.2))
    const encode = (owner) =>
      owner.optimize(join(f.root, 'public/a.png'), policy, cover, false, undefined, true)
    const [first, second] = await Promise.all([encode(enc), encode(enc)])
    assert.deepEqual(first, second)
    assert.equal(enc.stats.reusedPlans, 1)
    assert.ok(enc.stats.encoded > 0)
    assert.equal(enc.stats.imageProcess, true)
    assert.equal(enc.stats.imageWorker, false)
    assert.equal(enc.stats.workerFallbacks, 0)
    await f.put('public/bad.png', Buffer.alloc(100000))
    await assert.rejects(enc.optimize(join(f.root, 'public/bad.png'), policy))
    await enc.closeLane()
    assert.ok(enc.stats.encoderPeakRss > 0 && enc.stats.encodingRssBound > enc.stats.encoderPeakRss)
    await enc.trimCache()
    const warm = new Encoder(dir, true, true)
    await warm.coordinate(true)
    assert.equal(warm.lane, undefined)
    assert.deepEqual(await encode(warm), first)
    assert.equal(warm.stats.encoded, 0)
    assert.equal(warm.stats.imageProcess, false)
    assert.equal(warm.stats.codecLoaded, false)
  },
)

test(
  'early termination falls back once and disabled caches do not spawn an encoder',
  { timeout: 20000 },
  async (t) => {
    const f = await fixture()
    t.after(f.clean)
    const dir = join(f.root, 'cache')
    const off = new Encoder(dir, false)
    await off.coordinate(true)
    assert.equal(off.lane, undefined)
    const enc = new Encoder(dir, true)
    enc.lane = createLane(enc, dir, false, true)
    const pending = enc.optimize(join(f.root, 'public/hero.png'), policy)
    await enc.closeLane()
    assert.equal((await pending).width, 960)
    assert.equal(enc.stats.workerFallbacks, 1)
    assert.equal(enc.active, 0)
    assert.equal(enc.stats.imageProcess, false)
  },
)

test('head annotations, JSON-LD, module preload offsets and plain backgrounds agree with the full HTML parser', () => {
  const head =
    '<!doctype html><html lang="en"><head><meta charset="UTF-8"><!-- Site / Open Graph --><meta name="viewport" content="width=device-width"><link\n rel="icon"\n href="/app.ico"><link rel="canonical" href="https://example.org/site/"><link rel="preconnect" href="https://example.org" crossorigin><script type="application/ld+json">{"@type":"Person"}</script>'
  const mount = '</head><body style="background-color: #123456"><div id="root"></div>'
  const entry = '<script\n type="module"\n src="/app.js"\n></script>'
  const built =
    '<script type="module" crossorigin src="/assets/main.js"></script><link rel="modulepreload" crossorigin href="/assets/runtime.js"><link rel="modulepreload" crossorigin href="/assets/shim.mjs"><link rel="stylesheet" crossorigin href="/app.css">'
  for (const html of [head + mount + entry + '</body></html>', head + built + mount + '</body></html>']) {
    assert.ok(viteShell(html))
    assert.deepEqual(htmlSites(html), htmlSites(html + '<!-- full -->'))
  }
  for (const bad of [
    '<!-- bad -- comment -->',
    '<!-- <script> -->',
    '<script type="application/ld+json">"<img>"</script>',
    '<link rel="preconnect" href="https://example.org" as="font">',
    '<link rel="modulepreload" href="/x.js">',
  ]) {
    assert.equal(viteShell(head + bad + mount + entry + '</body></html>'), undefined)
  }
  assert.equal(
    viteShell(
      head + mount.replace('background-color: #123456', 'background:url(/a.jpg)') + entry + '</body></html>',
    ),
    undefined,
  )
})

test('blocked external evidence is bounded, excludes query strings and cannot hide unrelated exceptions', () => {
  let now = 0
  const evidence = new OfflineRequests(() => now)
  const url = new URL('https://cdn.invalid/private/library.bundle.min.js?secret=123')
  const network = new TypeError('Failed to fetch')
  evidence.block(url, 'script')
  evidence.block(url, 'script')
  assert.equal(evidence.matches(network), false)
  assert.equal(evidence.matches(new ReferenceError('other is not defined')), false)
  assert.equal(evidence.matches(new ReferenceError('Library is not defined')), true)
  assert.equal(evidence.matches(new Error('Library is not defined')), false)
  evidence.block(url, 'fetch')
  assert.equal(evidence.matches(network), true)
  assert.equal(evidence.matches(network), false)
  evidence.block(url, 'fetch')
  now += 1001
  assert.equal(evidence.matches(network), false)
  assert.deepEqual(evidence.summary[0], { type: 'script', host: 'cdn.invalid', count: 2 })
  assert.doesNotMatch(JSON.stringify([evidence.interference, evidence.summary]), /private|secret|123/)
})

import { paired, checkBuilds } from './build-regression.mjs'
test('paired build guard rejects missing rounds, tolerates outliers and identifies sustained slowdowns', () => {
  const a = [400, 401, 399]
  assert.equal(paired(a, [400, 820, 401]).regression, false)
  assert.equal(paired(a, [401, 403, 402]).regression, false)
  assert.equal(paired(a, [460, 465, 463]).regression, true)
  assert.throws(() => paired(a, [400, 440]))
  assert.throws(() => paired(a, [400, 440, NaN]))
  const series = (times) => times.map((ms) => ({ ms }))
  const slow = series([500, 499, 501]),
    cold = series(a)
  const sites = [
    { key: 'test', plain: { a: { warm: cold, cold }, b: { warm: slow, cold } } },
    { extra: true },
  ]
  assert.deepEqual(
    checkBuilds(sites, 'a', 'b')
      .filter((x) => x.regression)
      .map((x) => x.phase),
    ['warm', 'warm'],
  )
})

test('runtime JSX with Sass slots hands the cold graph to the scheduler only once and preserves warm output', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('public/hero.png', await screenshot(360, 360, 1))
  await f.put('bg.css', '')
  await f.put('public/cards.json', JSON.stringify({ component: 'Badge', items: [{ img: 'hero.png' }] }))
  const modules = Array.from({ length: 50 }, (_, i) => 'Card' + i)
  for (const name of modules) await f.put(name + '.tsx', 'export const ' + name + '=()=>null')
  for (const name of ['Badge', 'Tile'])
    await f.put(
      name + '.tsx',
      'import "./badge.scss";export const ' + name + '=({item})=><Avatar src={item.img} className="badge"/>',
    )
  await f.put('badge.scss', '.badge{width:80px;height:80px}')
  await f.put(
    'main.tsx',
    modules.map((name) => 'import "./' + name + '";').join('\n') +
      'import "./Badge";import "./Tile";fetch("/cards.json").then(r=>r.json()).then(d=>window.items=d.items.map(item=><img className="cache-image" src={item.img}/>))',
  )
  const original = Encoder.prototype.coordinate
  const calls = []
  t.mock.method(Encoder.prototype, 'coordinate', function (isolated) {
    calls.push(isolated)
    return original.call(this, isolated)
  })
  const cold = await f.run({ images: {} })
  assert.deepEqual(calls, [true])
  assert.ok(cold.encoded > 0)
  const warm = await f.run({ images: {} })
  assert.equal(warm.imageProcess, false)
  assert.equal(warm.encoded, 0)
  assert.deepEqual(warm.references, cold.references)
  assert.deepEqual(calls, [true])
})
