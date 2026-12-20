// Local, snapshot-bound assertions. Distinguish negative tests from successful navigations.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2]),
  out = resolve(process.argv[3])
mkdirSync(out, { recursive: true })
const raw = (file) => readFileSync(join(root, file))
const json = (file) => JSON.parse(raw(file + '.json'))
const write = (file, rows) => {
  const cols = Object.keys(rows[0])
  const list = [cols, ...rows.map((row) => cols.map((c) => row[c] ?? '-'))]
  writeFileSync(join(out, file + '.tsv'), list.map((row) => row.join('\t')).join('\n') + '\n')
}
const files = (g) => {
  const dir = join(root, g, 'dist')
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort()
}
const groups = 'afcipwj'
const bytes = (g, f) => raw(g + '/dist/' + f)
const match = (g, h) => {
  assert.deepEqual(files(g), files(h))
  for (const file of files(g)) {
    if (file === '.vite/manifest.json')
      assert.deepEqual(JSON.parse(bytes(g, file)), JSON.parse(bytes(h, file)))
    else assert.ok(bytes(g, file).equals(bytes(h, file)), file)
  }
}
match('native', 'c')
const pages = json('a/dist/sidepages').pages
assert.equal(Object.keys(pages).length, 42)
const summary = [],
  sources = new Map(),
  filesBase = files('a')
for (const group of groups) {
  const plan = group === 'a' ? undefined : json(group + '/replay')
  const assets = files(group)
  assert.deepEqual(json(group + '/dist/sidepages').pages, pages)
  let changed = 0
  for (const [route, file] of Object.entries(pages)) {
    const html = bytes(group, file).toString()
    const base = bytes('a', file).toString()
    const expected = plan?.changed.includes(route)
      ? base.replace('<link rel="stylesheet" href="/' + plan.file + '">', plan.html)
      : base
    const normalize = (text) =>
      group === 'j' ? text.replace(/((?:href|src)="\/assets\/[^"]+)-[\w-]{8}\.js"/g, '$1.js"') : text
    assert.equal(normalize(html), normalize(expected), group + ' ' + route)
    for (const [, url] of html.matchAll(/(?:href|src)="\/(assets\/[^"#]+\.(?:css|js))(?:#ssg)?"/g))
      assert.ok(assets.includes(decodeURIComponent(url)))
    if (normalize(html) !== normalize(base)) changed++
  }
  for (const file of assets) {
    if (/\.(?:js|css)$/.test(file)) {
      const body = bytes(group, file)
      if (sources.has(file)) assert.ok(sources.get(file).equals(body), file)
      else sources.set(file, body)
    }
    if (file.endsWith('article-trace.json')) {
      const trace = JSON.parse(bytes(group, file)),
        a = JSON.parse(bytes('a', file))
      assert.equal(trace.page.bytes, bytes(group, file.replace('article-trace.json', 'index.html')).length)
      trace.page.bytes = a.page.bytes
      assert.deepEqual(trace, a)
    }
  }
  if (group !== 'j') {
    for (const file of files('a').filter((f) => f.endsWith('.js') || f.endsWith('.css')))
      assert.ok(bytes('a', file).equals(bytes(group, file)))
  }
  summary.push({
    group,
    files: assets.length,
    bytes: assets.reduce((n, f) => n + bytes(group, f).length, 0),
    changed,
    added: assets
      .filter((f) => !filesBase.includes(f) && /replay-/.test(f))
      .reduce((n, f) => n + gzipSync(bytes(group, f)).length, 0),
  })
}
write('build', summary)
const paths = [],
  totals = []
for (const [stage, groupList] of [
  ['final-paths', 'afipwj'],
  ['checked-cors', 'ac'],
]) {
  const data = json(stage)
  assert.deepEqual(data.issues, [])
  assert.equal(data.paths.length, 12 * groupList.length)
  const pathsFor = (g, w) => data.paths.filter((p) => p.group === g && p.width === w)
  for (const width of [412, 1440])
    for (const group of groupList) {
      const expected = pathsFor('a', width)
      assert.equal(pathsFor(group, width).length, 6)
      for (const [i, p] of pathsFor(group, width).entries()) {
        const control = expected[i]
        assert.equal(p.steps.length, control.steps.length)
        let css = 0
        for (const [step, s] of p.steps.entries()) {
          const a = control.steps[step]
          assert.equal(s.title, a.title)
          assert.equal(s.route, a.route)
          assert.equal(s.cssRules, a.cssRules)
          assert.equal(s.cssDigest, a.cssDigest)
          const urls = s.sent.filter((x) => x.path.endsWith('.css')).map((x) => x.path)
          css += urls.length
          if (i < 3 && step === 1) {
            const parts = json('c/replay').names
            assert.equal(urls.filter((x) => parts.includes(x.slice(1))).length, group === 'a' ? 2 : 0)
          }
          paths.push({
            stage,
            width,
            group,
            path: i + 1,
            step,
            route: s.route,
            bytes: s.bytes,
            requests: s.sent.length,
            css: urls.length,
            rules: s.cssRules,
            digest: s.cssDigest,
            controlled: +s.controlled,
            loaded: urls.join(',') || '-',
          })
        }
        totals.push({
          stage,
          width,
          group,
          path: i + 1,
          bytes: p.bytes,
          delta: p.bytes - control.bytes,
          requests: p.requests,
          requestDelta: p.requests - control.requests,
          css,
        })
      }
    }
}
write('paths', paths)
write('totals', totals)
const cases = json('matrix')
assert.equal(cases.length, 126)
const matrix = []
for (const sample of cases) {
  const { engine, mode, group, initial, themed, after, final, failure, replayed, issues, newCSS } = sample
  const a = cases.find((x) => x.group === 'a' && x.engine === engine && x.mode === mode)
  const state = after || final
  const cachedFailure = mode === 'cached-error' && 'fcip'.includes(group)
  const drift = failure?.startsWith('Expected values') && after && initial.timeOrigin !== after.timeOrigin
  if (cachedFailure) assert.ok(failure && !after)
  else if (!drift) assert.ok(!failure, failure)
  assert.equal(themed.layout, 'grid')
  if (['normal', 'strict', 'vary', 'vary-mode', 'media', 'worker-block', 'no-store'].includes(mode)) {
    assert.equal(initial.digest, a.initial.digest)
    assert.equal(after.digest, a.after.digest)
    assert.equal(after.layout, 'flex')
  }
  if (mode === 'normal') assert.deepEqual(issues, [])
  if (mode === 'missing') assert.equal(after.layout, 'flex')
  if (mode === 'corrupt') assert.equal(after.layout, 'aw'.includes(group) ? 'flex' : 'grid')
  if (mode === 'strict' && group !== 'j') assert.deepEqual(state.blocked, a.after.blocked)
  if (group === 'c' && ['normal', 'strict', 'vary', 'vary-mode'].includes(mode))
    assert.equal(newCSS.length, 1)
  matrix.push({
    engine,
    mode,
    group,
    initial: initial.layout,
    theme: themed.layout,
    after: after?.layout || 'failed',
    requests: newCSS?.length,
    slices: replayed.length,
    initialRules: initial.count,
    afterRules: after?.count,
    order: +(after?.digest === a.after.digest),
    cssAttr: state.blocked.filter((x) => x[0] === 'style-src-attr').length,
    cssElem: state.blocked.filter((x) => x[0] === 'style-src-elem').length,
    worker: state.blocked.filter((x) => x[0] === 'worker-src').length,
    issues: issues.length,
    clock: state.timeOrigin - initial.timeOrigin,
    outcome: cachedFailure ? 'timeout' : drift ? 'clock-mismatch' : 'complete',
  })
}
write('matrix', matrix)
const d = json('cold')
assert.deepEqual(d.issues, [])
assert.equal(d.samples.length, 280)
const rounds = []
for (const s of d.samples) {
  const a = d.samples.find(
    (x) => x.group === 'a' && x.route === s.route && x.width === s.width && x.round === s.round,
  )
  assert.equal(s.cssDigest, a.cssDigest)
  assert.equal(s.title, a.title)
  const by = (ext) => s.sent.filter((x) => x.path.endsWith(ext)).reduce((n, x) => n + x.bytes, 0)
  rounds.push({
    width: s.width,
    group: s.group,
    route: s.route,
    run: s.round,
    bytes: s.bytes,
    requests: s.sent.length,
    blocking: s.resources.filter((r) => r.path.endsWith('.css') && r.blocking === 'blocking').length,
    html: by('/'),
    css: by('.css'),
    js: by('.js'),
    fcp: s.fcp,
    lcp: s.lcp,
    cls: s.cls,
    hydration: +s.hydration.toFixed(2),
    rules: s.cssRules,
    controlled: +s.controlled,
  })
}
write('visits', rounds)
const stats = []
for (const width of [412, 1440])
  for (const group of groups)
    for (const route of new Set(rounds.map((r) => r.route))) {
      const rows = rounds.filter(
        (r) => r.width === width && r.group === group && r.route === route && r.run >= 0,
      )
      assert.equal(rows.length, 3)
      const stat = { width, group, route }
      for (const k of ['bytes', 'requests', 'blocking', 'fcp', 'lcp', 'cls', 'hydration']) {
        const values = rows.map((r) => r[k]).sort((a, b) => a - b)
        assert.ok(values.every(Number.isFinite))
        stat[k] = values[1]
        stat[k + 'Min'] = values[0]
        stat[k + 'Max'] = values[2]
      }
      stats.push(stat)
    }
write('cold', stats)
console.log(summary, paths.length, matrix.length, rounds.length)

// Extra probes repeat the normal visit with a real document handle, retaining
// the independent timeOrigin equality assertion in the browser check.
const tests = json('extended')
assert.equal(tests.length, 84)
const details = []
for (const r of tests) {
  const { engine, mode, group, initial, after, issues, replayed, validated, newCSS, sameDocument, failure } =
    r
  const a = tests.find((x) => x.engine === engine && x.mode === mode && x.group === 'a')
  const state = after || r.final
  const blocked = mode === 'cached-error' && group === 'c' && engine === 'chromium'
  if (blocked) assert.ok(!after && failure.includes('Timeout'))
  else {
    assert.equal(failure, undefined)
    assert.equal(sameDocument, true)
    assert.equal(after.timeOrigin, initial.timeOrigin)
    if (['normal', 'elements', 'revalidate', 'no-store'].includes(mode)) {
      assert.equal(after.digest, a.after.digest)
      assert.equal(after.layout, 'flex')
      if (group !== 'j' || mode !== 'elements') assert.deepEqual(issues, [])
    }
    if (group === 'c' && mode === 'revalidate') assert.equal(validated.length, 2)
    if (group === 'c' && ['sri-corrupt', 'corrupt'].includes(mode)) assert.equal(after.layout, 'grid')
    if (group === 'w') assert.equal(after.layout, 'flex')
  }
  details.push({
    engine,
    mode,
    group,
    initial: initial.layout,
    theme: r.themed.layout,
    after: after?.layout || 'failed',
    sameDocument: after ? +!!sameDocument : '-',
    requests: newCSS?.length,
    notModified: validated.length,
    slices: replayed.length,
    order: +(after?.digest === a.after.digest),
    violations: state.blocked.length,
    issues: issues.length,
    outcome: blocked ? 'timeout' : 'complete',
  })
}
write('extended', details)
