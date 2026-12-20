import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, readFile, stat, utimes } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fixture } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'
import { runtimeFixture } from './runtime.fixture.mjs'
import { Encoder, overlapBudget } from '../dist/images.js'
import { rememberSlot, slotFact, validSlot } from '../dist/runtime-layout.js'
import { program } from '../dist/sources.js'

const mib = 1024 ** 2

test('overlap never borrows against small runners, critical headroom or a tighter container', () => {
  const cap = (soft, free, room = Infinity, limit = 96) =>
    overlapBudget(limit * mib, soft * mib, free * mib, room * mib) / mib
  assert.equal(cap(16, 128), 16)
  assert.equal(cap(20, 160), 32)
  assert.equal(cap(24, 192), 64)
  assert.equal(cap(48, 384), 64)
  assert.equal(cap(24, 192, 208), 26)
  assert.equal(cap(16, 192, -5), 16)
  assert.equal(cap(24, 192, Infinity, 48), 24)
  assert.equal(cap(20, 0), 20)
  assert.equal(cap(96, 2048), 96)
  for (let free = 148; free <= 500; free++) {
    const actual = cap(free / 8, free)
    assert.ok(actual <= 64 && actual <= free / 3 && actual <= free - 128)
  }
})

function memory(t) {
  const state = { free: 2048, rss: 200 }
  t.mock.method(process, 'availableMemory', () => state.free * mib)
  t.mock.method(process, 'constrainedMemory', () => 0)
  t.mock.method(process.memoryUsage, 'rss', () => state.rss * mib)
  return state
}

test('a pressure drop allows a bounded pair then stops admissions on a second drop', async (t) => {
  const state = memory(t)
  const enc = new Encoder('', false, true)
  const entered = []
  const a = Promise.withResolvers(),
    b = Promise.withResolvers()
  function job(index, wait) {
    return enc.withSurfaces(
      100,
      async () => {
        entered.push(index)
        await wait
      },
      28 * mib,
    )
  }
  const first = job(1, a.promise)
  state.free = 192
  const second = job(2, b.promise)
  const third = job(3)
  assert.deepEqual(entered, [1, 2])
  assert.equal(enc.stats.memory.overlaps, 1)
  assert.equal(enc.stats.peakDecodeBytes, 56 * mib)
  assert.equal(enc.stats.feedbackWaits, 1)
  state.free = 128
  a.resolve()
  await first
  assert.deepEqual(entered, [1, 2])
  assert.equal(enc.stats.memory.minAdmissionBytes, 16 * mib)
  state.free = 2048
  b.reject(Error('failed decode'))
  await assert.rejects(second, /failed decode/)
  await third
  assert.deepEqual(entered, [1, 2, 3])
  assert.equal(enc.admissionLimit, 96 * mib)
  assert.ok(enc.stats.memory.surfaceWaitMs > 0)
  assert.equal(enc.surfacePixels + enc.decodeBytes + enc.surfaceQueue.length, 0)
})

test('broken optional cache diagnostics cannot strand pixel permits or change Sharp settings', async (t) => {
  const state = memory(t)
  const e = new Encoder('', false, true)
  state.free = 192
  const readings = []
  e.codec = {
    cache(...args) {
      readings.push(args)
      throw Error('unsupported')
    },
  }
  const gate = Promise.withResolvers()
  const first = e.withSurfaces(18_000_000, () => gate.promise, 12 * mib)
  const second = e.withSurfaces(3_000_000, async () => 1, 12 * mib)
  assert.equal(e.surfaceQueue.length, 1)
  gate.resolve()
  assert.deepEqual(await Promise.all([first, second]), [undefined, 1])
  assert.deepEqual(readings, [[], []])
  assert.equal(e.stats.memory.atPeak.sharpCacheMiB, null)
  assert.equal(e.stats.memory.overlaps, 0)
})

for (const kind of ['react', 'vue', 'html'])
  test(
    kind + ' reports sampled isolate memory on misses only and preserves runtime URLs in source order',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await runtimeFixture(f, kind)
      await f.put(
        'public/data/list.json',
        JSON.stringify({
          items: [
            { image: 'hero.png' },
            { image: 'missing.png' },
            { image: '/hero.png' },
            { image: './hero.png' },
            { image: '../bad.png' },
          ],
        }),
      )
      const run = () => f.run({}, { base: '/nested/' })
      const cold = await run()
      const warm = await run()
      assert.ok(cold.encoded > 0)
      assert.equal(cold.buildId, warm.buildId)
      assert.deepEqual(cold.references, warm.references)
      assert.deepEqual(
        [...new Set(cold.references.filter((r) => r.runtime).map((r) => r.runtimeKey))],
        ['/nested/hero.png'],
      )
      const { atPeak } = cold.memory
      assert.ok(atPeak.rss > 0 && atPeak.heapUsed > 0 && atPeak.external > 0 && atPeak.arrayBuffers >= 0)
      assert.ok(atPeak.reservedBytes > 0 && atPeak.sharpCacheMiB !== null)
      assert.equal(warm.memory.atPeak.rss + warm.memorySamples + warm.encoded, 0)
      assert.equal(warm.memory.atPeak.sharpCacheMiB, null)
    },
  )

test('cached slot syntax stays relative, rejects malformed data and rechecks duplicate ownership', () => {
  const slots = new Map()
  const fact = slotFact(
    program(
      'import "./slot.css";export const Card=({item})=><Avatar src={item.photo} className="square"/>',
      true,
      true,
    ),
  )
  assert.deepEqual(fact, { field: 'photo', selector: 'square', sheet: './slot.css' })
  for (const v of [undefined, {}, true, { ...fact, sheet: '../other.css' }, { ...fact, selector: 'a,b' }])
    assert.equal(validSlot(v), false)
  for (const v of [false, null, fact]) assert.equal(validSlot(v), true)
  const path = join(process.cwd(), 'ui', 'Card.tsx')
  rememberSlot(slots, path, JSON.parse(JSON.stringify(fact)))
  assert.equal(slots.get('Card').sheet, join(process.cwd(), 'ui', 'slot.css'))
  rememberSlot(slots, join(process.cwd(), 'other', 'Card.tsx'), false)
  assert.equal(slots.get('Card'), null)
})

test('React graph checks named barrel redirects, dynamic edges, same-size edits and opt-outs with utility CSS', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await mkdir(join(f.root, 'node_modules/tailwindcss'), { recursive: true })
  await f.put('node_modules/tailwindcss/index.js', '')
  await f.put('bg.css', '@tailwind base;@tailwind utilities;')
  await f.put('main.tsx', 'import("./List").then(m=>window.list=m.List)')
  await f.put('List.tsx', 'import {Tile} from "@/tile"; export const List=()=> <section><Tile/></section>')
  await f.put('Tile.tsx', 'export const Tile=()=> <div>first</div>')
  await f.put('index.ts', 'export {default as Tile} from "./Card"')
  const card = 'export default ()=> <img src="/hero.png"/>'
  await f.put('Card.tsx', card)
  const run = (name) =>
    f.run(
      { images: {} },
      { build: { cssMinify: false }, resolve: { alias: { '@/tile': join(f.root, name) } } },
    )
  await run('Tile.tsx')
  const warm = await run('Tile.tsx')
  assert.ok(warm.projectCache.parentSkips > 0)
  assert.equal(warm.references.filter((r) => r.kind === 'img').length, 0)
  const moved = await run('index.ts')
  assert.ok(moved.references.some((r) => r.asset === 'public/hero.png'))
  assert.equal(moved.projectCache.parentSkips, 0)
  const path = join(f.root, 'Card.tsx')
  const info = await stat(path)
  await f.put('Card.tsx', card.replace('/hero', '/none'))
  await utimes(path, info.atime, info.mtime)
  const edit = await run('index.ts')
  assert.ok(edit.projectCache.changed > 0)
  assert.ok(!edit.references.some((r) => r.asset === 'public/hero.png'))
  await f.put('Card.tsx', card.replace('<img', '<img no-assettally'))
  const ignored = await run('index.ts')
  assert.ok(ignored.counts.ignored > 0)
})

test('React slot graph hits refresh CSS independently and invalidate the JSX selector', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('public/hero.png', await screenshot(360, 360, 1))
  await f.put('bg.css', '')
  await f.put(
    'main.tsx',
    'import "./Badge";fetch("/cards.json").then(r=>r.json()).then(d=>window.items=d.items.map(item=><img className="cache-image" src={item.img}/>))',
  )
  await f.put('public/cards.json', JSON.stringify({ component: 'Badge', items: [{ img: 'hero.png' }] }))
  const code = 'import "./badge.css";export const Badge=({item})=><Avatar src={item.img} className="badge"/>'
  await f.put('Badge.tsx', code)
  const sheet = (px) => '.badge{width:' + px + 'px;height:' + px + 'px}'
  await f.put('badge.css', sheet(80))
  const run = () => f.run({ images: {} })
  const first = await run()
  const warm = await run()
  assert.ok(warm.projectCache.slotHits > 0)
  assert.equal(first.buildId, warm.buildId)
  await f.put('badge.css', sheet(120))
  const changed = await run()
  assert.ok(changed.projectCache.slotHits > 0)
  assert.ok(changed.references.some((r) => r.sizes === '120px'))
  await f.put('Badge.tsx', code.replace('"badge"', '"other"'))
  const edit = await run()
  assert.equal(edit.projectCache.slotHits, 0)
  assert.ok(!edit.references.some((r) => r.sizes === '120px'))
})

test('the packaged visitor bundle preserves Babel bindings and leaves compilers lazy', async () => {
  const out = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
 import {createRequire} from 'node:module'
 import {getBindingIdentifiers,isFunction,traverseFast} from '${new URL('../dist/visitors.js', import.meta.url).href}'
 const require=createRequire(import.meta.url)
 const loaded=Object.keys(require.cache).filter(s=>s.replaceAll('\\\\','/').match(/[/](@babel|sharp|@vue)[/]/))
 const babel=require('@babel/types')
 const ast=require('@babel/parser').parse('export function Widget({a:icon}, ...rest){return <img src={icon}/>}',{sourceType:'module',plugins:['jsx']})
 const inspect=(api)=>{const rows=[];api.traverseFast(ast,n=>{rows.push([n.type,api.isFunction(n),Object.keys(api.getBindingIdentifiers(n))])});return rows}
 console.log(JSON.stringify([loaded,inspect({getBindingIdentifiers,isFunction,traverseFast}),inspect(babel)]))
 `,
    ],
    { encoding: 'utf8' },
  )
  const [loaded, actual, expected] = JSON.parse(out)
  assert.deepEqual(loaded, [])
  assert.deepEqual(actual, expected)
  const license = await readFile(new URL('../dist/visitors.LICENSE.md', import.meta.url), 'utf8')
  assert.match(license, /@babel\/types/)
  assert.match(license, /Copyright/)
})
