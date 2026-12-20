// Build a fresh production consumer from the same input as css-map-baseline.mjs (NO_PROBE=1).
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, cpSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import postcss from 'postcss'
const root = resolve(process.argv[2])
for (const group of process.argv[3]) {
  const dir = join(root, group)
  mkdirSync(dir)
  cpSync(join(root, 'base'), dir, { recursive: true })
  cpSync(join(root, 'history/.git'), join(dir, '.git'), { recursive: true })
  for (const file of ['package.json', 'package-lock.json']) cpSync(join(root, 'a', file), join(dir, file))
  for (const f of ['css-replay.mjs', 'css-replay-worker.mjs', 'css-replay-rules.mjs'])
    if (existsSync('benchmarks/' + f)) cpSync('benchmarks/' + f, join(dir, f))
  const [entry] = JSON.parse(readFileSync(join(root, 'a/.assettally/build.json'))).staticPages.cssMapping
    .composites
  let start = 0
  const offsets = {}
  for (const { file } of entry.parts) {
    const n = postcss.parse(readFileSync(join(root, 'a/dist', file))).nodes.length
    offsets[file] = [start, start + n]
    start += n
  }
  writeFileSync(join(dir, 'ranges.json'), JSON.stringify(offsets))
  const config = join(dir, 'vite.config.ts'),
    before = readFileSync(config, 'utf8')
  const needle = "assetTally({ report: 'detailed' }),"
  assert.ok(before.includes(needle))
  writeFileSync(
    config,
    "import {replay} from './css-replay.mjs'\n" +
      before.replace(needle, needle + "\n    command === 'build' && !isSsrBuild && replay('" + group + "'),"),
  )
  const run = (...args) => execFileSync('npm', args, { cwd: dir, stdio: 'inherit' })
  run('ci', '--prefer-offline', '--no-audit', '--no-fund')
  const started = performance.now()
  run('run', 'build')
  writeFileSync(join(root, group + '-time.txt'), String(Math.round(performance.now() - started)))
  run('run', 'check:content')
  run('run', 'check:performance')
}
