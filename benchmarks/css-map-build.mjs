// Build isolated blog copies with the very same dependency tree and local git history.
import { resolve, join } from 'node:path'
import { readFileSync, writeFileSync, cpSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2])
for (const variant of process.argv[3]) {
  const target = join(root, variant)
  mkdirSync(target)
  cpSync(join(root, 'base'), target, { recursive: true })
  cpSync(join(root, 'history/.git'), join(target, '.git'), { recursive: true })
  for (const f of ['package.json', 'package-lock.json']) cpSync(join(root, 'a', f), join(target, f))
  for (const f of ['css-map.mjs', 'css-map-client.mjs', 'css-map-probe.mjs', 'css-map-canonical.mjs'])
    cpSync('benchmarks/' + f, join(target, f))
  const registration = 'gh'.includes(variant)
    ? "import {canonical as cssMap} from './css-map-canonical.mjs'"
    : "import {cssMap} from './css-map.mjs'"
  const config = join(target, 'vite.config.ts')
  const original = readFileSync(config, 'utf8')
  const needle = "assetTally({ report: 'detailed' }),"
  assert.ok(original.includes(needle))
  writeFileSync(
    config,
    registration +
      "\nimport {probe} from './css-map-probe.mjs'\n" +
      original.replace(
        needle,
        needle + "\n    command === 'build' && !isSsrBuild && [probe(),cssMap('" + variant + "')],",
      ),
  )
  const run = (...args) => execFileSync('npm', args, { cwd: target, stdio: 'inherit' })
  run('ci', '--prefer-offline', '--no-audit', '--no-fund')
  const t = performance.now()
  run('run', 'build')
  writeFileSync(join(root, variant + '-time.txt'), String(Math.round(performance.now() - t)))
  run('run', 'check:content')
  run('run', 'check:performance')
  assert.ok(existsSync(join(target, 'mapping.json')))
}
