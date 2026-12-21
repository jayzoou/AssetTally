import assert from 'node:assert/strict'
import { readFileSync as read, readdirSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { parse } from 'parse5'
const json = (p) => JSON.parse(read(p))
const { base, pages, notFound } = json('dist/sidepages.json')
const release = json('../package.json').version
const { version, projects } = json('data/bench.json')
assert.equal(json('package.json').devDependencies.assettally, version)
assert.equal(projects.length, 21)
assert.equal(new Set(projects.map((p) => p.repo)).size, 21)
assert.equal(Object.keys(pages).length, 2 * (projects.length + 3))
const raw = (file) => read('dist/' + file, 'utf8')
const sitemap = raw('sitemap.xml')
const allFiles = readdirSync('dist', { recursive: true })
assert.ok(!allFiles.some((f) => /\.(m?js|map|png)$/.test(f)))
const ids = new Map(),
  links = []
let max = 0
const files = [...Object.entries(pages), ['/404.html', notFound]]
for (const [route, file] of files) {
  const html = raw(file)
  const zh = route.startsWith('/zh/')
  if (route === '/' || route === '/zh/') {
    assert(html.includes('https://www.npmjs.com/package/assettally/v/' + release), file)
    assert(html.includes('v' + release), file)
  }
  if (route === '/docs/' || route === '/zh/docs/') {
    assert(html.includes('optimizeStaticPages()') && html.includes('inlineCss'), file)
    const overview = read(zh ? '../docs/zh-CN/README.md' : '../README.md', 'utf8')
    for (const name of [
      'configuration',
      'images',
      'first-paint',
      'static-sites',
      'verification',
      'build-internals',
    ]) {
      const path = `docs/${zh ? 'zh-CN' : 'en'}/${name}.md`
      const url = 'https://github.com/jayzoou/AssetTally/blob/main/' + path
      assert(html.includes(`href="${url}"`), file + ' missing ' + path)
      assert(overview.includes(`](${url})`), 'README missing ' + path)
      assert(existsSync('../' + path), path)
    }
  }
  assert(html.includes('<html lang="' + (zh ? 'zh-CN' : 'en') + '">'), file)
  assert.match(html, /<title>[^<]+ · AssetTally<\/title>/)
  assert.match(html, /<meta name="description" content="[^"]+"/)
  assert(!/\/private\/|\/Users\/|file:\/\/|localhost|127\.0\.0\.1|<script|\son\w+=/i.test(html), file)
  if (file !== notFound) {
    const routeUrl = base + route.slice(1)
    assert(sitemap.includes(routeUrl + '</loc>'), route)
    assert.equal((html.match(/hreflang=/g) || []).length, 3)
    assert(html.includes('rel="canonical"'))
    const alt = zh ? route.slice(3) : '/zh' + route
    assert(html.includes('class="language" href="' + base + alt.slice(1) + '"'), file)
  }
  const anchors = new Set()
  ids.set(file, anchors)
  const requests = new Set()
  function walk(node) {
    const attrs = Object.fromEntries((node.attrs || []).map((a) => [a.name, a.value]))
    if (attrs.id) {
      assert(!anchors.has(attrs.id), file + ' duplicate ' + attrs.id)
      anchors.add(attrs.id)
    }
    const dest = attrs.href ?? attrs.src
    if (dest) {
      if (!dest.startsWith('https://')) {
        const url = new URL(dest, 'https://example.org' + base + route.slice(1))
        assert(url.pathname.startsWith(base), dest)
        const target = url.pathname.slice(base.length) + (url.pathname.endsWith('/') ? 'index.html' : '')
        assert.ok(existsSync('dist/' + target), file + ' missing ' + target)
        if (url.hash) links.push([target, url.hash.slice(1)])
        if (node.tagName !== 'a') requests.add(target)
      } else assert(node.tagName === 'a' || ['alternate', 'canonical'].includes(attrs.rel))
    }
    for (const n of node.childNodes ?? []) walk(n)
  }
  walk(parse(html))
  let bytes = gzipSync(html).length
  for (const f of requests) bytes += f.endsWith('.woff2') ? read('dist/' + f).length : gzipSync(raw(f)).length
  for (const f of allFiles.filter((n) => n.endsWith('.woff2') && !requests.has(n)))
    bytes += read('dist/' + f).length
  assert(bytes < 48 * 1024, file + ' initial budget ' + bytes)
  max = Math.max(max, bytes)
}
for (const [file, id] of links) assert(ids.get(file)?.has(id), file + ' missing #' + id)
const offline = raw('hoobank.html')
assert(offline.includes('Content-Security-Policy') && offline.includes('data:image/'))
assert(!/<script|\/Users\/|\/private\/|file:\/\/|localhost|(?:src|href)=["']https?:/i.test(offline))
let readings = 0,
  controls = 0
for (const p of projects) {
  assert.match(p.sha, /^[0-9a-f]{40}$/)
  assert.equal(p.views.length, 2)
  for (const view of [...p.views, ...(p.control ? [p.control] : [])]) {
    for (const side of [view.before, view.after]) {
      if (view === p.control) controls += side.samples.length
      else readings += side.samples.length
      for (const [key, n] of Object.entries(side.metrics)) {
        const values = side.samples.map((r) => r[key]).sort((a, b) => a - b)
        assert.equal(n, values[Math.floor(values.length / 2)], p.slug + ' ' + key)
      }
      if (p.status === 'passed')
        assert(side.observed && side.blocked.length === 0 && side.issues.length === 0 && view.comparison)
    }
  }
  for (const lang of ['/', '/zh/']) {
    const html = raw(pages[lang + 'reports/' + p.slug + '/'])
    assert.ok(html.includes(p.sha))
    assert.equal(html.split('</fieldset>')[0].includes('class="delta"'), p.status === 'passed', p.slug)
    assert.equal(html.includes('id="controlled"'), !!p.control)
    if (p.control) assert.ok(p.control.before.observed && p.control.after.observed && p.control.comparison)
    for (const view of p.views)
      for (const data of [view.before, view.after])
        assert(html.includes(data.metrics.bytes.toLocaleString('en-US') + ' B'), p.slug)
  }
}
assert.equal(readings, 260)
assert.equal(controls, 24)
assert.equal(projects.find((p) => p.slug === 'hoobank').status, 'passed')
console.log(
  'Verified',
  files.length,
  'routes, both languages, links, zero JS,',
  readings,
  'observations,',
  controls,
  'controlled readings and',
  max,
  'B max initial compressed assets',
)
