import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { site } from './ssg.fixture.mjs'
import { fixture } from './fixtures.mjs'
import assetTally, { optimizeStaticPages } from '../dist/index.js'

for (const kind of ['react', 'vue'])
  test(kind + ' SidePages hybrid pages have independent capabilities', async (t) => {
    const f = await site(t, kind, 'hybrid', ['/first/'])
    const report = await f.run({ report: 'detailed' })
    assert.equal(report.generator, 'sidepages')
    assert.equal(report.manifest, 'sidepages-v1')
    const byRoute = Object.fromEntries(report.pages.map((p) => [p.route, p]))
    assert.equal(byRoute['/first/'].boundary, '#sidepages-root')
    assert.equal(byRoute['/second/'].boundary, 'none')
    assert.equal(byRoute['spa-fallback'].reason, 'spa-fallback')
    assert.match(await f.read('dist/first/index.html'), /<style data-assettally>.*red/)
    assert.doesNotMatch(await f.read('dist/second/index.html'), /<script/)
    assert.match(await f.read('dist/second/index.html'), /<style data-assettally>.*#00f/)
    assert.match(await f.read('dist/index.html'), /SPA/)
    assert.equal(report.estimatedRequestDelta, -2)
  })
test('default hydrated SidePages build, audit, switches and output directory', async (t) => {
  const f = await site(t)
  await f.run()
  const html = await f.read('dist/first/index.html')
  assert.match(html, /<style data-assettally>/)
  for (const settings of [{ mode: 'audit' }, { inlineCss: false }, { renderBlocking: false }]) {
    const report = await f.run({ ...settings, report: 'detailed' }, 'other')
    const unchanged = await f.read('other/first/index.html')
    assert.equal(report.applied, 0)
    assert.match(unchanged, /rel="stylesheet"/)
    assert.equal(unchanged.split('<body>')[1], html.split('<body>')[1])
  }
})
test('SidePages without client entry keeps scripts absent', async (t) => {
  const f = await site(t, 'react', 'static', false)
  const report = await f.run({ report: 'detailed' })
  assert.equal(report.applied, 2)
  assert.doesNotMatch(await f.read('dist/first/index.html'), /<script/)
})
test('reachable wrapper alias protects shared modules, examples and unused imports are inert', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put(
    'root.tsx',
    `import {hydrateRoot as boot} from 'react-dom/client';export function start(){boot(document,<img src="/hero.png"/>)}`,
  )
  await f.put('main.tsx', "import {start} from './root'; start()")
  const r = await f.run()
  assert.equal(r.encoded, 0)
  assert.ok(r.staticPages.signals.includes('root.tsx#hydrateRoot:document'))
  assert.equal(r.staticPages.pages[0].boundary, 'document')
  await f.put(
    'main.tsx',
    `import {hydrateRoot as boot} from 'react-dom/client'; /* hydrateRoot() */ window.demo='hydrateRoot()';window.el=<img src="/hero.png"/>`,
  )
  assert.ok((await f.run()).encoded > 0)
})
test('unknown external generator protects Vite phase, optimizes script-free documents after rendering', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('index.html', '<head></head><body><img src="/hero.png"></body>')
  const r = await f.run({ ssg: 'external' })
  assert.equal(r.staticPages.htmlAvailable, false)
  assert.equal(r.encoded, 0)
  const dir = join(f.root, 'dist')
  const write = (name, data) => writeFile(join(dir, name), data)
  const head = '<html><head><link rel="stylesheet" href="/base/a.css"></head>'
  const body = '<body>Snapshot</body></html>'
  await write('a.css', 'p{color:red}')
  await write('index.html', head + body)
  const run = (options = {}) => optimizeStaticPages(dir, { base: '/base/', ...options })
  assert.equal((await run({ mode: 'audit' })).applied, 0)
  assert.equal((await run()).applied, 1)
  const optimized = await f.read('dist/index.html')
  assert.ok(optimized.endsWith(body))
  assert.equal((await run()).applied, 0)
  assert.equal(await f.read('dist/index.html'), optimized)
  for (const extra of [
    '<script src="/boot.js"></script>',
    '<div data-island>',
    '<astro-island>',
    '<meta http-equiv="Content-Security-Policy">',
    '<base href="/">',
    '<style nonce="1"></style>',
  ]) {
    await write('index.html', head.replace('</head>', extra + '</head>') + body)
    assert.equal((await run()).applied, 0, extra)
  }
  for (const attr of ['integrity="x"', 'nonce="1"', 'onload="loaded()"', 'media="print"', 'disabled']) {
    await write('index.html', head.replace('<link', '<link ' + attr) + body)
    assert.equal((await run()).applied, 0, attr)
  }
  await write('index.html', head + body)
  for (const invalid of ['a{background:url(./x.png)}', '@import "/foo.css";', 'p{content:"</style>"}']) {
    await write('a.css', invalid)
    assert.equal((await run()).applied, 0)
  }
  await write('a.css', 'p{color:red}')
  await write('other.html', head + body)
  assert.equal((await run()).applied, 0)
  await write('other.html', '')
  await write('dynamic.js', 'import("./page.js");window.file="/base/a.css"')
  assert.equal((await run()).applied, 0)
  await symlink(f.root, join(dir, 'loop'), 'junction')
  await assert.rejects(run(), /Symlink/)
})
test('a shared dynamic Vue hydration entry protects both HTML roots, even via a Vite alias', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  const pages = ['index.html', 'other.html']
  for (const page of pages)
    await f.put(
      page,
      '<div id="app"><img src="/hero.png"></div><script type="module" src="./main.ts"></script>',
    )
  await f.put('main.ts', "import('@boot').then(x=>x.run())")
  await f.put(
    'boot.ts',
    "import {createSSRApp as start} from 'vue';export function run(){start({}).mount('#app')}",
  )
  const r = await f.run(
    {},
    {
      resolve: { alias: { '@boot': join(f.root, 'boot.ts') } },
      build: { rollupOptions: { input: pages.map((name) => join(f.root, name)) } },
    },
  )
  assert.equal(r.encoded, 0)
  assert.ok(r.staticPages.signals.includes('boot.ts#createSSRApp'))
  assert.equal(r.staticPages.generator, 'unknown')
  assert.equal(r.staticPages.pages.length, 2)
  assert.equal(r.staticPages.applied, 0)
  for (const page of pages) assert.match(await f.read('dist/' + page), /<img src="\/hero.png">/)
})
test('a page preload referencing a private sheet via a relative URL prevents inlining', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const head = '<html><head><link rel="stylesheet" href="/assets/theme.css"></head><body></body></html>'
  await f.put('public/theme.css', 'main{color:red}')
  await f.put('public/index.html', head)
  await f.put('public/other.html', '<head><link rel="preload" as="style" href="./theme.css?v=1"></head>')
  const r = await optimizeStaticPages(join(f.root, 'public'), { base: '/assets/' })
  assert.equal(r.applied, 0)
  assert.equal(r.pages.find((p) => p.file === 'index.html').decisions[0].reason, 'shared-or-preloaded')
  assert.equal(await f.read('public/index.html'), head)
})
test('late virtual hydration cannot silently ship earlier client rewrites', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('main.tsx', `import 'virtual:boot';window.demo=<img src="/hero.png"/>`)
  const virtual = {
    name: 'late-loader',
    resolveId(id) {
      if (id === 'virtual:boot') return '\0boot.js'
    },
    load(id) {
      if (id === '\0boot.js')
        return "import {hydrateRoot as boot} from 'react-dom/client';boot(document,window.view)"
    },
  }
  const run = (opts) =>
    f.run({}, { plugins: [...f.plugins(), assetTally({ report: 'detailed', ...opts }), virtual] })
  await assert.rejects(run({}), /Hydration detected after client changes/)
  assert.equal((await run({ ssg: 'external' })).encoded, 0)
})
test('bad or stale SidePages evidence grants no write permission', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('index.html', '<html><head></head><body>still static</body></html>')
  for (const [version, path] of [
    [2, 'index.html'],
    [1, '../index.html'],
    [1, 'missing.html'],
  ]) {
    const r = await f.run(
      {},
      {
        plugins: [
          assetTally({ report: 'detailed' }),
          {
            name: 'sidepages',
            generateBundle() {
              this.emitFile({
                type: 'asset',
                fileName: 'sidepages.json',
                source: JSON.stringify({
                  version,
                  base: '/',
                  pages: { '/': path },
                  staticScopes: [],
                  spa: null,
                  notFound: null,
                }),
              })
            },
          },
        ],
      },
    )
    assert.equal(r.staticPages.generator, 'unknown')
    assert.equal(r.staticPages.applied, 0)
  }
})
test('native multi-page HTML keeps its normal image optimizations with hydration examples', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  for (const page of ['index.html', 'other.html'])
    await f.put(
      page,
      '<html><body><!-- <script src="/unrelated.js"></script> --><code>hydrateRoot()</code><img src="/hero.png"></body></html>',
    )
  await f.put('unrelated.js', 'hydrateRoot(document,app)')
  const r = await f.run(
    {},
    { build: { rollupOptions: { input: ['index.html', 'other.html'].map((file) => join(f.root, file)) } } },
  )
  assert.equal(r.counts.optimized, 2)
  for (const page of ['index.html', 'other.html']) assert.match(await f.read('dist/' + page), /\.webp/)
})

test('only the current late module is hinted, preserving preloads, lazy routes and explicit switches', async (t) => {
  const f = await site(t)
  const text = Array.from({ length: 6000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join(' ')
  await f.put('lazy.js', 'export default 1')
  await f.put(
    'pages/first.tsx',
    `import React from 'react';export default function Page(){return <main onClick={()=>import('../lazy.js')}>${text}</main>}`,
  )
  const r = await f.run({ report: 'detailed' })
  const current = r.pages.find((p) => p.route === '/first/')
  assert.ok(current.gzipLeadBytes > 14336)
  assert.deepEqual(
    current.decisions.filter((d) => d.to).map((d) => d.to),
    ['/site/' + current.entry],
  )
  const html = await f.read('dist/first/index.html')
  assert.ok(html.includes('<link rel="modulepreload" crossorigin href="/site/' + current.entry + '">'))
  assert.doesNotMatch(await f.read('dist/second/index.html'), /modulepreload/)
  for (const opts of [{ images: { coordinateEntry: false } }, { mode: 'audit' }, { renderBlocking: false }]) {
    await f.run(opts)
    assert.doesNotMatch(await f.read('dist/first/index.html'), /modulepreload/)
  }
  await f.run({}, 'other', { build: { modulePreload: false } })
  assert.doesNotMatch(await f.read('other/first/index.html'), /modulepreload/)
  const declared = {
    name: 'existing-page-hint',
    enforce: 'post',
    generateBundle(_, bundle) {
      if (this.environment.name !== 'client') return
      const asset = bundle['first/index.html']
      const html = Buffer.from(asset.source).toString()
      const entry = html.match(/<script type="module" src="([^"]+)"/)[1]
      asset.source = html.replace(
        '</head>',
        '<link rel="modulepreload" media="print" href="' + entry + '"></head>',
      )
    },
  }
  const report = await f.run({ report: 'detailed' }, 'other', { plugins: [declared] })
  const page = report.pages.find((p) => p.route === '/first/')
  assert.ok(page.decisions.some((d) => d.reason === 'existing-hint'))
  assert.equal((await f.read('other/first/index.html')).match(/modulepreload/g).length, 1)
})
test('atomic external save failures preserve the document and report zero savings', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const name = 'x'.repeat(234) + '.html'
  const original = '<html><head><link rel="stylesheet" href="/a.css"></head><body>Hello</body></html>'
  await f.put('public/a.css', 'p{color:red}')
  await f.put('public/' + name, original)
  const result = await optimizeStaticPages(join(f.root, 'public'))
  assert.equal(result.failed, 1)
  assert.equal(result.applied, 0)
  assert.equal(result.estimatedRequestDelta, 0)
  assert.equal(await f.read('public/' + name), original)
})
