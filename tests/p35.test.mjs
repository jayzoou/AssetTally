import test from 'node:test'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { rename } from 'node:fs/promises'
import { fixture, dataFixture, photo, markup } from './fixtures.mjs'
import { preload } from '../dist/priority.js'

test('routed pages with only component candidates skip chunk inspection', async () => {
  const bundle = new Proxy(
    {},
    {
      ownKeys() {
        throw Error('unexpected bundle access')
      },
    },
  )
  const critical = { routed: true, page: 'index.html', candidates: [{ syntax: 'vue' }] }
  const ctx = { enabled: true, options: { fontBudget: 1024 }, critical }
  await preload(ctx, bundle)
  for (const syntax of ['html', 'css']) {
    critical.candidates = [{ syntax }]
    await assert.rejects(preload(ctx, bundle), /unexpected bundle access/)
  }
})
test('explicit high priority in HTML remains authoritative on a mixed entry', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put(
    'index.html',
    markup + '<img src="/hero.png" fetchpriority="high"><img class="hero" src="./source.png"></body></html>',
  )
  const r = await f.run()
  assert.ok(r.counts.optimized > 0)
  const html = await f.read('dist/index.html')
  assert.equal(html.match(/fetchpriority="high"/g)?.length, 1)
  assert.doesNotMatch(html, /rel="preload"/)
})
test('direct Vue skips inert modules but sees slot siblings and new input', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await rename(join(f.root, 'source.png'), join(f.root, 'orig.bin'))
  await f.put('bg.css', '')
  for (let i = 0; i < 16; i++) await f.put('Dummy' + i + '.vue', '<template>text</template>')
  await f.put('Label.vue', '<template><slot /></template>')
  await f.put(
    'App.vue',
    '<script setup>import Label from "./Label.vue"</script><template><Label title="label"/></template>',
  )
  const cold = await f.run({ images: {} })
  assert.equal(cold.buildTier, 'direct')
  assert.ok(cold.bypassedModules > 0)
  assert.equal(cold.codecLoaded, false)
  await f.put(
    'App.vue',
    `<script setup>import Label from "./Label.vue"
 const cards=[{image:'/hero.png'}]</script>
 <template><Label v-slot="row"><img :src="row.image"/></Label><img v-for="c in cards" :src="c.image"/></template>`,
  )
  const changed = await f.run({ images: {} })
  assert.equal(changed.counts.unsupported, 1)
  assert.equal(changed.dataImages.traced, 1)
  assert.equal(changed.counts.optimized, 1)
  assert.equal((await f.run({ images: {} })).buildId, changed.buildId)
})
for (const kind of ['react', 'vue'])
  test(kind + ' low cost build observes plugin-injected images and opt-outs', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await f.put('bg.css', '')
    await rename(join(f.root, 'source.png'), join(f.root, 'source.bin'))
    await rename(join(f.root, 'public/hero.png'), join(f.root, 'hero.bin'))
    const file = kind === 'react' ? 'main.tsx' : 'App.vue'
    await f.put(
      file,
      kind === 'react'
        ? 'export default function A(){return <Placeholder/>}'
        : '<template><Placeholder/></template>',
    )
    const cold = await f.run()
    assert.equal(cold.skippedPrepass, 'no-raster')
    assert.ok(cold.bypassedModules > 0)
    const plugin = {
      name: 'p35-change',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/' + file))
          return code.replace(
            '<Placeholder/>',
            '<img src="https://example.org/ignored.png" no-assettally="all"/>',
          )
      },
    }
    const live = await f.run(
      {},
      {
        plugins: [plugin, ...f.plugins(), (await import('../dist/index.js')).default({ report: 'detailed' })],
      },
    )
    assert.equal(live.counts.ignored, 1)
    assert.equal(live.codecLoaded, false)
  })
test('React galleries reuse one leaf probe, join before child transform and invalidate on CSS edits', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await dataFixture(f, 'react', 'spread')
  await f.put('main.tsx', "import './Thumb'\n" + (await f.read('main.tsx')))
  const run = () => f.run({ images: {} })
  const cold = await run()
  assert.equal(cold.scheduledCollections, 1)
  assert.equal(cold.sharedLayouts, 1)
  assert.equal(cold.componentImages.responsive, 2)
  assert.equal(cold.imageWorker, false)
  assert.equal((await run()).buildId, cold.buildId)
  await f.put('bg.css', '.data-img{width:220px;height:auto;display:block}')
  const edit = await run()
  assert.ok(edit.references.filter((r) => r.dataSource).every((r) => r.sizes === '220px'))
  assert.notEqual(cold.buildId, edit.buildId)
  assert.equal((await f.run({ images: {}, cache: false })).buildId, edit.buildId)
})
test('React concurrent callers share cold encoding, cache hits and disabled scheduling stay deterministic', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('bg.css', '.data-img{width:180px;height:auto;display:block}')
  const cards = []
  for (let i = 0; i < 4; i++) {
    const name = 'screen' + i + '.png'
    await photo(join(f.root, 'public', name), '#5898d' + i)
    cards.push({ image: '/' + name })
  }
  await f.put('cards.ts', 'export const cards=' + JSON.stringify(cards))
  await f.put(
    'Card.tsx',
    'export default function Card({image}){return <img className="data-img" src={image}/>}',
  )
  for (let i = 0; i < 3; i++)
    await f.put(
      'Row' + i + '.tsx',
      `import {cards} from "./cards";import Card from "./Card";export default function Row(){return <div>{cards.map(c=><Card image={c.image}/>)}</div>}`,
    )
  await f.put(
    'main.tsx',
    `import './Card';import Row0 from "./Row0";import Row1 from "./Row1";import Row2 from "./Row2";import{createRoot}from'react-dom/client';createRoot(document.getElementById('app')).render(<><Row0/><Row1/><Row2/></>)`,
  )
  const run = (opts = {}) => f.run({ images: {}, ...opts })
  const cold = await run()
  assert.equal(cold.scheduledCollections, 3)
  assert.equal(cold.sharedLayouts, 11)
  assert.equal(cold.concurrentPlans, 12)
  assert.equal(cold.imageWorker, availableParallelism() >= 4)
  assert.equal(cold.workerFallbacks, 0)
  assert.equal(cold.componentImages.responsive, 12)
  assert.equal(cold.timings.pending, 0)
  const warm = await run()
  assert.equal(warm.imageWorker, false)
  assert.equal(warm.encoded, 0)
  assert.equal(warm.buildId, cold.buildId)
  const plain = await run({ cache: false })
  assert.equal(plain.imageWorker, false)
  assert.equal(plain.buildId, cold.buildId)
  const off = await run({ images: { componentResponsive: false } })
  assert.equal(off.scheduledCollections, 0)
  assert.equal(off.imageWorker, false)
})
