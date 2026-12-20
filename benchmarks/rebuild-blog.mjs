// Time complete warm builds in rotating order. Preserve the initial build inventory.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const dir = resolve(process.argv[2])
const results = []
for (const order of ['abc', 'bca', 'cab'])
  for (const group of order) {
    const cwd = join(dir, group)
    const expected = JSON.parse(readFileSync(join(dir, group + '.json'))).files
    const manifest = () => JSON.parse(readFileSync(join(cwd, 'dist/.vite/manifest.json')))
    const previous = manifest()
    const start = performance.now()
    const log = execFileSync('npm', ['run', 'build'], { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    const ms = Math.round(performance.now() - start)
    writeFileSync(join(dir, order + '-' + group + '.log'), log)
    assert.deepEqual(manifest(), previous)
    const dist = join(cwd, 'dist'),
      files = readdirSync(dist, { recursive: true })
        .filter((f) => statSync(join(dist, f)).isFile())
        .sort()
    assert.deepEqual(files, Object.keys(expected))
    let bytes = 0
    for (const f of files) {
      const contents = readFileSync(join(dist, f))
      if (f !== '.vite/manifest.json')
        assert.equal(createHash('sha256').update(contents).digest('hex'), expected[f].sha256, f)
      bytes += contents.length
    }
    results.push({ order, group, ms, bytes })
    console.log(results.at(-1))
    writeFileSync(join(dir, 'times.json'), JSON.stringify(results, null, 2))
  }
