import { posix } from 'node:path'

// Evidence for the detailed report only. A text match does not authorize
// changing the cascade, co-loading partial consumers or retargeting a URL.
type Chunk = {
  fileName: string
  imports: string[]
  dynamicImports: string[]
  viteMetadata?: { importedCss: Set<string> }
}
type Styles = (string | undefined)[]

function consecutive(lists: Iterable<Styles>) {
  const uses = new Map<string, number>()
  const pairs = new Map<string, number>()
  for (const list of lists) {
    const seen = new Set<string>()
    const adjacent = new Set<string>()
    for (const [i, item] of list.entries()) {
      if (!item) continue
      if (!seen.has(item)) uses.set(item, (uses.get(item) ?? 0) + 1)
      seen.add(item)
      const prev = list[i - 1]
      if (prev && prev !== item) adjacent.add(prev + '\0' + item)
    }
    for (const key of adjacent) pairs.set(key, (pairs.get(key) ?? 0) + 1)
  }
  return { uses, pairs }
}

// Vite's ES preload graph visits static imports first and skips the
// requesting chunk. This describes graph edges, not observed downloads.
function* dynamicStyles(chunks: Map<string, Chunk>) {
  for (const owner of chunks.values()) {
    for (const target of owner.dynamicImports) {
      const seen = new Set([owner.fileName])
      const styles = new Set<string>()
      const stack: [string, boolean][] = [[target, false]]
      while (stack.length) {
        const [key, done] = stack.pop()!
        const chunk = chunks.get(key)
        if (!chunk) continue
        if (done) {
          for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css)
        } else if (!seen.has(key)) {
          seen.add(key)
          stack.push([key, true])
          for (let i = chunk.imports.length - 1; i >= 0; i--) stack.push([chunk.imports[i], false])
        }
      }
      if (styles.size) yield [...styles]
    }
  }
}

export function describeCssMapping(
  documents: Styles[],
  files: Map<string, string>,
  chunks: Map<string, Chunk>,
) {
  const pages = consecutive(documents)
  const client = new Set<string>()
  for (const chunk of chunks.values()) for (const id of chunk.viteMetadata?.importedCss ?? []) client.add(id)
  const dynamic = consecutive(dynamicStyles(chunks))
  const buckets = new Map<string, string[]>()
  const key = (file: string, text: string) => posix.dirname(file) + '\0' + text.slice(0, 12)
  for (const name of client) {
    const text = files.get(name)?.trim()
    if (!text || text.length < 12) continue
    const k = key(name, text)
    const names = buckets.get(k) ?? []
    names.push(name)
    buckets.set(k, names)
  }
  const composites = []
  for (const [file, count] of pages.uses) {
    if (client.has(file)) continue
    let rest = files.get(file)?.trim() ?? ''
    const parts: string[] = []
    while (rest && parts.length < 64) {
      const bucket = buckets.get(key(file, rest))
      if (!bucket || bucket.length > 64) break
      const matches = bucket.filter((id) => rest.startsWith(files.get(id)!.trim()))
      if (matches.length !== 1 || parts.includes(matches[0])) break
      parts.push(matches[0])
      rest = rest.slice(files.get(matches[0])!.trim().length).trimStart()
    }
    if (!rest && parts.length > 1)
      composites.push({
        file,
        pages: count,
        parts: parts.map((name) => ({ file: name, dynamicEdges: dynamic.uses.get(name) ?? 0 })),
      })
  }
  const adjacent = [...pages.pairs].map(([pair, together]) => {
    const [left, right] = pair.split('\0')
    return {
      left,
      right,
      together,
      otherLeft: pages.uses.get(left)! - together,
      otherRight: pages.uses.get(right)! - together,
      dynamicLeft: dynamic.uses.get(left) ?? 0,
      dynamicRight: dynamic.uses.get(right) ?? 0,
      dynamicTogether: dynamic.pairs.get(pair) ?? 0,
    }
  })
  return { staticFiles: pages.uses.size, clientFiles: client.size, composites, adjacent }
}
