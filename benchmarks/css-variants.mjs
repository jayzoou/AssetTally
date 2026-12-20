// Lab only. Build disposable variants of a completed SidePages site in a fresh directory.
// Never serve these instead of a real production build. Its article traces predate these edits.
import { mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import postcss from 'postcss'
// Deliberately conservative test for this experiment's already-minified sheets.
function inactive(css, html) {
  const used = new Set([...html.matchAll(/\bclass="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))
  let ok = true
  const rules = postcss.parse(css)
  rules.walkAtRules((r) => {
    if (r.name !== 'media') ok = false
  })
  rules.walkRules((r) => {
    if (
      !r.selectors.every((q) => {
        if (/[\\'"]/.test(q)) return false
        const plain = q
          .replace(/:has\((\.[\w-]+)(?:\[open\])?\)/g, ' $1')
          .split('(')[0]
          .split('[')[0]
        return [...plain.matchAll(/\.([\w-]+)/g)].some((m) => !used.has(m[1]))
      })
    )
      ok = false
  })
  return ok
}
const site = resolve(process.argv[2]),
  root = resolve(process.argv[3])
const dist = join(site, 'dist')
const read = (name) => readFileSync(join(dist, name), 'utf8')
const pages = JSON.parse(read('sidepages.json')).pages
const sheets = new Map()
const pairCounts = new Map()
const docs = Object.entries(pages).map(([route, file]) => {
  const html = read(file)
  const styles = Array.from(html.matchAll(/<link rel="stylesheet" href="(\/assets\/[\w-]+\.css)">/g), (m) => {
    const href = m[1],
      text = read(href)
    if (!sheets.has(href))
      sheets.set(href, {
        text,
        gz: gzipSync(text).length,
        count: 0,
        safe: !/@(?:font-face|import|namespace|charset)|url\(|<\/style|sourceMappingURL/i.test(text),
      })
    const data = sheets.get(href)
    data.count++
    return { link: m[0], href, data, disabled: m[0].replace('<link ', '<link disabled ') }
  })
  for (let i = 1; i < styles.length; i++) {
    const key = styles[i - 1].href + styles[i].href
    pairCounts.set(key, 1 + (pairCounts.get(key) || 0))
  }
  return { route, file, html, styles }
})
mkdirSync(root)
writeFileSync(
  join(root, 'sheets.json'),
  JSON.stringify(
    [...sheets].map(([path, { gz, count, safe }]) => ({ path, gz, count, safe })),
    null,
    2,
  ),
)
for (const group of process.argv[4] || 'apsmglh') {
  const out = join(root, group, 'dist')
  mkdirSync(join(root, group))
  cpSync(dist, out, { recursive: true })
  const log = []
  for (const { route, file, html, styles } of docs) {
    let next = html
    const bundle = (range) => {
      if (range.length < 2 || range.some((s) => !s.data.safe)) return
      const src = range.map((s) => s.link).join('')
      assert.ok(next.includes(src))
      const css = range.map((s) => s.data.text).join('\n')
      const target = '/assets/group-' + createHash('sha256').update(css).digest('hex').slice(0, 16) + '.css'
      writeFileSync(join(out, target), css)
      next = next.replace(
        src,
        () => '<link rel="stylesheet" href="' + target + '">' + range.map((s) => s.disabled).join(''),
      )
    }
    if (group === 'g') bundle(styles.slice(1))
    if (['m', 'b'].includes(group)) {
      for (let i = 1; i < styles.length; i++) {
        const prev = styles[i - 1],
          cur = styles[i]
        const together = pairCounts.get(prev.href + cur.href)
        if (together >= 3 && together / Math.max(prev.data.count, cur.data.count) >= 0.8) {
          bundle([prev, cur])
          i++
        }
      }
    }
    let moved = ''
    let pending = styles.length
    if ('uvwtxy'.includes(group)) {
      for (const { data, link } of styles) {
        if (!data.safe || !inactive(data.text, html)) continue
        if (group === 't') {
          next = next.replace(link, '')
          moved += link
        } else
          next = next.replace(
            link,
            link.replace('<link ', '<link media="print" onload="this.media=\'all\'" '),
          )
        pending--
      }
      if (moved)
        next = next
          .replace('</head>', '</head>')
          .replace(/<script type="module" src=/, moved + '<script type="module" src=')
    }
    for (const { data, link, disabled } of styles) {
      if (!data.safe || !next.includes(link)) continue
      const small = data.gz <= 1024,
        priv = data.count === 1
      if (group === 'y' && pending > 6 && data.gz <= 1024) {
        next = next.replace(
          link,
          () =>
            '<style>' +
            data.text +
            '</style>' +
            link.replace(
              '<link ',
              '<link media="print" onload="this.media=\'all\';this.previousElementSibling.remove();this.onload=null" ',
            ),
        )
        pending--
      }
      if (
        (priv && 'pnbliv'.includes(group)) ||
        (small && 'sl'.includes(group)) ||
        (group === 'w' && data.gz < 300 && pending > 6)
      ) {
        next = next.replace(link, () => '<style>' + data.text + '</style>' + (group === 'n' ? '' : disabled))
      }
    }
    if (group === 'h' || group === 'i')
      next = next.replaceAll('rel="modulepreload"', 'rel="modulepreload" fetchpriority="low"')
    if (next !== html) {
      assert.equal(next.split('<body>')[1].replace(moved, ''), html.split('<body>')[1])
      writeFileSync(join(out, file), next)
      log.push({
        route,
        htmlDelta: Buffer.byteLength(next) - Buffer.byteLength(html),
        gzipDelta: gzipSync(next).length - gzipSync(html).length,
      })
    }
  }
  writeFileSync(join(root, group + '.json'), JSON.stringify(log, null, 2))
  console.log(group, log.length)
}
