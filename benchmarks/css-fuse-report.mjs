// Check the final deployment, not just the Vite output.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve, relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2]),
  out = resolve(process.argv[3])
mkdirSync(out, { recursive: true })
const raw = (f) => readFileSync(join(root, f))
const json = (f) => JSON.parse(raw(f + '.json'))
const emit = (name, rows) => {
  const keys = Object.keys(rows[0])
  writeFileSync(
    join(out, name + '.tsv'),
    [keys, ...rows.map((r) => keys.map((k) => r[k] ?? '-'))].map((s) => s.join('\t')).join('\n') + '\n',
  )
}
const files = (g) => {
  const dir = join(root, g, 'dist')
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((i) => i.isFile())
    .map((i) => relative(dir, join(i.parentPath, i.name)))
    .sort()
}
const body = (g, f) => raw(g + '/dist/' + f)
const supplement = process.argv[4] === '--supplement'
const plan = json('v/fuse')
const sri = 'sha384-' + createHash('sha384').update(body('a', plan.file)).digest('base64')
const tag = '<link rel="stylesheet" href="/' + plan.file + '">'
const secure = tag.replace('<link ', '<link crossorigin integrity="' + sri + '" ')
const gateTag = secure.replace('<link ', '<link id="at-' + plan.file.split('-').pop().slice(0, -4) + '" ')
function markup(g, file) {
  const mf = json(g + '/dist/.vite/manifest')
  const html = body(g, file).toString()
  for (const [, url] of html.matchAll(/(?:href|src)="\/(assets\/[^"]+\.(?:css|js))"/g))
    assert.ok(body(g, decodeURIComponent(url)).length)
  return html
    .replace(gateTag, tag)
    .replace(secure, tag)
    .replace(/((?:href|src)="\/)(assets\/[^"]+\.js)"/g, (_, prefix, name) => {
      const item = Object.values(mf).find((v) => v.file === decodeURIComponent(name))
      assert.ok(item, name)
      return prefix + (item.src || item.name) + '"'
    })
}
const groups = 'abdkqlrt',
  site = json('a/dist/sidepages'),
  seen = new Map(),
  build = []
const originalFiles = files('a')
assert.equal(Object.keys(site.pages).length, supplement ? 44 : 42)
for (const g of supplement ? 'anev' : groups + 'nuve') {
  const list = files(g)
  const diff = list.filter((n) => n.endsWith('.js') && !originalFiles.includes(n))
  const hints = json(g + '/.assettally/build').staticPages.applied + (g === 'a' ? 0 : json(g + '/fuse').hints)
  assert.equal(hints, supplement ? 27 : 26)
  assert.equal(list.length, originalFiles.length)
  assert.deepEqual(json(g + '/dist/sidepages'), site)
  let protectedLinks = 0
  for (const file of Object.values(site.pages)) {
    const html = body(g, file).toString()
    if (html.includes('ve'.includes(g) ? gateTag : secure)) protectedLinks++
    assert.equal(markup(g, file), markup('a', file), g + ' ' + file)
  }
  assert.equal(protectedLinks, 'rtuve'.includes(g) ? 30 : 0)
  for (const file of list) {
    if (file.endsWith('article-trace.json')) {
      const a = JSON.parse(body('a', file)),
        b = JSON.parse(body(g, file))
      assert.equal(b.page.bytes, body(g, file.replace('article-trace.json', 'index.html')).length)
      b.page.bytes = a.page.bytes
      assert.deepEqual(b, a)
    }
    if (file.endsWith('.css')) assert.ok(body('a', file).equals(body(g, file)), file)
    if (file.endsWith('.js')) {
      const js = body(g, file)
      if (seen.has(file)) assert.ok(js.equals(seen.get(file)), 'different JS at ' + file)
      else seen.set(file, js)
    }
  }
  build.push({
    g,
    files: list.length,
    bytes: list.reduce((s, f) => s + body(g, f).length, 0),
    changedJS: diff.length,
    hints,
    protectedLinks,
  })
}
if (!supplement) {
  assert.deepEqual(files('public/v'), files('v'))
  for (const file of files('v')) {
    if (file === '.vite/manifest.json')
      assert.deepEqual(json('public/v/dist/.vite/manifest'), json('v/dist/.vite/manifest'))
    else assert.ok(body('public/v', file).equals(body('v', file)), file)
  }
}
emit('build', build)
const visits = [],
  timings = []
const median = (xs) => {
  const v = xs.toSorted((a, b) => a - b)
  return +(0.5 * (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)])).toFixed(2)
}
for (const [stage, n] of supplement
  ? [['site', 176]]
  : [
      ['cold', 150],
      ['transfer', 120],
      ['site', 126],
      ['update-site', 126],
      ['gated-site', 126],
      ['update', 200],
    ]) {
  const d = json(stage)
  assert.equal(d.samples.length, n)
  assert.deepEqual(d.issues, [])
  for (const s of d.samples) {
    const a = d.samples.find(
      (x) => x.group === 'a' && x.width === s.width && x.route === s.route && x.round === s.round,
    )
    const count = (r) =>
      r.resources.filter((t) => t.blocking === 'blocking' && t.path.endsWith('.css')).length
    const sizes = (s, ext) => s.sent.filter((t) => t.path.endsWith(ext)).reduce((n, r) => n + r.bytes, 0)
    assert.equal(s.controlled, false)
    assert.equal(s.cssDigest, a.cssDigest)
    assert.equal(s.title, a.title)
    assert.equal(s.sent.length, a.sent.length)
    assert.equal(count(s), count(a))
    assert.equal(sizes(s, '.css'), sizes(a, '.css'))
    visits.push({
      stage,
      width: s.width,
      group: s.group,
      route: s.route,
      round: s.round,
      bytes: s.bytes,
      delta: s.bytes - a.bytes,
      requests: s.sent.length,
      blocking: count(s),
      html: sizes(s, '/'),
      js: sizes(s, '.js'),
      css: sizes(s, '.css'),
      rules: s.cssRules,
      fcp: s.fcp,
      lcp: s.lcp,
      cls: s.cls,
      hydration: +s.hydration.toFixed(2),
    })
  }
}
emit('visits', visits)
if (!supplement) {
  for (const [stage, ids] of supplement
    ? [['paths', 'av']]
    : [
        ['cold', 'akt'],
        ['update', 'anuv'],
      ])
    for (const width of [412, 1440])
      for (const group of ids)
        for (const route of new Set(visits.filter((r) => r.stage === stage).map((r) => r.route))) {
          const rows = visits.filter(
            (r) =>
              r.stage === stage &&
              r.width === width &&
              r.group === group &&
              r.round >= 0 &&
              r.route === route,
          )
          assert.equal(rows.length, 4)
          const entry = { stage, width, group, route }
          for (const field of ['bytes', 'requests', 'blocking', 'fcp', 'lcp', 'hydration', 'cls']) {
            const ns = rows.map((s) => s[field])
            assert.ok(ns.every(Number.isFinite))
            entry[field] = median(ns)
            entry[field + 'Min'] = Math.min(...ns)
            entry[field + 'Max'] = Math.max(...ns)
          }
          timings.push(entry)
        }
  emit('cold', timings)
  const checks = []
  for (const name of ['pilot', 'matrix', 'gate', 'early']) {
    const cases = json(name)
    assert.equal(cases.length, name === 'pilot' ? 36 : name === 'early' ? 27 : 78)
    for (const r of cases) {
      const { group, mode, engine, initial, themed, after, failure, final, newCSS, issues, validated } = r
      const a = cases.find((x) => x.mode === mode && x.engine === engine && x.group === 'a')
      const failed = (mode === 'replay-fail' && group === 't') || (mode === 'early-fail' && group === 'u')
      const state = after || final
      if (failed) assert.ok(!after && failure.includes('Timeout'))
      else {
        assert.equal(failure, undefined)
        assert.equal(r.sameDocument, true)
        assert.equal(themed.layout, 'grid')
        if (!['corrupt', 'replay-corrupt'].includes(mode)) {
          assert.equal(a.after.digest, after.digest)
          assert.equal(after.layout, 'flex')
        }
        if (group === 'v') {
          assert.equal(after.layout, 'flex')
          assert.equal(after.controlled, false)
          if (name === 'early') assert.equal(newCSS.length, 3)
          if (mode !== 'corrupt') assert.equal(after.digest, a.after.digest)
          if (['replay-fail', 'replay-corrupt'].includes(mode)) {
            assert.equal(newCSS.length, 4)
            assert.deepEqual(newCSS.slice(1).sort(), [...a.newCSS].sort())
          }
        }
        if (group === 't' && mode === 'corrupt') assert.equal(after.layout, 'flex')
        if (group === 't' && mode === 'replay-corrupt') assert.equal(after.layout, 'grid')
        if ('tv'.includes(group) && ['normal', 'strict', 'elements', 'vary', 'vary-mode'].includes(mode))
          assert.equal(newCSS.length, 1)
        if (mode === 'normal' || mode === 'elements') assert.deepEqual(issues, [])
        if (mode === 'strict') assert.deepEqual(a.after.blocked, after.blocked)
      }
      checks.push({
        name,
        engine,
        mode,
        group,
        start: initial.layout,
        theme: themed.layout,
        after: after?.layout || 'timeout',
        sameRules: +(a.after.digest === after?.digest),
        sameDocument: r.sameDocument,
        css: newCSS?.length,
        validated: validated.length,
        violations: state.blocked.length,
        issues: issues.length,
        requested: newCSS?.join(','),
      })
    }
  }
  emit('faults', checks)
}
const steps = [],
  totals = []
for (const [stage, ids] of supplement
  ? [['paths', 'av']]
  : [
      ['paths', groups],
      ['update-paths', 'anu'],
      ['gated-paths', 'aev'],
    ]) {
  const paths = json(stage)
  assert.deepEqual(paths.issues, [])
  assert.equal(paths.paths.length, 12 * ids.length)
  for (const width of [412, 1440])
    for (const group of ids) {
      const get = (g) => paths.paths.filter((x) => x.group === g && x.width === width)
      assert.equal(get(group).length, 6)
      for (const [n, p] of get(group).entries()) {
        const a = get('a')[n]
        assert.equal(a.steps.length, p.steps.length)
        for (const [i, s] of p.steps.entries()) {
          const original = a.steps[i]
          assert.equal(s.title, original.title)
          assert.equal(s.cssDigest, original.cssDigest, group + ' ' + n + ' ' + s.route)
          assert.equal(s.cssRules, original.cssRules)
          assert.equal(s.controlled, false)
          const css = s.sent.filter((x) => x.path.endsWith('.css'))
          const copies = s.styles.filter((x) => x.endsWith('#again'))
          const replay = 'dqrtuve'.includes(group) && n < 3 && i > 0
          assert.equal(copies.length, replay ? 1 : 0)
          if (replay && i === 1) {
            const parts = original.sent.filter((t) => plan.names.includes(t.path.slice(1)))
            assert.equal(parts.length, 2)
            assert.equal(
              parts.reduce((n, t) => n + t.bytes, 0),
              2320,
            )
            assert.equal(original.sent.length - s.sent.length, 2)
          }
          if (replay)
            assert.equal(css.filter((x) => [...plan.names, plan.file].includes(x.path.slice(1))).length, 0)
          steps.push({
            stage,
            width,
            group,
            path: n + 1,
            step: i,
            route: s.route,
            bytes: s.bytes,
            requests: s.sent.length,
            css: css.length,
            replayed: copies.length,
            rules: s.cssRules,
            digest: s.cssDigest,
            requested: css.map((x) => x.path).join(',') || '-',
          })
        }
        totals.push({
          stage,
          width,
          group,
          path: n + 1,
          bytes: p.bytes,
          requests: p.requests,
          delta: p.bytes - a.bytes,
          requestsDelta: p.requests - a.requests,
        })
      }
    }
}
emit('paths', steps)
emit('totals', totals)
if (!supplement) {
  const clicks = []
  for (const stage of ['latency', 'bypass', 'clean', 'clean-no']) {
    const data = json(stage)
    assert.deepEqual(data.issues, [])
    assert.equal(data.paths.length, stage.startsWith('clean') ? 32 : 24)
    for (const p of data.paths) {
      const { group, width, round } = p
      const a = data.paths.find((v) => v.group === 'a' && v.width === width && v.round === round)
      for (const [i, s] of p.steps.entries()) {
        assert.equal(s.cssDigest, a.steps[i].cssDigest)
        assert.equal(s.title, a.steps[i].title)
        assert.equal(s.controlled, false)
      }
      const s = p.steps[1]
      const css = s.sent.filter((r) => r.path.endsWith('.css'))
      assert.equal(css.length, 'an'.includes(group) ? 3 : ['latency', 'clean'].includes(stage) ? 1 : 2)
      clicks.push({
        stage,
        width,
        group,
        round,
        toTitle: +s.toTitle.toFixed(2),
        toFrame: +s.toFrame.toFixed(2),
        bytes: s.bytes,
        requests: s.sent.length,
        css: css.length,
        cssBytes: css.reduce((n, r) => n + r.bytes, 0),
      })
    }
  }
  emit('clicks', clicks)
  const navTimes = []
  for (const stage of new Set(clicks.map((c) => c.stage))) {
    for (const width of [412, 1440]) {
      for (const group of new Set(clicks.filter((c) => c.stage === stage).map((c) => c.group))) {
        const samples = clicks.filter((c) => c.stage === stage && c.width === width && c.group === group)
        assert.deepEqual(
          samples.map((c) => c.round),
          [0, 1, 2, 3],
        )
        const row = { stage, width, group }
        for (const field of ['toTitle', 'toFrame', 'bytes', 'requests', 'css', 'cssBytes']) {
          const ns = samples.map((c) => c[field])
          assert.ok(ns.every(Number.isFinite))
          row[field] = median(ns)
          row[field + 'Min'] = Math.min(...ns)
          row[field + 'Max'] = Math.max(...ns)
        }
        navTimes.push(row)
      }
    }
  }
  emit('navigation', navTimes)
  const upgrade = json('upgrade')
  assert.equal(upgrade.paths.length, 20)
  assert.deepEqual(upgrade.issues, [])
  emit(
    'upgrade',
    upgrade.paths.map(({ group, steps: [first, next] }) => {
      assert.equal(first.cssDigest, next.cssDigest)
      assert.equal(first.title, next.title)
      assert.equal(next.sent.filter((r) => r.path.endsWith('.css')).length, 0)
      return {
        group,
        route: first.route,
        cold: first.bytes,
        repeat: next.bytes,
        requests: next.sent.length,
        js: next.sent.filter((r) => r.path.endsWith('.js')).reduce((n, r) => n + r.bytes, 0),
      }
    }),
  )
}
console.log(build, visits.length, steps.length)
