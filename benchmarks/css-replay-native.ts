// Fixture only. This experiment assumes SidePages v1 with a root base and
// unadorned local head links. It never loads Vite's preload helper or metadata.
import type { Plugin } from 'vite'

export function nativeReplay(): Plugin {
  const link = (f: string) => '<link rel="stylesheet" href="/' + f + '">'
  return {
    name: 'native-css-replay-lab',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const read = (file: string) => {
          const item = bundle[file]
          return item?.type === 'asset' ? Buffer.from(item.source).toString() : ''
        }
        const manifest = read('sidepages.json')
        if (!manifest) return
        const site = JSON.parse(manifest)
        if (site.version !== 1 || site.base !== '/' || !site.pages) return
        const sheets = new Map<string, string>()
        const js = []
        for (const item of Object.values(bundle)) {
          if (item.type === 'chunk') js.push(item.code)
          else if (/^assets\/[\w-]+\.css$/.test(item.fileName)) {
            const css = read(item.fileName).trim()
            if (
              css.length >= 12 &&
              !/@(?:import|layer|namespace|charset|font-face)|url\(|<\/style|sourceMappingURL/i.test(css)
            )
              sheets.set(item.fileName, css)
          }
        }
        const scripts = js.join('\n')
        const leaves = [...sheets].filter(([file]) => scripts.includes(file))
        for (const file of Object.values<string>(site.pages)) {
          const output = bundle[file]
          if (output?.type !== 'asset') continue
          const html = read(file)
          const end = html.indexOf('</head>')
          if (end < 0) continue
          const head = html.slice(0, end)
          if (/<(?:base|style|script)\b|integrity=|nonce=|content-security-policy/i.test(head)) continue
          let next = head
          for (const [key, text] of sheets) {
            if (!head.includes(link(key)) || scripts.includes(key) || head.split(key).length !== 2) continue
            const parts: string[] = []
            let rest = text
            while (rest && parts.length < 64) {
              const candidates = leaves.filter(([, css]) => rest.startsWith(css))
              if (candidates.length !== 1) break
              const [name, css] = candidates[0]
              if (parts.includes(name) || next.includes(name)) break
              parts.push(name)
              rest = rest.slice(css.length).trimStart()
            }
            if (!rest && parts.length > 1) {
              const links = parts.map(
                (name) => '<link crossorigin rel="stylesheet" href="/' + name + '#ssg">',
              )
              next = next.replace(link(key), links.join(''))
            }
          }
          if (next !== head) output.source = next + html.slice(end)
        }
      },
    },
  }
}
