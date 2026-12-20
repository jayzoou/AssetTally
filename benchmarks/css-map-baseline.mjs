// Supply a fresh output root and a local source snapshot. Never write in the blog checkout.
import { readFileSync, writeFileSync, cpSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const [root, snapshot, history] = process.argv.slice(2).map((s) => resolve(s))
mkdirSync(root)
cpSync(snapshot, join(root, 'base'), { recursive: true })
cpSync(join(history, '.git'), join(root, 'history/.git'), { recursive: true })
const dir = join(root, 'a')
cpSync(snapshot, dir, { recursive: true })
cpSync(join(history, '.git'), join(dir, '.git'), { recursive: true })
const pack = JSON.parse(
  execFileSync('npm', ['pack', '--silent', '--json', '--pack-destination', root], { encoding: 'utf8' }),
)[0]
console.log(pack.filename, pack.integrity)
const spec = 'file:../' + pack.filename
const load = (f) => JSON.parse(readFileSync(join(dir, f)))
const save = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value, null, 2))
const pkg = load('package.json'),
  lock = load('package-lock.json')
assert.equal(lock.packages['node_modules/assettally'].version, pkg.devDependencies.assettally)
assert.equal(lock.packages[''].devDependencies.assettally, pkg.devDependencies.assettally)
assert.equal(pack.name, 'assettally')
pkg.devDependencies.assettally = spec
lock.packages[''].devDependencies.assettally = spec
Object.assign(lock.packages['node_modules/assettally'], {
  version: pack.version,
  resolved: spec,
  integrity: pack.integrity,
})
save('package.json', pkg)
save('package-lock.json', lock)
if (!process.env.NO_PROBE) {
  cpSync('benchmarks/css-map-probe.mjs', join(dir, 'css-probe.mjs'))
  const config = join(dir, 'vite.config.ts')
  const s = readFileSync(config, 'utf8')
  const needle = "assetTally({ report: 'detailed' }),"
  assert.ok(s.includes(needle))
  writeFileSync(
    config,
    "import {probe} from './css-probe.mjs'\n" +
      s.replace(needle, needle + "\n    command === 'build' && !isSsrBuild && probe(),"),
  )
}
const run = (...args) => execFileSync('npm', args, { cwd: dir, stdio: 'inherit' })
run('ci', '--prefer-offline', '--no-audit', '--no-fund')
assert.equal(
  JSON.parse(readFileSync(join(dir, 'node_modules/assettally/package.json'))).version,
  pack.version,
)
const start = performance.now()
run('run', 'build')
writeFileSync(join(root, 'a-time.txt'), String(Math.round(performance.now() - start)))
run('run', 'check:content')
run('run', 'check:performance')
