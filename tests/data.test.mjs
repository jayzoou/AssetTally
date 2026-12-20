import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, dataFixture, layoutFixture } from './fixtures.mjs'
import { configure } from '../dist/config.js'
for (const kind of ['react', 'vue']) {
  for (const mode of ['direct', 'object', 'component', 'spread', 'record']) {
    test(kind + ' static data via ' + mode, async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await dataFixture(f, kind, mode)
      const original = await f.read('cards.ts')
      const r = await f.run({ images: {} })
      const expected = mode === 'object' ? 1 : 2
      assert.deepEqual(r.dataImages, { traced: expected, optimized: expected, responsive: expected })
      const refs = r.references.filter((x) => x.dataSource)
      assert.deepEqual(
        refs.map((x) => x.asset).sort(),
        expected === 1 ? ['source.png'] : ['public/other.png', 'source.png'],
      )
      for (const x of refs) {
        assert.equal(x.dataSource, mode === 'object' ? 'object' : kind === 'react' ? 'map' : 'v-for')
        assert.equal(x.sizes, '180px')
        assert.ok(x.widths.includes(180))
        assert.equal(!!x.via, ['spread', 'component', 'record'].includes(mode))
      }
      assert.equal(await f.read('cards.ts'), original)
      assert.equal(r.prunedBytes, 0)
      const off = await f.run({ images: { dataSources: false } })
      assert.equal(off.dataImages.traced, 0)
      assert.equal(off.variants, 0)
    })
  }
}
test('validates the dataSources switch', () =>
  assert.throws(() => configure({ images: { dataSources: 'yes' } }), /dataSources/))

for (const kind of ['react', 'vue']) {
  test(kind + ' local arrays, destructured aliases, static indexes and source precedence', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await layoutFixture(f, kind)
    const react = kind === 'react'
    const path = react ? 'main.tsx' : 'App.vue'
    const script = `import hero from './source.png'
    const cards=[{image:hero},{image:hero},{image:'https://example.invalid/n.png'}] as const
    const urls=[hero]
    const cover={url:hero}
    const get=()=>"/hero.png"`
    const mixed = react
      ? `import {createRoot} from 'react-dom/client'
    ${script}
    createRoot(document.getElementById('app')!).render(<>
    {cards.map(({image:pic},i)=><img key={i} src={pic}/>)}
    {urls.map(url=><img src={url}/>)}
    <img src={cover.url}/>
    <img src={cards[0].image}/>
    <img src={get()}/>
    <img src={cover.url} no-assettally />
    <img src={cover.url} sizes="20px" srcSet="/hero.png 960w"/>
    <picture><img src={cover.url}/></picture>
    </>)`
      : `<script setup lang="ts">${script}</script><template>
    <img v-for="({image:pic},i) in cards" :key="i" :src="pic"/>
    <img v-for="url of urls" :src="url"/>
    <img :src="cover.url"/>
    <img :src="cards[0].image"/>
    <img :src="get()"/>
    <img :src="cover.url" no-assettally />
    <img :src="cover.url" sizes="20px" srcset="/hero.png 960w"/>
    <picture><img :src="cover.url"/></picture>
    </template>`
    await f.put(path, mixed)
    const r = await f.run()
    assert.equal(r.dataImages.optimized, 4)
    assert.equal(r.dataImages.responsive, 4)
    assert.equal(r.references.filter((x) => x.status === 'ignored').length, 1)
    assert.ok(r.references.every((x) => !x.asset || x.asset === 'source.png'))
    assert.equal((await f.run({ exclude: 'source.png' })).dataImages.optimized, 0)
    const audit = await f.run({ mode: 'audit' })
    assert.equal(audit.encoded, 0)
    assert.equal(audit.dataImages.optimized, 0)
  })
  test(kind + ' rules and invalidation apply per URL even when the render site is shared', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await dataFixture(f, kind)
    const r = await f.run({
      images: {},
      rules: [{ name: 'logo', match: { asset: 'public/other.png' }, ignore: true }],
    })
    assert.equal(r.dataImages.traced, 2)
    assert.equal(r.dataImages.responsive, 1)
    assert.equal(r.references.find((x) => x.asset === 'public/other.png').status, 'ignored')
    const original = await f.read('cards.ts')
    await f.put('cards.ts', original.replace("image:'/other.png'", 'image:photo'))
    const single = await f.run({ images: {} })
    assert.equal(single.dataImages.traced, 1)
    assert.equal(single.dataImages.responsive, 1)
    await f.put('cards.ts', original)
    const off = await f.run({ images: { componentResponsive: false } })
    assert.equal(off.dataImages.traced, 2)
    assert.equal(off.dataImages.responsive, 0)
    assert.equal((await f.run({ images: { components: false } })).dataImages.traced, 0)
  })
  test(kind + ' unsafe spreads are not treated as closed image records', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await dataFixture(f, kind, 'spread')
    const original = await f.read('cards.ts')
    for (const guarded of [
      "srcSet:'user.png 2x'",
      '...{other:1}',
      "sizes:'4px'",
      'avatar:photo',
      'assetTallyMeta_image:{}',
    ]) {
      await f.put('cards.ts', original.replace("id:'a'", "id:'a'," + guarded))
      const r = await f.run()
      assert.equal(r.dataImages.traced, 0, guarded)
    }
  })
}
test('Vue detail data keeps the string source and gains only selection metadata', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await layoutFixture(f, 'vue')
  await f.put(
    'App.vue',
    `<script setup>import Card from './Card.vue';import hero from './source.png'</script>
 <template><Card :image="hero"/></template>`,
  )
  await f.put(
    'Card.vue',
    `<script setup>const props=defineProps({image:String})
 const detail=()=>({image:props.image})</script>
 <template><img :src="props.image" style="width:180px;height:auto" @click="detail"/></template>`,
  )
  const r = await f.run({ images: {} })
  const row = r.references.find((x) => x.via)
  assert.equal(row.sizes, '180px')
  assert.equal(row.replacementBytes, undefined)
  assert.equal(r.prunedBytes, 0)
  assert.equal((await f.run({ images: { dataSources: false } })).componentImages.traced, 0)
  assert.equal((await f.run({ images: { responsive: false } })).counts.optimized, undefined)
})

for (const kind of ['react', 'vue'])
  test(kind + ' only reads static framework state initializers, without executing calls', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await layoutFixture(f, kind)
    if (kind === 'react') {
      await f.put(
        'main.tsx',
        `import photo from './source.png'
    import {createRoot} from 'react-dom/client'
    import {useState as state} from 'react'
    function Gallery(){
      const [cards]=state([{image:photo}])
      const [unknown]=state(()=>{throw Error('never execute')})
      return <>{cards.map(card=><img src={card.image}/>)}{unknown.map(u=><img src={u}/>)}</>
    }
    createRoot(document.getElementById('app')!).render(<Gallery/>)`,
      )
    } else {
      await f.put(
        'App.vue',
        `<script setup>
    import photo from './source.png'
    import {ref as make} from 'vue'
    const cards=make([{image:photo}])
    function ref(arr){throw Error('never execute')}
    const unknown=ref([photo])
    </script><template><img v-for="card in cards" :src="card.image"/><img v-for="u in unknown" :src="u"/></template>`,
      )
    }
    const r = await f.run()
    assert.equal(r.dataImages.traced, 1)
    assert.equal(r.dataImages.responsive, 1)
  })
