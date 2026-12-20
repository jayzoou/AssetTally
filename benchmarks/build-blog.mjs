// Usage: node benchmarks/build-blog.mjs /path/to/clean-snapshot /path/to/new-results
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, cpSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const source = resolve(process.argv[2]),
  out = resolve(process.argv[3])
mkdirSync(out)
const run = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const packed = JSON.parse(run(['pack', '--pack-destination', out, '--json', '--silent'], process.cwd()))[0]
writeFileSync(join(out, 'package.json.log'), JSON.stringify(packed, null, 2))
const tar = join(out, packed.filename)
const shasum = (data) => createHash('sha256').update(data).digest('hex')
console.log('tar', shasum(readFileSync(tar)))
for (const group of ['a', 'b', 'c']) {
  const dir = join(out, group)
  cpSync(source, dir, {
    recursive: true,
    filter: (path) =>
      !/(?:^|\/)(?:\.git|node_modules|dist|build|\.assettally|playwright-report|test-results|\.env[^/]*|[^/]*\.sqlite[^/]*)(?:\/|$)/.test(
        path,
      ),
  })
  const config = join(dir, 'vite.config.ts')
  const code = readFileSync(config, 'utf8')
  const line = "assetTally({ report: 'detailed' })"
  assert.ok(code.includes(line))
  writeFileSync(
    config,
    code.replace(
      line,
      group === 'a' ? 'false' : group === 'b' ? line : "assetTally({ report: 'detailed', mode: 'audit' })",
    ),
  )
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json')))
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json')))
  assert.equal(lock.packages['node_modules/assettally'].version, pkg.devDependencies.assettally)
  assert.equal(lock.packages[''].devDependencies.assettally, pkg.devDependencies.assettally)
  assert.equal(packed.name, 'assettally')
  const spec = 'file:../' + packed.filename
  pkg.devDependencies.assettally = spec
  lock.packages[''].devDependencies.assettally = spec
  Object.assign(lock.packages['node_modules/assettally'], {
    version: packed.version,
    resolved: spec,
    integrity: packed.integrity,
  })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(lock, null, 2))
  run(['ci', '--prefer-offline', '--no-audit', '--no-fund'], dir)
  assert.equal(
    JSON.parse(readFileSync(join(dir, 'node_modules/assettally/package.json'))).version,
    packed.version,
  )
  assert.equal(
    shasum(readFileSync(join(dir, 'node_modules/assettally/dist/index.js'))),
    shasum(readFileSync('dist/index.js')),
  )
  const start = performance.now()
  const log = run(['run', 'build'], dir)
  const ms = Math.round(performance.now() - start)
  writeFileSync(join(out, group + '.log'), log)
  const dist = join(dir, 'dist'),
    files = {}
  for (const f of readdirSync(dist, { recursive: true }).sort()) {
    const path = join(dist, f)
    if (statSync(path).isFile()) {
      const data = readFileSync(path)
      files[f] = { bytes: data.length, sha256: shasum(data) }
    }
  }
  const bytes = Object.values(files).reduce((n, v) => n + v.bytes, 0)
  writeFileSync(join(out, group + '.json'), JSON.stringify({ ms, bytes, files }, null, 2))
  console.log(group, ms, bytes)
}
