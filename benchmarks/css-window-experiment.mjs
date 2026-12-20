import { mkdirSync, cpSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { schedule } from './css-window.mjs'
const base = resolve(process.argv[2], 'dist'),
  output = resolve(process.argv[3])
mkdirSync(output)
const read = (f) => readFileSync(join(base, f), 'utf8')
for (const group of process.argv[4] || 'aekjzf') {
  const dir = join(output, group, 'dist')
  mkdirSync(join(output, group))
  cpSync(base, dir, { recursive: true })
  const report = []
  if (group !== 'a')
    for (const [route, path] of Object.entries(JSON.parse(read('sidepages.json')).pages)) {
      const result = schedule(read(path), read, group)
      if (!result) continue
      const { html, extra, ...other } = result
      if (extra) writeFileSync(join(dir, extra.file), extra.source)
      writeFileSync(join(dir, path), html)
      report.push({ route, ...other })
    }
  writeFileSync(join(output, group + '.json'), JSON.stringify(report, null, 2))
  console.log(group, report.length)
}
