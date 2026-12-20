// Assemble the visual-gated pilot from the three independent capture runs.
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2]),
  pilot = resolve(process.argv[3])
const source = join(root, 'site'),
  dir = join(pilot, 'b')
const load = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'))
const read = (f) => readFileSync(join(source, 'dist', f), 'utf8')
const digest = (s) => createHash('sha256').update(s).digest('hex')
const runs = ['fold', 'fourth', 'guarded']
const versions = runs.map((name) => {
  const report = load(name + (name === 'fold' ? '/visual' : '/review') + '/pixels.json')
  assert.deepEqual(report.issues, [])
  return {
    name,
    results: report.results.filter((s) => s.group === 'q'),
    cost: load(name + '/cost.json').filter((r) => r.group === 'q'),
  }
})
const plan = {},
  summary = []
for (const route of versions[0].cost.map((s) => s.route)) {
  const valid = versions
    .flatMap(({ results, cost, name }) => {
      const measured = results.filter((s) => s.route === route)
      const i = cost.findIndex((c) => c.route === route)
      if (
        i < 0 ||
        ![412, 1440, 390, 1024].every((w) =>
          measured.some((s) => s.width === w && s.pre === 0 && s.post === 0 && s.sameStyles),
        )
      )
        return []
      return [{ name, i, gzip: cost[i].gzipDelta }]
    })
    .sort((a, b) => a.gzip - b.gzip)
  const chosen = valid[0]
  summary.push({ route, choice: chosen?.name || 'unchanged', delta: chosen?.gzip || 0 })
  if (!chosen) continue
  const file = route.slice(1) + 'index.html'
  const html = read(file)
  const split = html.indexOf('</head>')
  const bare =
    html.slice(0, split).replace(/<link rel="modulepreload" crossorigin href="[^"]+">/g, '') +
    html.slice(split)
  const styles = load(chosen.name + '/ranges-' + chosen.i + '.json').map(({ href, critical }) => ({
    href,
    critical,
    hash: digest(read(href)),
  }))
  plan[file] = { html: digest(bare), styles }
}
console.table(summary)
assert.ok(Object.keys(plan).length)
mkdirSync(pilot)
mkdirSync(join(pilot, 'a'))
cpSync(join(source, 'dist'), join(pilot, 'a/dist'), { recursive: true })
const tarball = load('site/package.json').devDependencies.assettally.replace(/^file:\.\.\//, '')
assert.match(tarball, /^assettally-[\d.]+\.tgz$/)
cpSync(join(source, '..', tarball), join(pilot, tarball))
cpSync(source, dir, {
  recursive: true,
  filter: (p) => !['dist', 'node_modules', '.assettally', 'build'].some((f) => p === join(source, f)),
})
writeFileSync(join(dir, 'css-plan.json'), JSON.stringify(plan))
writeFileSync(join(pilot, 'cost.json'), JSON.stringify(summary, null, 2))
cpSync('benchmarks/css-pilot.ts', join(dir, 'css-pilot.ts'))
const config = join(dir, 'vite.config.ts')
const original = readFileSync(config, 'utf8')
const needle = "assetTally({ report: 'detailed' }),"
assert.ok(original.includes(needle))
writeFileSync(
  config,
  "import cssPilot from './css-pilot.ts'\n" +
    original.replace(needle, needle + "\n    command === 'build' && !isSsrBuild && cssPilot(),"),
)
for (const args of [
  ['ci', '--prefer-offline', '--no-audit', '--no-fund'],
  ['run', 'build'],
  ['run', 'check:content'],
  ['run', 'check:performance'],
])
  execFileSync('npm', args, { cwd: dir, stdio: 'inherit' })
for (const { route, choice } of summary) {
  const file = route.slice(1) + 'index.html'
  const expected =
    choice === 'unchanged' ? read(file) : readFileSync(join(root, choice, 'q/dist', file), 'utf8')
  assert.equal(readFileSync(join(dir, 'dist', file), 'utf8'), expected)
}
