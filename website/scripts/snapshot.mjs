// Reduce a completed local suite to public metrics. No raw URLs, DOM, or traces.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const root = process.argv[2]
assert(root, 'Expected the benchmark directory')
const json = (file) => JSON.parse(readFileSync(resolve(root, file), 'utf8'))
const names = {
  bank: ['hoobank', 'HooBank'],
  ra4: ['portfolio-v2', 'Portfolio V2'],
  ra3: ['charan', 'Charan Portfolio'],
  ha3: ['restaurant', 'Restaurant'],
  h7: ['landing-page', 'Landing Page'],
  r1: ['shadcn', 'Shadcn Landing'],
  r8: ['react-tailwind', 'React Tailwind'],
  r9: ['tailwind-template', 'Tailwind Template'],
  ra6: ['react-portfolio', 'React Portfolio'],
  v3: ['halex', 'Halex Portfolio'],
  v4: ['vuefolio', 'Vuefolio'],
  v5: ['hero-header', 'Hero Header'],
  v8: ['cruip', 'Cruip'],
  va1: ['foxy', 'Foxy'],
  v10: ['sakai', 'Sakai'],
  ha1: ['play', 'Play Bootstrap'],
  ha2: ['appsite', 'Appsite'],
  ha4: ['discord', 'Discord Bot'],
  ha5: ['agency', 'Agency'],
  h6: ['freelancer', 'Freelancer'],
  h8: ['grayscale', 'Grayscale'],
}
const unique = (a) => [...new Set(a)]
const input = json('sites.json')
const builds = process.argv[3] ?? root
const ref = json('results/bank/vite/verify.json').environment
const pick = ({ bytes, imageBytes, afterBytes, fcp, lcp, cls }) => ({
  bytes,
  imageBytes,
  afterBytes,
  fcp,
  lcp,
  cls,
})
const projects = input.map(({ key, repo, kind, sha, framework, base, readySelector, spa }) => {
  const [slug, name] = names[key]
  const read = (mode) => json('results/' + key + '/' + mode + '/verify.json')
  const a = read('vite'),
    b = read('at')
  for (const r of [a, b]) {
    assert.equal(r.environment.browser, ref.browser)
    assert.deepEqual(r.environment.mobile, ref.mobile)
    assert.deepEqual(r.environment.viewports, ref.viewports)
    assert.equal(r.pages.length, 2)
    assert.equal(r.environment.simulation, undefined)
  }
  assert.deepEqual(a.environment, b.environment)
  const build = (mode) => {
    const [first, next] = [0, 1].map((i) => {
      const file = 'results/' + key + '-' + mode + '-' + i + '.json'
      const run = JSON.parse(readFileSync(resolve(builds, file), 'utf8'))
      assert.equal(run.bytes, json(file).bytes)
      return run
    })
    return { cold: first.ms, warm: next.ms, size: next.bytes }
  }
  const summarize = (p) => ({
    metrics: pick(p.metrics),
    level: p.reliability.level,
    observed: p.observed,
    reasons: unique(p.reasons),
    issues: unique(p.issues),
    blocked: unique(p.samples.flatMap((s) => s.blocked)),
    samples: p.samples.map((s) => ({
      ...pick(s.before),
      afterBytes: s.after.bytes,
      element: s.before.element ?? null,
    })),
  })
  const pair = (before, p) => {
    assert.deepEqual(before.viewport, p.viewport)
    assert.equal(before.samples.length, p.samples.length)
    assert.equal(p.samples.length, key === 'bank' ? 5 : 3)
    return {
      viewport: p.viewport,
      before: summarize(before),
      after: summarize(p),
      comparison: p.comparison ?? null,
      layoutChanged: p.delta?.layoutChanged ?? null,
    }
  }
  const views = b.pages.map((p, i) => pair(a.pages[i], p))
  let control = null
  if (['ha3', 'v10', 'va1', 'ra6'].includes(key)) {
    const [x, y] = ['vite', 'at'].map((m) =>
      JSON.parse(readFileSync(resolve(builds, 'controls', key, m, 'verify.json'))),
    )
    assert.deepEqual(x.environment, y.environment)
    assert(x.environment.simulation && x.environment.browser === ref.browser)
    assert.deepEqual(x.environment.mobile, ref.mobile)
    assert.equal(x.status, 'passed')
    assert.equal(y.status, 'passed')
    assert(y.pages[0].comparison)
    control = pair(x.pages[0], y.pages[0])
  }
  const status = [a, b].some((r) => r.status === 'failed')
    ? 'failed'
    : views.every((v) => v.comparison) && a.status === 'passed' && b.status === 'passed'
      ? 'passed'
      : 'inconclusive'
  return {
    slug,
    name,
    repo,
    kind,
    sha,
    framework,
    base,
    readySelector,
    spa,
    route: a.pages[0].route,
    status,
    beforeStatus: a.status,
    afterStatus: b.status,
    before: build('vite'),
    after: build('at'),
    views,
    control,
  }
})
assert.equal(projects.length, 21)
assert.equal(json('node_modules/assettally/package.json').version, '0.1.0')
const text = JSON.stringify(
  { version: '0.1.0', vite: '8.4.4', browser: ref.browser, network: ref.mobile, projects },
  null,
  2,
)
assert(!/\/Users\/|\/private\/|127\.0\.0\.1|https?:|file:/i.test(text))
writeFileSync('data/bench.json', text + '\n')
const preview = readFileSync(resolve(root, 'results/bank/at/report.html'), 'utf8')
assert(
  !/\/Users\/|\/private\/|127\.0\.0\.1|localhost|file:|<script|\son\w+=|(?:src|href)=["']https?:/i.test(
    preview,
  ),
)
writeFileSync('public/hoobank.html', preview.replace(/[ \t]+$/gm, ''))
console.table(projects.map((p) => ({ slug: p.slug, status: p.status })))
