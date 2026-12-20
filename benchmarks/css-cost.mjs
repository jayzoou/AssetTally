// Counterfactual only. Never serve a page that would lose a runtime link.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
const root = resolve(process.argv[2])
const read = (file) => readFileSync(join(root, 'a/dist', file), 'utf8')
const report = JSON.parse(readFileSync(join(root, 'b/.assettally/build.json'))).staticPages
const gzip = (value) => gzipSync(value).length
const rows = []
for (const { file, route, decisions } of report.pages) {
  const html = read(file)
  const styles = decisions.filter((d) => d.action === 'inline-css').reverse()
  const sheets = styles.map((d) => read(d.from))
  const separate = sheets.reduce((n, s) => n + gzip(s), 0)
  const candidates = styles.flatMap(({ reason, from }, i) => {
    if (reason !== 'runtime-reference') return []
    const link = '<link rel="stylesheet" href="' + from + '">'
    const css = sheets[i]
    return [
      {
        from,
        gzip: gzip(css),
        delta:
          gzip(html.replace(link, () => '<style data-assettally>' + css + '</style>')) -
          gzip(html) -
          gzip(css),
      },
    ]
  })
  rows.push({ route, css: styles.length, separate, combined: gzip(sheets.join('\n')), candidates })
}
writeFileSync(join(root, 'css-cost.json'), JSON.stringify(rows, null, 2))
console.log(
  rows
    .filter((r) =>
      [
        '/',
        '/posts/js_core/',
        '/posts/frontend/react-for-vue/',
        '/posts/ai/llm-sse-streaming-chat/',
        '/projects/',
      ].includes(r.route),
    )
    .map((r) => [r.route, r.css, r.separate, r.combined, r.candidates]),
)
