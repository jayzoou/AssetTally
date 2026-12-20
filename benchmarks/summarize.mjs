// Emit compact per-run rows without copying blog content or screenshots.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const dir = resolve(process.argv[2])
const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
const median = (values) => {
  const a = values.toSorted((x, y) => x - y)
  return (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2
}
const span = (values) => {
  const round = (n) => Number(n.toFixed(3))
  const low = Math.min(...values),
    high = Math.max(...values)
  return low === high ? round(low) : round(median(values)) + ' [' + round(low) + '–' + round(high) + ']'
}
function bucket({ requests }) {
  const totals = { html: 0, js: 0, css: 0, image: 0, font: 0, other: 0 }
  for (const { bytes, path } of requests) {
    const key = /(\/|\.html?)$/i.test(path)
      ? 'html'
      : /\.m?js$/i.test(path)
        ? 'js'
        : /\.css$/i.test(path)
          ? 'css'
          : /\.(png|webp|jpe?g|avif|gif|svg)$/i.test(path)
            ? 'image'
            : /\.(woff2?|otf|ttf)$/i.test(path)
              ? 'font'
              : 'other'
    totals[key] += bytes
  }
  return totals
}
function table(name, rows) {
  const keys = Object.keys(rows[0])
  writeFileSync(
    join(dir, name + '.tsv'),
    [keys, ...rows.map((row) => keys.map((k) => row[k]))].map((row) => row.join('\t')).join('\n') + '\n',
  )
}
const cold = [],
  paired = [],
  cache = []
const nav = read('navigation.json')
const policy = read('b/.assettally/build.json').staticPages
function hinted(route) {
  return policy.pages
    .find((p) => p.route === route)
    .decisions.filter((d) => d.to && d.action === 'modulepreload')
    .map((d) => d.to)
}
function starts(route, resources) {
  const urls = hinted(route)
  if (!urls.length) return '-'
  return urls
    .map((url) => {
      const hits = resources.filter((r) => r.path === url)
      assert.equal(hits.length, 1, url + ' expected exactly once')
      return Math.round(hits[0].start ?? hits[0].ms)
    })
    .join('/')
}
for (const group of ['a', 'b', 'c']) {
  const report = read('reports/' + group + '/verify.json')
  console.log(group, report.status)
  for (const page of report.pages) {
    const {
      route,
      viewport: { width },
    } = page
    const key = { group, route, width }
    const rows = page.samples.map(({ before, after, screen, issues }, round) => {
      const blockers = before.renderBlocking.blockers
      return {
        ...key,
        round,
        before: before.bytes,
        after: after.bytes,
        ...bucket(before),
        scrolledImage: after.imageBytes,
        requests: before.requests.length,
        scrolledRequests: after.requests.length,
        blockers: blockers.length,
        cssBlockers: blockers.filter((b) => b.path.endsWith('.css')).length,
        fcp: before.fcp,
        lcp: before.lcp,
        cls: before.cls,
        hintStarts: starts(route, before.requests),
        screen,
        errors: issues.length,
      }
    })
    cold.push(...rows)
    const matches = nav.samples.filter((s) => s.group === group && s.route === route && s.width === width)
    for (const { round, hydration, fcp, lcp, bytes, sent, resources } of matches)
      paired.push({
        ...key,
        round,
        hydration,
        fcp,
        lcp,
        serverBytes: bytes,
        serverRequests: sent.length,
        hintStarts: starts(route, resources),
      })
    const timed = matches.filter((s) => s.round >= 0)
    assert.ok(timed.length >= 3)
    const get = (k) => span(rows.map((s) => s[k]))
    console.log(
      [
        route,
        width,
        ...[
          'before',
          'after',
          'html',
          'js',
          'css',
          'image',
          'font',
          'other',
          'requests',
          'scrolledRequests',
          'cssBlockers',
          'fcp',
          'lcp',
          'cls',
        ].map(get),
        span(timed.map((s) => s.hydration)),
        page.delta?.screenChanged,
        page.comparison?.fcp,
        page.comparison?.lcp,
      ].join(' | '),
    )
  }
}
for (const { group, width, round, spa, requests, bytes, steps } of nav.paths) {
  const css = steps.flatMap((s) => s.sent.map((r) => r.path)).filter((p) => p.endsWith('.css'))
  cache.push({
    group,
    width,
    round,
    spa,
    requests,
    bytes,
    css: css.length,
    duplicateCss: css.length - new Set(css).size,
    steps: steps.map((s) => s.bytes).join('/'),
  })
}
table('cold', cold)
table('paired', paired)
table('cache', cache)
table('build', read('times.json'))
if (existsSync(join(dir, 'additional.json'))) {
  const extra = read('additional.json')
  console.log('additional issues', extra.issues)
  table(
    'additional',
    extra.samples.map(({ group, route, width, round, hydration, fcp, lcp, bytes, sent, resources }) => ({
      group,
      route,
      width,
      round,
      hydration,
      fcp,
      lcp,
      serverBytes: bytes,
      serverRequests: sent.length,
      hintStarts: starts(route, resources),
    })),
  )
}
console.log('issues', nav.issues)
for (const a of paired.filter((p) => p.group === 'a' && p.round === 0)) {
  const series = paired.filter((p) => p.route === a.route && p.width === a.width && p.round >= 0)
  const values = series
    .filter((p) => p.group === 'a')
    .map((p) => series.find((b) => b.group === 'b' && b.round === p.round).hydration - p.hydration)
  console.log(a.route, a.width, span(values), values.filter((v) => v < 0).length + '/' + values.length)
}
