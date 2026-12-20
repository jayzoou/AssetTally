// Reconcile the actual deployment, response bodies, CSSOM, navigation and screenshot evidence.
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { gzipSync } from 'node:zlib'

const root = resolve(process.argv[2]),
  out = resolve(process.argv[3])
mkdirSync(out, { recursive: true })
const raw = (path) => readFileSync(join(root, path))
const read = (path) => raw(path).toString()
const json = (path) => JSON.parse(read(path))
function write(name, rows) {
  const cols = Object.keys(rows[0])
  const table = [cols, ...rows.map((row) => cols.map((c) => row[c] ?? ''))]
  writeFileSync(join(out, name + '.tsv'), table.map((r) => r.join('\t')).join('\n') + '\n')
}
function files(path) {
  return readdirSync(join(root, path), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(join(root, path).length + 1))
    .sort()
}
const summary = [],
  documents = []
const gzipCache = new Map()
function size(g, file) {
  const path = get(g, file)
  if (!gzipCache.has(path)) gzipCache.set(path, gzipSync(raw(path)).length)
  return gzipCache.get(path)
}
const site = json('a/dist/sidepages.json')
const get = (group, f) => group + '/dist/' + f
const pages = Object.entries(site.pages)
const assetFiles = files('a/dist')
const sheets = (html) =>
  [...html.matchAll(/<link [^>]*rel="stylesheet" href="\/(assets\/[\w-]+\.css)">/g)].map((m) => m[1])
const alias = json('i/mapping.json')
const pack = json('g/mapping.json')
const maps = { ...alias.parts, [pack.id]: pack.parts, [json('h/mapping.json').id]: pack.parts }
for (const pair of json('m/mapping.json').pairs)
  maps[pair.href] = [pair.a, pair.b].flatMap((k) => alias.parts[k] ?? [k])
for (const [key, parts] of Object.entries(alias.parts))
  assert.equal(read(get('a', key)).trim(), parts.map((k) => read(get('a', k)).trim()).join(''))
const mapping = json('verified/a/.assettally/build.json').staticPages.cssMapping
assert.ok(mapping.composites.length)
assert.deepEqual(
  Object.fromEntries(mapping.composites.map((c) => [c.file, c.parts.map((p) => p.file)])),
  alias.parts,
)
writeFileSync(join(out, 'mapping.json'), JSON.stringify(mapping, null, 2) + '\n')

function flat(names) {
  return names.flatMap((name) => maps[name] || [name])
}
const unique = (names) => [...new Set(names)]

const stableMarkup = (h) => {
  const head = h
    .slice(0, h.indexOf('</head>'))
    .replace(/<link [^>]*rel="stylesheet" href="\/assets\/[\w-]+\.css">/g, '')
    .replace(/<script type="importmap">[^<]*<\/script>/g, '')
  return (head + h.slice(h.indexOf('</head>'))).replace(
    /((?:href|src)="\/assets\/[^"]+)-[\w-]{8}\.js"/g,
    '$1.js"',
  )
}
const jsNames = new Map()
for (const g of ['a', 'i', 'r', 'w', 'g', 'h', 'f', 'v', 's', 'verified/a']) {
  const names = files(g + '/dist')
  assert.deepEqual(json(get(g, 'sidepages.json')), site)
  let changed = 0,
    orderMismatch = 0
  for (const [route, file] of pages) {
    const original = read(get('a', file)),
      html = read(get(g, file))
    assert.equal(stableMarkup(html), stableMarkup(original), g + ' ' + route)
    const styles = sheets(html)
    assert.ok(styles.length)
    const htmlBytes = size(g, file)
    const css = styles.reduce((n, key) => n + size(g, key), 0)
    const originalBytes = size('a', file) + sheets(original).reduce((n, key) => n + size('a', key), 0)
    documents.push({
      g,
      route,
      html: htmlBytes,
      css,
      delta: htmlBytes + css - originalBytes,
      links: styles.length,
      linkDelta: styles.length - sheets(original).length,
    })
    assert.equal(unique(styles).length, styles.length)
    for (const style of styles) {
      if (style.startsWith('assets/at-'))
        assert.equal(
          read(get(g, style)),
          pack.members.map((f) => read(get('a', f))).join('\n') + (g === 'h' ? '\n' : ''),
        )
    }
    if (flat(sheets(original)).join() !== flat(styles).join()) {
      assert.ok(['g', 'h'].includes(g) && pack.log.find((p) => p.route === route)?.extra.length)
      orderMismatch++
    }
    if (styles.join() !== sheets(original).join()) changed++
    for (const [, url] of html.matchAll(/(?:href|src)="\/(assets\/[^"]+\.(?:css|js))"/g))
      assert.ok(names.includes(decodeURIComponent(url)), g + ' ' + route + ' ' + url)
  }
  for (const file of names) {
    const name = get(g, file)
    if (file.endsWith('article-trace.json')) {
      const a = json(get('a', file)),
        b = json(name)
      assert.equal(b.page.bytes, raw(name.replace('article-trace.json', 'index.html')).length)
      b.page.bytes = a.page.bytes
      assert.deepEqual(b, a)
    }
    if (file.endsWith('.js') || file.endsWith('.css')) {
      const previous = jsNames.get(file)
      if (previous) assert.ok(previous.equals(raw(name)), 'same URL with different bytes: ' + name)
      else jsNames.set(file, raw(name))
    }
    if (g === 'verified/a') {
      if (file === '.vite/manifest.json') assert.deepEqual(json(name), json(get('a', file)))
      else assert.ok(raw(name).equals(raw(get('a', file))), file)
    }
  }
  if (g === 'verified/a') assert.deepEqual(names, assetFiles)
  for (const f of files('a/build/api/server/data'))
    assert.ok(raw('a/build/api/server/data/' + f).equals(raw(g + '/build/api/server/data/' + f)))
  if (['g', 'h'].includes(g)) {
    const map = json(g + '/mapping.json')
    const manifest = json(get(g, '.vite/manifest.json'))
    assert.ok(map.mapped.length)
    for (const f of map.mapped)
      assert.ok(
        Object.values(manifest)
          .find((m) => m.file === f)
          ?.css?.includes(map.id),
      )
    assert.ok(names.some((f) => f.endsWith('.js') && read(get(g, f)).includes(map.id)))
    assert.equal(orderMismatch, 2)
  }
  summary.push({
    g,
    files: names.length,
    bytes: names.reduce((n, f) => n + raw(get(g, f)).length, 0),
    changed,
    orderMismatch,
  })
}
assert.notEqual(pack.id, json('h/mapping.json').id)
console.table(summary)
write('build', summary)
write('documents', documents)
const cold = [],
  pairs = [],
  cache = [],
  visual = []
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b),
    m = sorted.length >> 1
  return values.length % 2 ? sorted[m] : (sorted[m] + sorted[m - 1]) / 2
}
const round = (x) => Math.round(x * 100) / 100
for (const stage of ['cold', 'transfer', 'guarded', 'split']) {
  const d = json(stage + '.json')
  assert.deepEqual(d.issues, [])
  assert.equal(d.samples.length, stage === 'transfer' ? 72 : stage === 'split' ? 48 : 252)
  for (const s of d.samples) {
    const bytes = (ext) => s.sent.filter((r) => r.path.endsWith(ext)).reduce((n, r) => n + r.bytes, 0)
    cold.push({
      stage,
      group: s.group,
      width: s.width,
      route: s.route,
      run: s.round,
      bytes: s.bytes,
      requests: s.sent.length,
      blocking: s.resources.filter((r) => r.blocking === 'blocking' && r.path.endsWith('.css')).length,
      html: bytes('/'),
      js: bytes('.js'),
      css: bytes('.css'),
      fcp: s.fcp,
      lcp: s.lcp,
      hydration: round(s.hydration),
      layout: s.cls,
    })
  }
}
write('visits', cold)
for (const stage of ['cold', 'guarded']) {
  const groupRows = cold.filter((s) => s.stage === stage && s.run >= 0)

  for (const width of [412, 1440])
    for (const route of unique(groupRows.map((s) => s.route)))
      for (const group of stage === 'cold' ? 'ir' : 'fv') {
        const [a, b] = ['a', group].map((g) =>
          groupRows.filter((s) => s.group === g && s.route === route && s.width === width),
        )
        for (const metric of ['fcp', 'lcp', 'hydration']) {
          const xs = a.map((s) => s[metric]),
            ys = b.map((s) => s[metric])
          assert.equal(xs.length, 6)
          assert.equal(ys.length, 6)
          assert.deepEqual(
            a.map((s) => s.run),
            b.map((s) => s.run),
          )
          assert.ok([...xs, ...ys].every(Number.isFinite))
          const delta = ys.map((y, i) => y - xs[i])
          pairs.push({
            stage,
            width,
            route,
            group,
            metric,
            before: round(median(xs)),
            minA: Math.min(...xs),
            maxA: Math.max(...xs),
            after: round(median(ys)),
            minB: Math.min(...ys),
            maxB: Math.max(...ys),
            delta: round(median(delta)),
            min: round(Math.min(...delta)),
            max: round(Math.max(...delta)),
            faster: delta.filter((n) => n < 0).length,
          })
        }
      }
}
write('pairs', pairs)
const paths = json('cache.json')
  .paths.slice(0, 6)
  .map((p) => p.steps.map((s) => s.route).join(' '))
async function pixels(a, b) {
  const raw = (path) => sharp(join(root, path)).removeAlpha().raw().toBuffer()
  const [x, y] = await Promise.all([raw(a), raw(b)])
  assert.equal(x.length, y.length)
  let count = 0
  for (let i = 0; i < x.length; i += 3)
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) count++
  return count
}
for (const [stage, folder] of [
  ['cache', 'shots'],
  ['others', 'others'],
  ['retry', null],
  ['guards', 'guards'],
  ['separate', 'separate'],
]) {
  const file = stage + '.json'

  const d = json(file)
  assert.deepEqual(d.issues, [])
  assert.equal(d.paths.length, ['retry', 'separate'].includes(stage) ? 24 : 36)
  for (const p of d.paths) {
    const key = p.steps.map((s) => s.route).join(' '),
      path = paths.indexOf(key) + 1
    assert.ok(path > 0)
    const control = d.paths.find(
      (c) => c.width === p.width && c.group === 'a' && c.steps.map((s) => s.route).join(' ') === key,
    )
    const urls = new Set(),
      parts = new Set()
    for (const [step, s] of p.steps.entries()) {
      const a = control.steps[step]
      assert.equal(a.title, s.title)
      const sheets = s.sent.filter((r) => r.path.endsWith('.css')).map((r) => r.path.slice(1))
      const duplicateURL = sheets.filter((f) => urls.has(f))
      const repeated = flat(sheets).filter((f) => parts.has(f))
      sheets.forEach((k) => urls.add(k))
      flat(sheets).forEach((k) => parts.add(k))
      const expand = (s) => flat(s.styles.filter((f) => f !== 'inline').map((f) => f.slice(1)))
      const firstOrder = unique(expand(a)).join() === unique(expand(s)).join()
      assert.equal(duplicateURL.length, 0)
      if (p.group !== 'g') assert.ok(firstOrder, stage + ' ' + path + ' ' + s.route)
      if (p.spa && p.group !== 'a') assert.deepEqual(repeated, [])
      const info = {
        stage,
        group: p.group,
        width: p.width,
        path,
        step,
        route: s.route,
        bytes: s.bytes,
        requests: s.sent.length,
        css: sheets.length,
        duplicateURL: duplicateURL.length,
        repeated: repeated.join(','),
        firstOrder: +firstOrder,
        sequence: expand(s).join(','),
      }
      cache.push(info)
      if (folder && p.group !== 'a') {
        const key =
          Number(p.spa) + '-' + p.width + '-' + p.steps[0].route.replaceAll('/', '_') + '-' + step + '.png'
        const diff = await pixels(folder + '/a-' + key, folder + '/' + p.group + '-' + key)
        if (p.group !== 'g') {
          if (!step || !p.spa || path === 4) assert.equal(s.cssDigest, a.cssDigest)
          else assert.equal(a.cssRules - s.cssRules, 52)
        }

        visual.push({
          stage,
          group: p.group,
          width: p.width,
          path,
          step,
          route: s.route,
          cssomSame: +(s.cssDigest === a.cssDigest),
          beforeRules: a.cssRules,
          afterRules: s.cssRules,
          pixels: diff,
        })
      }
    }
  }
}
write('paths', cache)
write('visual', visual)
console.log(
  'nonidentical screenshots',
  visual.filter((s) => s.pixels).map((s) => [s.group, s.path, s.step, s.width, s.pixels]),
)

const recovery = json('resilience.json')
assert.equal(recovery.length, 49)
write(
  'resilience',
  recovery.map(({ group, engine, mode, initial, after, newCSS, issues }) => {
    if (mode === 'normal') {
      assert.deepEqual(issues, [])
      assert.equal(initial.layout, 'flex')
      assert.equal(after.layout, 'flex')
      assert.equal(newCSS.length, group === 'a' ? 3 : 1)
    }
    if (mode === 'cascade') {
      assert.equal(initial.layout, 'grid')
      assert.equal(after.layout, group === 'a' ? 'flex' : 'grid')
    }
    if (mode === 'missing' || mode === 'media') {
      assert.equal(initial.layout, 'block')
      if ('afv'.includes(group)) assert.equal(after.layout, 'flex')
    }
    return {
      group,
      engine,
      mode,
      initial: initial.layout,
      after: after.layout,
      issues: issues.length,
      added: newCSS.length,
      css: newCSS.join(','),
    }
  }),
)

// Recheck a small heading raster difference with both visit orders.
const titles = []
for (const round of [1, 2, 3, 4]) {
  const folder = 'title' + round
  const d = json(folder + '.json')
  assert.deepEqual(d.issues, [])
  assert.equal(d.paths.length, 2)
  const [a, f] = ['a', 'f'].map((group) => d.paths.find((p) => p.group === group).steps[1])
  const cssDifferences = Object.keys(a.heading.computed).filter(
    (key) => a.heading.computed[key] !== f.heading.computed[key],
  )
  const key = '-1-412-_posts_frontend_click-to-screen_-1.png'
  const diff = await pixels(folder + '/a' + key, folder + '/f' + key)
  assert.equal(a.heading.text, f.heading.text)
  titles.push({
    round,
    order: d.paths.map((p) => p.group).join(''),
    route: a.route,
    pixels: diff,
    sameBox: +(JSON.stringify(a.heading.rect) === JSON.stringify(f.heading.rect)),
    checked: Object.keys(a.heading.computed).length,
    different: cssDifferences.join(',') || '-',
  })
}
write('titles', titles)
