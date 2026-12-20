// Verify the single-pass prototype against the independently planned variant.
import { cpSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2]),
  dir = join(root, 'native')
mkdirSync(dir)
cpSync(join(root, 'base'), dir, { recursive: true })
cpSync(join(root, 'history/.git'), join(dir, '.git'), { recursive: true })
for (const f of ['package.json', 'package-lock.json']) cpSync(join(root, 'a', f), join(dir, f))
cpSync('benchmarks/css-replay-native.ts', join(dir, 'css-replay-native.ts'))
const config = join(dir, 'vite.config.ts'),
  needle = "assetTally({ report: 'detailed' }),"
const before = readFileSync(config, 'utf8')
assert.ok(before.includes(needle))
writeFileSync(
  config,
  "import { nativeReplay } from './css-replay-native.ts'\n" +
    before.replace(needle, needle + "\n    command === 'build' && !isSsrBuild && nativeReplay(),"),
)
const run = (...args) => execFileSync('npm', args, { cwd: dir, stdio: 'inherit' })
run('ci', '--prefer-offline', '--no-audit', '--no-fund')
run('run', 'build')
const listing = (g) => readdirSync(join(root, g, 'dist'), { recursive: true }).sort()
const compare = () => {
  assert.deepEqual(listing('c'), listing('native'))
  for (const file of listing('c')) {
    if (!statSync(join(root, 'c', 'dist', file)).isFile()) continue
    const load = (g) => readFileSync(join(root, g, 'dist', file))
    if (file === '.vite/manifest.json') assert.deepEqual(JSON.parse(load('c')), JSON.parse(load('native')))
    else assert.ok(load('c').equals(load('native')), file)
  }
  console.log('Matched C deployment and manifest')
}
compare()
if (process.env.REPLAY_SITE_TESTS) {
  const config = join(dir, 'playwright.config.ts')
  writeFileSync(config, readFileSync(config, 'utf8').replace("'18787'", "'18817'"))
  run('run', 'check:quick')
  run('run', 'check')
  compare()
}
