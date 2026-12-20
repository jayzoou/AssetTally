// Negative control. Canonical bundles with partial consumers must not ship.
// A first build gives us content and URLs from *both* renderers before hashing the next build.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
const hash = (value) => createHash('sha256').update(value).digest('hex')
const tag = (key) => '<link rel="stylesheet" href="/' + key + '">'
export function canonical(variant) {
  const paths = JSON.parse(readFileSync('../i/mapping.json', 'utf8'))
  const candidate = paths.pairs.filter((p) => p.ratio >= 0.9).sort((a, b) => b.together - a.together)[0]
  if (!candidate) throw Error('No high-coverage pair')
  const members = [candidate.a, candidate.b]
  const source = (f) => readFileSync('../a/dist/' + f, 'utf8')
  const css = members.map(source).join('\n') + (variant === 'h' ? '\n' : '')
  const id = 'assets/at-' + hash(css).slice(0, 16) + '.css'
  const parts = members.flatMap((key) => paths.parts[key] || [key])
  const changed = new Set()
  return {
    name: 'css-map-canonical',
    enforce: 'post',
    renderChunk: {
      order: 'post',
      handler(code, chunk) {
        const list = chunk.viteMetadata?.importedCss
        if (!list?.size) return
        const entries = [...list].map((key) => {
          if (!parts.includes(key)) return key
          changed.add(key)
          return id
        })
        list.clear()
        entries.forEach((f) => list.add(f))
      },
    },
    augmentChunkHash(chunk) {
      if (chunk.viteMetadata?.importedCss?.has(id)) return 'css-map:' + id
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (this.environment.name !== 'client') return
        assert.deepEqual(changed, new Set(parts))
        for (const name of new Set([...members, ...parts]))
          assert.equal(Buffer.from(bundle[name].source).toString(), source(name))
        this.emitFile({ type: 'asset', fileName: id, source: css })
        const rows = Object.values(bundle).filter((c) => c.type === 'chunk')
        const mapped = rows.filter((c) => c.viteMetadata?.importedCss?.has(id))
        if (
          !mapped.length ||
          !rows.some((c) => c.code.includes(id)) ||
          rows.some((c) => parts.some((key) => c.code.includes(key)))
        )
          throw Error('Vite map not updated')
        const log = []
        for (const { route, file } of paths.log) {
          const html = Buffer.from(bundle[file].source).toString()
          const sheets = [
            ...html
              .slice(0, html.indexOf('</head>'))
              .matchAll(/<link rel="stylesheet" href="\/(assets\/[\w-]+\.css)">/g),
          ].map((m) => m[1])
          const active = members.filter((f) => sheets.includes(f))
          let next = html
          if (active.length) {
            const before = active.map(tag).join('')
            if (!html.includes(before)) throw Error('Non-adjacent stylesheet')
            next = html.replace(before, tag(id))
            bundle[file].source = next
          }
          log.push({
            route,
            file,
            active,
            extra: active.length ? members.filter((f) => !active.includes(f)) : [],
            htmlDelta: gzipSync(next).length - gzipSync(html).length,
          })
        }
        writeFileSync(
          'mapping.json',
          JSON.stringify({ id, parts, members, log, mapped: mapped.map((c) => c.fileName) }, null, 2),
        )
      },
    },
  }
}
