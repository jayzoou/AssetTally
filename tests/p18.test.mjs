import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './fixtures.mjs'
import { pair, startup } from './p18.fixture.mjs'
import { configure } from '../dist/config.js'
import { parallelReads } from '../dist/blocking.js'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' groups small local startup reads and preserves source, base and opt-outs', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const entry = await startup(f, kind)
    const file = kind === 'vue' ? 'App.vue' : entry
    const src = await f.read(file)
    const groups = async (options = {}, extra = {}) =>
      (await f.run(options, { base: '/nested/', ...extra })).renderBlocking.parallelReads
    const r = await groups()
    assert.deepEqual(r, [{ importer: file, files: ['/nested/a.json', '/nested/b.json'], bytes: 26 }])
    assert.equal(await f.read(file), src)
    for (const opt of [
      { renderBlocking: false },
      { mode: 'audit' },
      { exclude: 'public/b.json' },
      { exclude: file },
    ]) {
      assert.deepEqual(await groups(opt), [])
    }
    assert.deepEqual(await groups({}, { base: './' }), [])
    assert.deepEqual(await groups({}, { build: { copyPublicDir: false } }), [])
    await f.put('public/a.json', ' '.repeat(32769))
    assert.deepEqual(await groups(), [])
  })
}
test('inline HTML modules and mjs work without injecting a script into static HTML', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await startup(f, 'html')
  const src = await f.read('main.js')
  await f.put(
    'index.html',
    '<!doctype html><body><div id="app"></div><script type="module">' + src + '</script></body>',
  )
  assert.equal((await f.run()).renderBlocking.parallelReads.length, 1)
  await f.put('main.mjs', src)
  await f.put(
    'index.html',
    '<!doctype html><body><div id="app"></div><script type="module" src="./main.mjs"></script></body>',
  )
  assert.equal((await f.run()).renderBlocking.parallelReads.length, 1)
  await f.put('index.html', '<!doctype html><h1>Static</h1>')
  assert.equal((await f.run()).renderBlocking.parallelReads.length, 0)
  assert.doesNotMatch(await f.read('dist/index.html'), /<script/)
})
test('only unambiguous small local GETs can be parallelized', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const id = join(f.root, await startup(f, 'html'))
  const config = {
    root: f.root,
    base: '/',
    publicDir: join(f.root, 'public'),
    build: { copyPublicDir: true },
  }
  const ctx = { config, options: configure(), critical: { readGroups: [] }, parsed: new Map() }
  const edit = async (code) => parallelReads(ctx, id, code, async () => undefined)
  const src = await f.read('main.js')
  const direct = src.replaceAll('import.meta.env.BASE_URL+', '').replaceAll("fetch('", "fetch('/")
  const result = await edit(direct)
  assert.ok(result)
  const seen = []
  const job = runInNewContext(result.toString(), {
    fetch(url) {
      seen.push(url)
      return new Promise((_, reject) => setTimeout(() => reject(new Error(url)), url === '/a.json' ? 10 : 0))
    },
  })
  await assert.rejects(job, /a\.json/)
  assert.deepEqual(seen, ['/a.json', '/b.json'])

  const started = []
  const stalled = runInNewContext(result.toString(), {
    fetch(url) {
      started.push(url)
      return url === '/a.json' ? Promise.reject(Error(url)) : new Promise(() => {})
    },
  })
  assert.deepEqual(started, ['/a.json', '/b.json'])
  await assert.rejects(Promise.race([stalled, new Promise((resolve) => setImmediate(resolve))]), /a\.json/)
  assert.throws(() => configure({ renderBlocking: 'invalid' }), /renderBlocking/)
  for (const bad of [
    "import fetch from './custom';" + src,
    'const Promise = window.Promise;' + src,
    'const __atReads = [];' + src,
    src.replace('start(){', 'start(fetch){'),
    src.replace('a.json', 'b.json'),
    src.replace("'a.json'", "'a.json',{method:'POST'}"),
    src.replace('a.json', 'a.json?lang=es'),
    src.replace('a.json', '../a.json'),
    src.replace('b.json', 'unavailable.json'),
    src.replace('b.json', 'b.png'),
    src.replace('const second', 'console.log(first); const second'),
    src.replace('const second', '/* do this later */ const second'),
    src.replace('const second', 'let second'),
    src.replace('const first', 'const first:Response'),
    src.replace("import.meta.env.BASE_URL+'b.json'", 'first.url'),
    src.replace('start().then', 'window.onclick=()=>start().then'),
    src.replaceAll('fetch(', 'api.file.loadJSON('),
    direct.replace('/a.json', '//remote/a.json'),
    direct.replace('/b.json', 'https://example.org/b.json'),
    '/*no-assettally*/' + src,
    src.replace(pair, pair + ';' + pair.replace('first', 'third').replace('second', 'fourth')),
  ])
    assert.equal(await edit(bad), undefined, bad.slice(0, 150))
})
test('helper tracing requires an imported default fetch with a local URL and no custom effects', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await startup(f, 'react')
  await f.put(
    'hooks.js',
    "import {storage} from './storage.js';export const useStorage=()=>{const file=storage;return {file}}",
  )
  const op = `export const storage={BASE_URL:import.meta.env.BASE_URL,resolvePath:(path)=>storage.BASE_URL+path,loadJSON:async(path)=>{
 const url=storage.resolvePath(path)
 const response=await fetch(url)
 return response.json()
 }}`
  await f.put('storage.js', op)
  const code = `import {useStorage} from './hooks.js'
 const io=useStorage()
 async function read(){
 const a=await io.file.loadJSON('/a.json')
 const b=await io.file.loadJSON('/b.json')
 document.body.textContent=a.value+b.value
 }
 read()`
  await f.put('main.tsx', code)
  const run = async () => (await f.run()).renderBlocking.parallelReads.length
  assert.equal(await run(), 1)
  for (const variant of [
    op.replace('fetch(url)', 'fetch(url,{headers:{accept:"application/json"}})'),
    op.replace('fetch(url)', 'fetch(path)'),
    op.replace('return response', 'notify();return response'),
    op.replace('storage.BASE_URL+path', '"https://example.org"+storage.BASE_URL+path'),
  ]) {
    await f.put('storage.js', variant)
    assert.equal(await run(), 0)
  }
})
test('a gated logo requires a static import, matching favicon and load listener', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('public/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  await f.put(
    'index.html',
    '<html><head><link rel="icon" href="/logo.svg"></head><body><div id="app"></div><script type="module" src="./main.tsx"></script></body></html>',
  )
  await f.put(
    'main.tsx',
    "import {createRoot} from 'react-dom/client';import Loader from './Loader';createRoot(document.getElementById('app')!).render(<Loader/>)",
  )
  await f.put(
    'Loader.tsx',
    "import Logo from './Logo';export default function Loader(){return <Logo onLoad={()=>console.log('loaded')}/>}",
  )
  const code = "export default function Logo({onLoad}){return <img src='/logo.svg' onLoad={onLoad}/>}"
  await f.put('Logo.tsx', code)
  assert.equal((await f.run()).renderBlocking.loadingLogo, '/logo.svg')
  const html = await f.read('dist/index.html')
  assert.equal((html.match(/as="image"/g) ?? []).length, 1)
  for (const opt of [
    { mode: 'audit' },
    { images: { priority: false } },
    { renderBlocking: false },
    { exclude: 'public/logo.svg' },
  ])
    assert.equal((await f.run(opt)).renderBlocking.loadingLogo, undefined)
  await f.put('Logo.tsx', code.replace('<img ', '<img loading="lazy" '))
  assert.equal((await f.run()).renderBlocking.loadingLogo, undefined)
})
test('import-only cache entries re-resolve dependencies and invalidate after edits', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put(
    'main.tsx',
    "import {createRoot} from 'react-dom/client';import Shell from './Shell';createRoot(document.getElementById('app')!).render(<Shell/>)",
  )
  await f.put('Shell.tsx', "import Card from './Card';export default ()=> <Card/>")
  await f.put('Card.tsx', "export default ()=> <img src='/hero.png'/>")
  const first = await f.run(),
    warm = await f.run()
  assert.equal(first.buildId, warm.buildId)
  assert.ok(warm.analysisCacheHits > 0)
  assert.equal(warm.encoded, 0)
  await f.put('Shell.tsx', "export default ()=> <img src='./source.png'/>")
  const changed = await f.run()
  assert.notEqual(changed.buildId, first.buildId)
  assert.ok(changed.references.some((r) => r.asset === 'source.png'))
})
test('parallel gallery encoding keeps original order, author choices and dialog decisions', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await mkdir(join(f.root, 'gallery'))
  const { photo } = await import('./fixtures.mjs')
  for (let i = 0; i < 5; i++) await photo(join(f.root, 'gallery', i + '.png'), '#00' + (i + 11) + 'aa')
  await f.put(
    'index.html',
    `<header class="hero">Top</header><section>Features</section><section class="gallery">${[0, 1, 2, 3, 4].map((i) => '<img width="100" height="50" src="./gallery/' + i + '.png"/>').join('')}</section><div class="modal" role="dialog" aria-hidden="true"><img width="100" height="50" src="./gallery/4.png"/></div>`,
  )
  const a = await f.run({ images: { responsive: false } }),
    b = await f.run({ images: { responsive: false } })
  assert.equal(a.sectionHints, 6)
  assert.equal(a.buildId, b.buildId)
  assert.equal(b.encoded, 0)
  assert.deepEqual(
    a.references.map((x) => x.asset),
    [0, 1, 2, 3, 4, 4].map((i) => 'gallery/' + i + '.png'),
  )
})
