import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture } from './fixtures.mjs'
import { lateEntry } from './p24.fixture.mjs'
import { viteShell } from '../dist/shell.js'
import { htmlSites } from '../dist/markup.js'
import { inspectBundle, finish } from '../dist/report.js'
import { configure } from '../dist/config.js'

const app =
  '<!DOCTYPE html><html lang="en"><head>\n<meta charset="UTF-8" /><link rel="icon" type="image/svg+xml" href="/vite.svg" /><title>Page</title><meta name="viewport" content="width=device-width"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>'
test('canonical Vite shell exactly matches a full parse for source and output offsets', () => {
  const built = app
    .replace(/<script.*?<\/script>/, '')
    .replace(
      '</head>',
      '<script type="module" crossorigin src="/nested/a-Bj9x12bF.js"></script>\n<link rel="stylesheet" crossorigin href="/nested/a-Hj9x12bF.css">\n</head>',
    )
  for (const code of [
    app,
    built,
    app.replace(
      '<body>',
      '<body class="theme dark"><script>if (true) {document.body.classList.add("dark")}</script>',
    ),
    built.replace('Page', '你好').replaceAll('\n', '\r\n'),
  ]) {
    assert.ok(viteShell(code))
    assert.deepEqual(htmlSites(code), htmlSites(code + '<!-- force full parse -->'))
  }
})
test('ambiguous documents and real content always use the HTML parser', () => {
  for (const extra of [
    '<!--comment-->',
    '<base href="/foo/">',
    '<meta http-equiv="Content-Security-Policy" content="style-src self">',
    '<template><img src="/x.png"></template>',
    '<link rel="preload" as="image" href="/x.png">',
    '<style>p{color:red}</style>',
    '<script type="importmap">{}</script>',
    '<title>Fish &amp; Chips</title>',
    '<title>' + 'x'.repeat(8300) + '</title>',
  ]) {
    assert.equal(viteShell(app.replace('</head>', extra + '</head>')), undefined, extra.slice(0, 40))
  }
  for (const text of [
    '<script>canvas.width=innerWidth;canvas.height=innerHeight</script>',
    '<img no-assettally src="/hero.png">',
    '<div id="app"></div>',
    '<p>Hello</p>',
    '<noscript>JavaScript</noscript>',
  ]) {
    assert.equal(viteShell(app.replace('<body>', '<body>' + text)), undefined)
  }
  assert.equal(htmlSites(app.replace('</head>', '<base href="/foo/"></head>')).customBase, true)
  assert.equal(htmlSites(app.replace('<body>', '<body><img src="/a.png">')).sites.length, 1)
  assert.equal(viteShell(app.replace('app', 'a\u00a0pp')), undefined)
})
for (const kind of ['react', 'vue', 'html']) {
  test(kind + ' only advances a late single large module and keeps opt-outs intact', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const { entry, source, html, meta, viewport } = await lateEntry(f, kind)
    const run = async (settings = {}, build = {}) =>
      (
        await f.run(settings, {
          base: '/nested/',
          build: { manifest: false, chunkSizeWarningLimit: 1000, ...build },
        })
      ).renderBlocking
    const cold = await run()
    assert.equal(cold.entryDiscovery?.action, 'preload')
    assert.ok(cold.entryDiscovery.leadBytes > 2048)
    assert.ok(cold.entryDiscovery.gzipLeadBytes >= 1536)
    const out = await f.read('dist/index.html')
    assert.equal(out.split('rel="modulepreload"').length, 2)
    assert.ok(out.indexOf(viewport) < out.indexOf('rel="modulepreload"'))
    assert.ok(out.indexOf('rel="modulepreload"') < out.indexOf(meta))
    assert.ok(out.indexOf(meta) < out.indexOf('<script type="module"'))
    assert.equal(out.split(cold.entryDiscovery.script).length, 3)
    assert.equal((await run()).entryDiscovery.action, 'preload')
    assert.equal(await f.read('dist/index.html'), out)
    for (const settings of [
      { images: { coordinateEntry: false } },
      { images: { priority: false } },
      { renderBlocking: false },
      { inlineCss: false },
      { inlineCss: true },
      { mode: 'audit' },
    ]) {
      assert.notEqual((await run(settings)).entryDiscovery?.action, 'preload')
      assert.doesNotMatch(await f.read('dist/index.html'), /rel="modulepreload"/)
    }
    assert.notEqual((await run({}, { modulePreload: false })).entryDiscovery?.action, 'preload')
    assert.notEqual(
      (await run({}, { modulePreload: { resolveDependencies: (_url, deps) => deps } })).entryDiscovery
        ?.action,
      'preload',
    )
    const remaining = 14 * 1024 - cold.inlinedStyle.gzipBytes - cold.entryDependency.documentBytes
    await f.put(
      'index.html',
      html.replace(meta, meta.replace('content="', 'content="' + 'x'.repeat(remaining - 12))),
    )
    assert.equal((await run()).entryDiscovery?.reason, 'response-budget')
    for (const tag of [
      '<meta name="referrer" content="no-referrer">',
      '<script type="importmap">{"imports":{}}</script>',
      viewport,
      '<script>window.boot=true</script>',
      '<link rel="prefetch" href="/future.js">',
    ]) {
      await f.put('index.html', html.replace(meta, meta + tag))
      assert.notEqual((await run()).entryDiscovery?.action, 'preload', tag)
    }
    await f.put(
      'index.html',
      html.replace(meta, '<meta name="description" content="' + 'x'.repeat(3000) + '">'),
    )
    const compressible = await run()
    assert.equal(compressible.entryDiscovery.reason, 'short-transfer')
    assert.equal(compressible.entryDiscovery.action, 'unchanged')
    await f.put('index.html', html.replace(meta, ''))
    assert.equal((await run()).entryDiscovery?.reason, 'already-early')
    await f.put('index.html', html)
    await f.put(entry, source)
    assert.equal((await run()).entryDiscovery, undefined)
  })
}
for (const kind of ['react', 'vue']) {
  test(kind + ' light builds defer mixed text and image font work without losing diagnostics', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await rename(join(f.root, 'public/hero.png'), join(f.root, 'screenshot.png'))
    const vue = kind === 'vue'
    const content =
      '<div><img src="https://example.org/image.jpg" /><p ' +
      (vue ? 'class' : 'className') +
      '="copy">Welcome</p></div>'
    await f.put(
      vue ? 'App.vue' : 'main.tsx',
      vue
        ? '<template>' + content + '</template>'
        : 'import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")!).render(' +
            content +
            ')',
    )
    const rule = '.copy{font-family:Reading,sans-serif}'
    await f.put('bg.css', rule)
    const first = await f.run({ images: {} })
    assert.equal(first.buildTier, 'light')
    assert.equal(first.criticalFont, undefined)
    assert.equal(first.counts.unsupported, 1)
    await f.put('reading.woff2', Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(6900)]))
    await f.put(
      'bg.css',
      '@font-face{font-family:Reading;src:url("./reading.woff2") format("woff2");font-weight:400;font-display:swap}' +
        rule,
    )
    const second = await f.run({ images: {} })
    assert.equal(second.buildTier, 'light')
    assert.equal(second.criticalFont?.family, 'Reading')
    assert.equal(second.counts.unsupported, 1)
    assert.equal(second.encoded, 0)
  })
}

test('summary and silent reporting keep emitted-file checks and do not inspect unrelated chunks', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'nested')
  await mkdir(dir)
  await writeFile(join(dir, 'font.woff2'), 'hello')
  await writeFile(join(dir, 'index.html'), 'abcdef')
  for (const report of [false, 'summary']) {
    const ctx = { options: configure({ report }), config: { root: f.root }, emitted: new Set() }
    const b = inspectBundle(ctx, {
      entry: {
        type: 'chunk',
        code: '',
        isEntry: true,
        get imports() {
          throw Error('unexpected graph walk')
        },
      },
    })
    assert.equal(b.entries.length, 0)
    if (report === false) assert.equal(await finish(ctx, join(dir, 'missing'), b, 0), undefined)
    b.outputs.add('absent.png')
    await assert.rejects(finish(ctx, dir, b, 0), /Missing emitted files/)
    assert.throws(
      () => inspectBundle(ctx, { entry: { type: 'chunk', code: '/.assettally/cache/xx' } }),
      /Unresolved cache URL/,
    )
  }
})
