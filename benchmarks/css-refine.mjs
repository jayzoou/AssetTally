// Stress-test alternatives to the pixel-screened pilot in disposable directories only.
import { mkdirSync, cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2])
const out = join(root, 'refine')
mkdirSync(out)
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'))
const pages = json('pilot/cost.json')
const counts = new Map(json('trial/sheets.json').map((s) => [s.path, s.count]))
const log = []
for (const group of 'abgumsft') {
  const dir = join(out, group, 'dist')
  mkdirSync(join(out, group))
  cpSync(join(root, 'site/dist'), dir, { recursive: true })
  for (const [i, { route, choice }] of pages.entries()) {
    const file = join(dir, route, 'index.html')
    const html = readFileSync(file, 'utf8')
    let next = html,
      late = ''
    const version = 'gu'.includes(group) ? 'guarded' : choice
    if (group !== 'a' && version !== 'unchanged') {
      const links = json(version + '/ranges-' + i + '.json')
      const lastShared = links.findLastIndex((l) => counts.get(l.href) > 1)
      for (const [j, { href, critical }] of links.entries()) {
        const tag = '<link rel="stylesheet" href="' + href + '">'
        assert.ok(html.includes(tag))
        if ((group === 'm' && j === 0) || (group === 's' && j <= lastShared)) continue
        const css = group === 'f' ? readFileSync(join(dir, href), 'utf8') : critical
        assert.doesNotMatch(css, /<\/style/i)
        const inline = css ? '<style data-at-copy>' + css + '</style>' : ''
        const hint = group === 'u' ? tag.replace('rel="stylesheet"', 'rel="preload" as="style"') : ''
        next = next.replace(tag, () => inline + hint)
        late += tag
      }
      next = next.replace('<script type="module" src=', () => late + '<script type="module" src=')
      if (group === 't') {
        assert.ok(!next.includes('id="css-ready"'))
        next = next
          .replace('</head>', '<link rel="expect" blocking="render" href="#css-ready"></head>')
          .replace('<script type="application/json">', '<script id="css-ready" type="application/json">')
      }
    }
    if (group === 'b')
      assert.equal(next, readFileSync(join(root, 'pilot/b/dist', route, 'index.html'), 'utf8'))
    writeFileSync(file, next)
    log.push({ group, route, gzipDelta: gzipSync(next).length - gzipSync(html).length })
  }
}
writeFileSync(join(out, 'cost.json'), JSON.stringify(log, null, 2))
