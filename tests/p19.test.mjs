import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { fixture, componentFixture, photo } from './fixtures.mjs'
import { loop, manifest, rows } from './p19.fixture.mjs'
import { parallelReads } from '../dist/blocking.js'
import { configure } from '../dist/config.js'

for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' batches only bounded local manifest reads and preserves application sources', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const file = await manifest(f, kind)
    const src = await f.read(file)
    const run = async (options = {}, extra = {}) => (await f.run(options, extra)).renderBlocking.manifestReads
    const proof = {
      importer: file,
      manifest: '/list.json',
      files: rows.map((r) => r.jsonPath),
      bytes: 65,
      concurrency: 4,
    }
    assert.deepEqual(await run(), [proof])
    assert.deepEqual(await run({ manifestConcurrency: 2 }), [{ ...proof, concurrency: 2 }])
    assert.equal(await f.read(file), src)
    for (const opt of [
      { manifestConcurrency: 1 },
      { renderBlocking: false },
      { mode: 'audit' },
      { exclude: 'public/part-C.json' },
      { exclude: 'public/list.json' },
      { exclude: file },
    ])
      assert.deepEqual(await run(opt), [])
    assert.deepEqual(await run({}, { base: '/nested/' }), [])
    assert.deepEqual(await run({}, { build: { copyPublicDir: false } }), [])
    await f.put('public/list.json', JSON.stringify({ parts: rows.slice(1, 3) }))
    assert.equal((await run())[0].files.length, 2)
    await f.put('public/part-B.json', ' '.repeat(49153))
    assert.deepEqual(await run(), [])
  })
}
test('ambiguous requests and changing or invalid input are never speculated', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const id = join(f.root, await manifest(f, 'html'))
  const ctx = {
    config: { root: f.root, base: '/', publicDir: join(f.root, 'public'), build: { copyPublicDir: true } },
    options: configure(),
    critical: { readGroups: [], manifestGroups: [] },
    parsed: new Map(),
  }
  const edit = (src) => parallelReads(ctx, id, src, async () => undefined)
  const app = await f.read('main.js')
  for (const n of [0, 5, 'auto', true, 1.5, null])
    assert.throws(() => configure({ manifestConcurrency: n }), /manifestConcurrency/)
  for (const source of [
    'const Array=[];' + app,
    'const Promise={};' + app,
    'const fetch=window.fetch;' + app,
    '/* no-assettally */' + app,
    app.replace('item.data=', 'console.log(item);item.data='),
    app.replace('item.data=', 'item.__proto__='),
    app.replace('item.jsonPath', 'item.jsonPath,{method:"POST"}'),
    app.replace('item.jsonPath', 'item["jsonPath"]'),
    app.replace('item.jsonPath', 'item.jsonPath+"?x"'),
    app.replace('for(const', 'for await(const'),
    app.replace('start().then', 'window.onclick=()=>start().then'),
    app.replace('list.parts){', 'list.parts.slice()){'),
    app.replace('item.data=', 'if(item.id)item.data='),
    app.replace('item.data=', '/* wait */item.data='),
  ])
    assert.equal(await edit(source), undefined, source)
  const code = `async function start(){${loop};return list.parts}start()`
  const output = await edit(code)
  assert.ok(output)

  const waiting = structuredClone(rows)
  const started = []
  const stalled = runInNewContext(output.toString(), {
    fetch: async (url) => {
      if (url === '/list.json') return { json: async () => ({ parts: waiting }) }
      started.push(url)
      if (url === '/part-A.json') return { json: async () => 1 }
      if (url === '/part-B.json') throw Error(url)
      return new Promise(() => {})
    },
  })
  await assert.rejects(Promise.race([stalled, new Promise((resolve) => setImmediate(resolve))]), /B\.json/)
  assert.equal(waiting[0].data, 1)
  assert.ok(waiting.slice(1).every((x) => !('data' in x)))
  assert.deepEqual(
    started,
    rows.slice(0, 4).map((x) => x.jsonPath),
  )
  const recovery = loop.replace(
    'item.data=await (await fetch(item.jsonPath)).json()',
    'let value={};try{value=await (await fetch(item.jsonPath)).json()}catch(e){value={}}item.data=value',
  )
  const safe = await edit(`async function start(){${recovery};return list.parts}start()`)
  const recovered = await runInNewContext(safe.toString(), {
    fetch: async (url) => ({
      json: async () => {
        if (url === '/list.json') return { parts: structuredClone(rows) }
        if (url === '/part-C.json') throw Error(url)
        return url
      },
    }),
  })
  assert.equal(
    JSON.stringify(recovered.map((x) => x.data)),
    JSON.stringify(rows.map((x, i) => (i === 2 ? {} : x.jsonPath))),
  )
  const parts = structuredClone(rows),
    requests = []
  const job = runInNewContext(output.toString(), {
    fetch: async (url) => {
      if (url === '/list.json') return { json: async () => ({ parts }) }
      requests.push(url)
      if (url !== '/part-A.json') throw Error(url)
      return { json: async () => 1 }
    },
  })
  await assert.rejects(job, /B\.json/)
  assert.equal(parts[0].data, 1)
  assert.ok(parts.slice(1).every((x) => !('data' in x)))
  assert.deepEqual(
    requests,
    rows.slice(0, 4).map((r) => r.jsonPath),
  )
  for (const bad of [
    null,
    {},
    [],
    [rows[0]],
    [...rows, rows[0]],
    [...rows, {}],
    ...[
      '/missing.json',
      'https://x/m.json',
      '//remote/a.json',
      '/foo/../B.json',
      '/list.json',
      '/C.json?x',
    ].map((jsonPath) => [...rows, { jsonPath }]),
  ]) {
    await f.put('public/list.json', JSON.stringify({ parts: bad }))
    assert.equal(await edit(app), undefined)
  }
  await f.put('public/list.json', '{')
  assert.equal(await edit(app), undefined)
})
test('a verified file utility can combine fixed reads with a single guarded helper loop', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await manifest(f, 'react')
  await f.put(
    'hooks.js',
    "import {storage} from './storage.js';export const useStorage=()=>{const file=storage;return {file}}",
  )
  await f.put(
    'storage.js',
    `export const storage={BASE_URL:import.meta.env.BASE_URL,resolvePath:path=>storage.BASE_URL+path,loadJSON:async path=>{
 const url=storage.resolvePath(path);const response=await fetch(url);return response.json()
 }}`,
  )
  const code = `import {useStorage} from './hooks.js'
 const io=useStorage()
 const start=async()=>{
 const a=await io.file.loadJSON('/a.json')
 const list=await io.file.loadJSON('/list.json')
 const entries=list.parts
 await read(entries)
 window.result=[a,entries]
 }
 const read=async (items)=>{
 for(const entry of items){
 const path=entry.jsonPath
 if(path){
 let result={}
 try{result=await io.file.loadJSON(path)}catch(e){result={}}
 entry.data=result
 }
 }
 }
 start()`
  const run = async (src) => {
    await f.put('main.tsx', src)
    return (await f.run({}, { base: '/site/' })).renderBlocking
  }
  const report = await run(code)
  assert.equal(report.parallelReads.length, 1)
  assert.equal(report.manifestReads[0].files[0], '/site/part-A.json')
  for (const src of [
    code.replace('catch(e){', 'catch(e){console.error(e);'),
    code.replace('await read(entries)', 'await read(entries);await read(entries)'),
    code.replace('io.file.loadJSON(path)', 'io.other.loadJSON(path)'),
  ]) {
    const r = await run(src)
    assert.equal(r.parallelReads.length, 1)
    assert.equal(r.manifestReads.length, 0)
  }
})
test('Vue cache rechecks graph edges, native images, rewritten code, source bytes and damaged indexes', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await componentFixture(f, 'vue')
  const original = await f.read('App.vue')
  const wrapper =
    '<script setup>import UserCard from "./Card.vue"</script><template><UserCard title="fixed"/></template>'
  const run = (opts = {}, extra = {}) => f.run(opts, { cacheDir: join(f.root, 'cache'), ...extra })
  await f.put('App.vue', wrapper)
  const cold = await run(),
    warm = await run()
  assert.ok(warm.vueCacheHits > 0 && warm.vueEmptyComponents > 0)
  assert.equal(warm.buildId, cold.buildId)
  const injected = await run(
    {},
    {
      plugins: [
        {
          name: 'rewrite',
          enforce: 'pre',
          transform(code, id) {
            if (id.endsWith('/App.vue')) return original
          },
        },
        ...f.plugins(),
        (await import('../dist/index.js')).default({
          report: 'detailed',
          images: { sizes: '240px', widths: [240, 480], minBytes: 0 },
        }),
      ],
    },
  )
  assert.ok(injected.references.some((x) => x.asset === 'source.png'))
  await f.put('App.vue', original)
  const active = await run()
  assert.ok(active.componentImages.responsive >= 1)
  const same = await run()
  assert.equal(same.buildId, active.buildId)
  assert.ok(same.vueCacheHits >= 3)
  const disabled = await run({ cache: false })
  assert.equal(disabled.vueCacheHits, 0)
  assert.equal(disabled.buildId, active.buildId)
  await photo(join(f.root, 'source.png'), '#226611')
  assert.notEqual((await run()).buildId, active.buildId)
  await f.put('App.vue', wrapper.replace('</template>', '<img src="/hero.png" /></template>'))
  await run()
  assert.ok((await run()).references.some((x) => x.asset === 'public/hero.png'))
  await writeFile(join(f.root, 'cache/assettally/analysis-v1.json'), 'damaged')
  assert.equal((await run()).vueCacheHits, 0)
  assert.ok((await run()).vueCacheHits > 0)
})
test('Sass layout probes invalidate transitive dependencies, options and cache:false', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  if (process.env.ASSETTALLY_TEST_SASS) {
    await mkdir(join(f.root, 'node_modules'), { recursive: true })
    await symlink(process.env.ASSETTALLY_TEST_SASS, join(f.root, 'node_modules/sass'), 'dir')
  }
  try {
    createRequire(join(f.root, 'package.json')).resolve('sass')
  } catch {
    return t.skip('install sass or set ASSETTALLY_TEST_SASS to a local package')
  }
  await componentFixture(f, 'vue')
  await f.put(
    'Picture.vue',
    (await f.read('Picture.vue')) +
      '<style lang="scss">@import "./theme";img{width:$slot;height:auto}</style>',
  )
  await f.put('_theme.scss', '@import "./slot";')
  await f.put('_slot.scss', '$slot:180px;')
  const run = (opts = {}, scss = {}) =>
    f.run(
      { images: { minBytes: 0 }, ...opts },
      { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'], ...scss } } } },
    )
  const first = await run()
  const warm = await run()
  assert.ok(warm.scssCacheHits >= 1)
  assert.equal(warm.buildId, first.buildId)
  await f.put('_slot.scss', '$slot:280px;')
  const changed = await run()
  assert.equal(changed.scssCacheHits, 0)
  assert.notEqual(changed.buildId, first.buildId)
  assert.ok((await run()).scssCacheHits >= 1)
  assert.equal((await run({ cache: false })).scssCacheHits, 0)
  assert.equal((await run({}, { additionalData: '$other:10px;' })).scssCacheHits, 0)
})
