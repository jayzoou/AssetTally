// Independent production copies. Only the build configuration changes.
import { join, resolve } from 'node:path'
import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { planFor } from './css-fuse-plan.mjs'
const dir = resolve(process.argv[2])
for (const group of process.argv[3]) {
  const cwd = join(dir, group)
  mkdirSync(cwd)
  cpSync(join(dir, 'base'), cwd, { recursive: true })
  cpSync(join(dir, 'history/.git'), join(cwd, '.git'), { recursive: true })
  for (const file of ['package.json', 'package-lock.json']) cpSync(join(dir, 'a', file), join(cwd, file))
  writeFileSync(join(cwd, 'plan.json'), JSON.stringify(planFor(join(dir, 'a/dist'))))
  cpSync('benchmarks/css-fuse.ts', join(cwd, 'css-fuse.ts'))
  const config = join(cwd, 'vite.config.ts')
  const before = readFileSync(config, 'utf8')
  const needle = "assetTally({ report: 'detailed' }),"
  assert.ok(before.includes(needle))
  writeFileSync(
    config,
    "import { fuse } from './css-fuse.ts'\n" +
      before.replace(needle, needle + "\n    command === 'build' && !isSsrBuild && fuse('" + group + "'),"),
  )
  const run = (...args) => execFileSync('npm', args, { cwd, stdio: 'inherit' })
  run('ci', '--prefer-offline', '--no-audit', '--no-fund')
  const t = performance.now()
  run('run', 'build')
  writeFileSync(join(dir, group + '-time.txt'), String(Math.round(performance.now() - t)))
  run('run', 'check:content')
  run('run', 'check:performance')
}
