// Run from website/ with the trusted, Vite-adapted P43 fixtures.
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  readdirSync,
  statSync,
  renameSync,
  symlinkSync,
  cpSync,
  existsSync,
} from 'node:fs'
import { resolve, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const [source, workspace] = process.argv.slice(2)
assert(source && workspace, 'Expected a fixture directory and a NEW scratch directory')
const root = resolve(source),
  dir = resolve(workspace),
  modules = resolve('node_modules')
const vite = resolve(modules, 'vite/bin/vite.js')
const list = JSON.parse(read(resolve(root, 'sites.json')))
assert.equal(list.length, 21)
assert.equal(JSON.parse(read(resolve(modules, 'vite/package.json'))).version, '8.4.4')
mkdirSync(dir)
process.chdir(dir)
for (const p of ['results', 'out', 'logs', 'home', 'node_modules']) mkdirSync(p)
write('sites.json', JSON.stringify(list))
const link = (a, b) => symlinkSync(a, b, statSync(a).isDirectory() ? 'junction' : 'file')
link(resolve(modules, 'assettally'), 'node_modules/assettally')
function measure(root) {
  const hash = createHash('sha256')
  let bytes = 0
  for (const f of readdirSync(root, { recursive: true }).sort()) {
    const path = resolve(root, f)
    if (!statSync(path).isFile()) continue
    const content = read(path)
    bytes += content.length
    hash.update(f).update(content)
  }
  return { bytes, digest: hash.digest('hex') }
}
for (const [index, { key: k }] of list.entries()) {
  assert.match(k, /^[a-z0-9]+$/)
  const site = resolve(root, k)
  cpSync(site, k, {
    recursive: true,
    filter: (p) => !/^([.]git|node_modules|dist|[.]assettally|[.]work-.*)$/.test(basename(p)),
  })
  mkdirSync(k + '/node_modules')
  for (const n of readdirSync(site + '/node_modules'))
    if (!n.startsWith('.') && !['assettally', 'vite'].includes(n))
      link(resolve(site, 'node_modules', n), k + '/node_modules/' + n)
  link(resolve(modules, 'vite'), k + '/node_modules/vite')
  for (let i = 0; i < 2; i++)
    for (const mode of (index + i) % 2 ? ['at', 'vite'] : ['vite', 'at']) {
      const name = k + '-' + mode + '-' + i
      const cfg = read(k + '/run-' + (mode === 'at' ? 'p8' : 'vite') + '.ts', 'utf8')
        .replace('../../dist/index.js', 'assettally/vite')
        .replace("assetTally({report:'detailed'})", 'assetTally()')
        .replace('.work-', 'node_modules/.work-')
      if (mode === 'at') assert(cfg.includes("from 'assettally/vite'") && cfg.includes('assetTally()'))
      write(k + '/vite.config.ts', cfg)
      const time = performance.now()
      const proc = spawnSync(process.execPath, [vite, 'build', '--config', 'vite.config.ts'], {
        cwd: k,
        env: {
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          NODE_ENV: 'production',
          CI: '1',
          HOME: resolve('home'),
        },
        encoding: 'utf8',
        timeout: 170000,
        maxBuffer: 10000000,
      })
      const ms = Math.round(performance.now() - time)
      write('logs/' + name + '.log', proc.stdout + proc.stderr)
      assert.equal(proc.status, 0, name + ' failed, see logs')
      const result = { ms, ...measure(k + '/dist') }
      renameSync(k + '/dist', 'out/' + name)
      write('results/' + name + '.json', JSON.stringify(result))
      console.log(name, ms, result.bytes)
    }
}
if (!process.env.BUILD_ONLY) await import('./measure.mjs')
