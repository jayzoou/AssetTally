// Verify every production file against A, including the post-Vite steps.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { parse } from 'parse5'
const dir = resolve(process.argv[2])
const load = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
const site = load('a/dist/sidepages.json')
const report = load('b/.assettally/build.json')
const audit = load('c/.assettally/build.json')
assert.equal(audit.staticPages.applied, 0)
assert.equal(report.staticPages.failed, 0)
assert.equal(report.staticPages.pages.length, Object.keys(site.pages).length)
assert.ok(report.staticPages.applied > 0)
for (const group of ['a', 'b', 'c']) {
  let local = 0,
    hints = 0
  for (const [route, file] of Object.entries(site.pages)) {
    const dist = join(dir, group, 'dist')
    const nodes = [parse(readFileSync(join(dist, file), 'utf8'))]
    const seen = new Set()
    for (const node of nodes) {
      if (node.childNodes) nodes.push(...node.childNodes)
      for (const { name, value } of node.attrs ?? []) {
        if (name !== 'href' && name !== 'src') continue
        const url = new URL(value, 'https://localhost' + route)
        if (url.origin !== 'https://localhost') continue
        const path = decodeURIComponent(url.pathname)
        assert.ok(existsSync(join(dist, path)), route + ' missing ' + path)
        local++
        if (
          node.tagName === 'link' &&
          node.attrs.some((a) => a.name === 'rel' && a.value.includes('preload'))
        ) {
          assert.ok(!seen.has(path), route + ' duplicate ' + path)
          seen.add(path)
          hints++
        }
      }
    }
  }
  console.log(group, local, 'local references checked,', hints, 'preloads')
}
const out = load('a.json')
for (const group of ['b', 'c']) {
  const variant = load(group + '.json')
  assert.deepEqual(Object.keys(variant.files), Object.keys(out.files))
  let records = 0,
    changed = 0
  for (const [file, info] of Object.entries(out.files)) {
    const a = 'a/dist/' + file,
      b = group + '/dist/' + file
    if (file === '.vite/manifest.json') {
      assert.deepEqual(load(a), load(b))
      continue
    }
    if (file.endsWith('article-trace.json')) {
      const record = load(b)
      const page = b.replace('article-trace.json', 'index.html')
      assert.equal(record.page.bytes, readFileSync(join(dir, page)).length)
      records++
      record.page.bytes = load(a).page.bytes
      assert.deepEqual(record, load(a))
    }
    if (info.sha256 === variant.files[file].sha256) continue
    assert.equal(group, 'b', file)
    if (file.endsWith('article-trace.json')) continue
    assert.ok(file.endsWith('index.html'), file)
    const doc = report.staticPages.pages.find((p) => p.file === file)
    const orig = readFileSync(join(dir, a), 'utf8')
    let html = readFileSync(join(dir, b), 'utf8')
    const size = gzipSync(html).length - gzipSync(orig).length
    const preloads = [...html.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g)].map(
      (m) => m[1],
    )
    assert.equal(preloads.length, new Set(preloads).size)
    for (const d of doc.decisions.filter((d) => d.to)) {
      assert.equal(d.action, 'modulepreload')
      assert.ok(preloads.includes(d.to))
      assert.ok(report.entries.find((e) => e.name === doc.entry).staticFiles.includes(d.to.slice(1)))
      assert.ok(existsSync(join(dir, group, 'dist', d.to)))
      html = html.replace('<link rel="modulepreload" crossorigin href="' + d.to + '">', '')
    }
    assert.equal(html, orig, file)
    console.log(doc.route, doc.htmlDelta, size)
    changed++
  }
  for (const file of [
    'knowledge.json',
    ...readdirSync(join(dir, 'a/build/api/server/data/knowledge')).map((f) => 'knowledge/' + f),
  ]) {
    const data = (g) => readFileSync(join(dir, g, 'build/api/server/data', file))
    assert.deepEqual(data('a'), data(group))
  }
  console.log(group, records, 'article records checked,', changed, 'changed pages')
}
