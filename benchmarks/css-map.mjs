import { clientBridge } from './css-map-client.mjs'
// Isolated Vite fixture. Only the exact emitted directory and flat local links are supported.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const cssTag = (href) => '<link rel="stylesheet" href="/' + href + '">'
const gzip = (s) => gzipSync(s).length
export function analyze(bundle) {
  const raw = (name) => Buffer.from(bundle[name].source).toString()
  const site = JSON.parse(raw('sidepages.json'))
  const docs = Object.entries(site.pages).map(([route, file]) => {
    const html = raw(file)
    const sheets = [
      ...html
        .slice(0, html.indexOf('</head>'))
        .matchAll(/<link rel="stylesheet" href="\/(assets\/[\w-]+\.css)">/g),
    ].map((m) => m[1])
    if (!sheets.length || sheets.map(cssTag).join('') === '' || !html.includes(sheets.map(cssTag).join('')))
      throw Error('Unsupported HTML ' + file)
    return { route, file, html, sheets }
  })
  const client = new Set(
    Object.values(bundle).flatMap((c) => (c.type === 'chunk' ? [...c.viteMetadata.importedCss] : [])),
  )
  const usage = new Map(),
    adjacency = new Map(),
    parts = new Map()
  const key = (x, y) => x + ' ' + y
  const add = (m, k) => m.set(k, (m.get(k) || 0) + 1)
  for (const { sheets } of docs)
    for (const [i, s] of sheets.entries()) {
      add(usage, s)
      if (i) add(adjacency, key(sheets[i - 1], s))
      if (!client.has(s) && !parts.has(s)) {
        let css = raw(s).trim(),
          list = []
        while (css) {
          const matches = [...client].filter((k) => css.startsWith(raw(k).trim()) && raw(k).trim())
          if (matches.length !== 1) break
          const match = matches[0]
          list.push(match)
          css = css.slice(raw(match).trim().length).trimStart()
        }
        if (!css && list.length > 1) parts.set(s, list)
      }
    }
  return { docs, client, usage, parts, adjacency, raw }
}
export function mapSheets(bundle, variant, emit) {
  const { docs, usage, parts, adjacency, raw } = analyze(bundle)
  const pairs = []
  for (const [pair, together] of adjacency) {
    const [a, b] = pair.split(' ')
    const high = Math.max(usage.get(a), usage.get(b))
    const ratio = together / high
    const first = usage.get(a) === docs.length
    if (first || together < 3 || ratio < 0.8) continue
    const css = raw(a) + '\n' + raw(b)
    if (/@(?:import|charset|namespace|layer|font-face)|url\(|<\/style|sourceMappingURL/i.test(css)) continue
    const href = 'assets/at-' + createHash('sha256').update(css).digest('hex').slice(0, 16) + '.css'
    const save = gzip(raw(a)) + gzip(raw(b)) - gzip(css)
    if (save <= 0) continue
    pairs.push({
      a,
      b,
      together,
      high,
      ratio,
      href,
      save,
      soloA: usage.get(a) - together,
      soloB: usage.get(b) - together,
    })
  }
  const written = new Set()
  const log = []
  for (const { route, file, html, sheets } of docs) {
    let next = html
    const imports = {}
    const expanded = []
    for (let i = 0; i < sheets.length; i++) {
      const s = sheets[i],
        t = sheets[i + 1]
      const p = pairs.find((p) => p.a === s && p.b === t)
      if (p && (variant === 'm' || (['b', 'r', 'i', 'w', 'f'].includes(variant) && p.ratio >= 0.9))) {
        if (!written.has(p.href)) {
          emit(p.href, raw(s) + '\n' + raw(t))
          written.add(p.href)
        }
        next = next.replace(cssTag(s) + cssTag(t), cssTag(p.href))
        for (const k of [s, t]) for (const source of parts.get(k) || [k]) imports['/' + source] = '/' + p.href
        expanded.push({ file: p.href, parts: [s, t] })
        i++
      } else {
        for (const source of parts.get(s) || []) imports['/' + source] = '/' + s
        expanded.push({ file: s, parts: [s] })
      }
    }
    if (variant === 's') {
      // Inverse mapping. Let Vite find the original links without any client hook.
      for (const name of sheets) {
        const children = parts.get(name)
        if (children) next = next.replace(cssTag(name), children.map(cssTag).join(''))
      }
    } else if (['r', 'f', 'v'].includes(variant)) {
      for (const item of expanded) {
        const from = Object.entries(imports)
          .filter(([k, v]) => v === '/' + item.file)
          .map(([k]) => k.slice(1))
        if (from.length)
          next = next.replace(
            cssTag(item.file),
            cssTag(item.file).replace('<link ', '<link data-at-css="' + from.join(' ') + '" '),
          )
      }
    } else if (Object.keys(imports).length && variant !== 'w') {
      next = next.replace(
        '<link rel="stylesheet"',
        () => '<script type="importmap">' + JSON.stringify({ imports }) + '</script><link rel="stylesheet"',
      )
    }
    if (next.slice(next.indexOf('</head>')) !== html.slice(html.indexOf('</head>')))
      throw Error('Body changed')
    bundle[file].source = next
    log.push({ file, route, imports, expanded, htmlDelta: gzip(next) - gzip(html) })
  }
  return { pairs, parts: Object.fromEntries(parts), log }
}
export function cssMap(variant) {
  return [
    ['r', 'w', 'f', 'v'].includes(variant) ? clientBridge(variant) : false,
    {
      name: 'css-map-lab',
      enforce: 'post',
      generateBundle: {
        order: 'post',
        handler(_, bundle) {
          if (this.environment.name !== 'client') return
          const summary = mapSheets(bundle, variant, (fileName, source) =>
            this.emitFile({ type: 'asset', fileName, source }),
          )
          if (
            variant === 'w' &&
            JSON.stringify(summary.log.map((x) => x.imports)) !==
              JSON.stringify(JSON.parse(readFileSync('../i/mapping.json')).log.map((x) => x.imports))
          )
            throw Error('Stale CSS mapping')
          writeFileSync('mapping.json', JSON.stringify(summary, null, 2))
        },
      },
    },
  ]
}
