import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, cpSync, mkdirSync, readdirSync } from 'node:fs'
import { mapSheets } from './css-map.mjs'
const dir = resolve(process.argv[2])
for (const variant of process.argv[3] || 'dbm') {
  const dest = join(dir, variant, 'dist')
  mkdirSync(join(dir, variant))
  cpSync(join(dir, 'a/dist'), dest, { recursive: true })
  const bundle = {}
  for (const file of readdirSync(dest, { recursive: true }))
    if (/\.css$|\.html$|^sidepages.json$/.test(file))
      bundle[file] = { type: 'asset', source: readFileSync(join(dest, file)) }
  for (const r of JSON.parse(readFileSync(join(dir, 'a/probe-end.json'))).rows)
    if (r.imports) bundle[r.file] = { type: 'chunk', viteMetadata: { importedCss: r.css } }
  const summary = mapSheets(bundle, variant, (file, source) => writeFileSync(join(dest, file), source))
  for (const r of summary.log) writeFileSync(join(dest, r.file), bundle[r.file].source)
  writeFileSync(join(dir, variant, 'mapping.json'), JSON.stringify(summary, null, 2))
  console.log(
    variant,
    summary.log.filter((r) => r.htmlDelta).length,
    summary.pairs.map((p) => [p.a.slice(7, -13), p.b.slice(7, -13), p.together, p.ratio, p.save]),
  )
}
