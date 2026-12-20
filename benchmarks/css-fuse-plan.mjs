// Use only emitted files. This lab intentionally fails if its fixture changes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import postcss from 'postcss'
export function planFor(dir) {
  const read = (f) => readFileSync(join(dir, f), 'utf8')
  const site = JSON.parse(read('sidepages.json'))
  assert.equal(site.version, 1)
  assert.equal(site.base, '/')
  const manifest = Object.values(JSON.parse(read('.vite/manifest.json')))
  const client = new Set(manifest.flatMap((r) => r.css || []))
  const simple = /^assets\/[\w-]+\.css$/
  const eligible = (css) =>
    css.length >= 12 &&
    !/@(?:import|layer|namespace|charset|font-face)|url\(|<\/style|sourceMappingURL/i.test(css)
  const leaves = [...client]
    .filter((f) => simple.test(f))
    .map((file) => ({ file, css: read(file).trim() }))
    .filter((x) => eligible(x.css))
  // The consumer also adds hints in a later HTML enrichment step.
  const entries = new Set(Object.values(JSON.parse(read('.vite/pages.json'))).map((e) => e.file))
  const links = new Set()
  const pages = Object.values(site.pages).map((file) => {
    const head = read(file).split('</head>')[0]
    for (const [, href] of head.matchAll(/<link rel="stylesheet" href="\/([^"]+)">/g)) {
      if (simple.test(href) && !client.has(href)) links.add(href)
    }
    const hints = [...head.matchAll(/<link rel="modulepreload" crossorigin href="\/([^"]+)">/g)]
      .map((m) => decodeURI(m[1]))
      .filter((x) => !entries.has(x))
    return { file, hints }
  })
  const matches = []
  for (const file of links) {
    const css = read(file).trim()
    if (!eligible(css)) continue
    const first = leaves.filter((p) => css.startsWith(p.css))
    if (first.length !== 1) continue
    const tail = css.slice(first[0].css.length)
    const second = leaves.filter((p) => tail === p.css)
    if (second.length !== 1 || first[0] === second[0]) continue
    matches.push({ file, names: [first[0].file, second[0].file], count: postcss.parse(css).nodes.length })
  }
  assert.equal(matches.length, 1)
  return { ...matches[0], pages }
}
