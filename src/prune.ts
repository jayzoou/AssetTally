import { basename, resolve, relative } from 'node:path'
import type { Rollup } from 'vite'
import { slash, type Context } from './transform.js'

// Remove only an owned, superseded file in the live output bundle. Never
// traverse or unlink the deployment directory, public files or user sources.
type Entry = {
  file: string
  assets?: string[]
  css?: string[]
  imports?: string[]
  dynamicImports?: string[]
}
export function pruneOriginals(ctx: Context, bundle: Rollup.OutputBundle, manifestName?: string) {
  if (!ctx.enabled || !ctx.options.prune || !ctx.replacements.size) return
  const root = ctx.config.root
  const live = new Set<string>()
  const text: string[] = []
  const generated = new Set<string>()
  const manifest = manifestName ? bundle[manifestName] : undefined
  if (manifestName && manifest?.type !== 'asset') return
  const entries: Record<string, Entry> | undefined =
    manifest?.type === 'asset' ? JSON.parse(Buffer.from(manifest.source).toString('utf8')) : undefined

  const owners = new Map<string, string[]>()
  const linked = new Set<string>()
  for (const [key, entry] of Object.entries(entries ?? {})) {
    owners.set(entry.file, [...(owners.get(entry.file) ?? []), key])
    for (const name of [...(entry.assets ?? []), ...(entry.css ?? [])]) live.add(name)
    for (const name of [...(entry.imports ?? []), ...(entry.dynamicImports ?? [])]) linked.add(name)
  }
  for (const item of Object.values(bundle)) {
    for (const name of item.viteMetadata?.importedAssets ?? []) live.add(name)
    if (item.type === 'chunk') {
      for (const file of (item as { referencedFiles?: string[] }).referencedFiles ?? []) live.add(file)
      text.push(item.code)
    } else {
      for (const name of item.originalFileNames ?? []) {
        const path = resolve(root, name)
        if (ctx.emitted.has(path)) generated.add(path)
      }
      if (
        item.fileName !== manifestName &&
        (typeof item.source === 'string' ||
          /\.(?:html?|css|[cm]?js|json|svg|xml|txt|webmanifest)$/i.test(item.fileName))
      ) {
        text.push(Buffer.from(item.source).toString('utf8'))
      }
    }
  }
  // Keep any use that did not get a complete replacement, even in a chunk
  // currently removed by tree shaking. Responsive-only src needs its original.
  const keep = new Set(ctx.rows.filter((row) => !row.replacementBytes).map((row) => row.asset))
  for (const item of Object.values(bundle)) {
    if (item.type !== 'asset' || item.originalFileNames?.length !== 1) continue
    const original = item.originalFileNames[0]
    const asset = slash(relative(root, resolve(root, original)))
    const replacements = ctx.replacements.get(asset)
    const file = item.fileName
    if (!replacements || keep.has(asset) || ![...replacements].some((path) => generated.has(path))) continue
    if (!/\.(?:jpe?g|png)$/i.test(file) || basename(file) === basename(asset) || live.has(file)) continue
    const base = basename(file)
    // Covers relative paths, absolute bases, encoded filenames and literal
    // references introduced by plugins outside Vite's asset metadata.
    const encoded = encodeURIComponent(base)
    if (text.some((s) => s.includes(base) || (encoded !== base && s.includes(encoded)))) continue
    if (entries) {
      const keys = owners.get(file) ?? []
      if (keys.some((k) => (k !== original && k !== asset) || linked.has(k))) continue
      for (const key of keys) delete entries[key]
    }
    ctx.pruned.push({ asset, file, bytes: Buffer.byteLength(item.source) })
    delete bundle[file]
  }
  if (ctx.pruned.length && manifest?.type === 'asset') manifest.source = JSON.stringify(entries, null, 2)
}
