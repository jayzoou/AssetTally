import { isUtf8 } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { lstat, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Rollup } from 'vite'
import type { Context } from './transform.js'
import { fingerprint } from './analysis-cache.js'
import { htmlSites } from './markup.js'

// A style element resolves URLs against the document. Keep external CSS
// whenever a token can depend on the original sheet location. No URL rewriting.
export function portable(css: string) {
  if (
    /<\/style|[\0]|@charset\b|sourceMappingURL|(?:image-set|src)\s*\(|\\(?:0{0,5}(?:75|55|69|49|40)\s?|[ui])(?:rl|mport)/i.test(
      css,
    )
  )
    return false
  // Decode CSS escapes and comments for inspection only (including escaped
  // function names). A relative import, SVG fragment or source map can move
  // when the stylesheet becomes part of the document.
  const tokens = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\(?:([0-9a-f]{1,6})\s?|([^\r\n]))/gi, (_, hex, ch) =>
      hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16))) : ch,
    )
  if (/(?:image-set|src)\s*\(/i.test(tokens)) return false
  const absolute = /^(?:\/(?!\/)|https:\/\/|data:)/i
  for (const match of tokens.matchAll(/(?:\burl\s*\(\s*|@import\s*)(?:["']?)/gi)) {
    const rest = tokens.slice(match.index + match[0].length)
    if (!absolute.test(rest) && !(/^@import/i.test(match[0]) && /^url\s*\(/i.test(rest))) return false
  }
  return { nestedImport: /@import\b/i.test(tokens) }
}

export async function deploymentHeaders({ root, publicDir }: Context['config']) {
  const paths = [join(root, 'vercel.json'), join(root, 'netlify.toml'), join(root, '_headers')]
  if (publicDir) paths.push(join(publicDir, '_headers'), join(publicDir, '.htaccess'))
  return (
    await Promise.all(
      paths.map(async (file) => {
        try {
          const info = await lstat(file)
          if (!info.isFile() || info.size > 65536 || !/(?:vercel\.json|netlify\.toml)$/.test(file))
            return true
          const text = await readFile(file, 'utf8')
          if (file.endsWith('.json')) return Object.hasOwn(JSON.parse(text), 'headers')
          return /headers|content-security-policy/i.test(text)
        } catch (e) {
          return (e as NodeJS.ErrnoException).code !== 'ENOENT'
        }
      }),
    )
  ).some(Boolean)
}

// The entry script and its own stylesheet are both gates to first render.
function entryDependency(
  bundle: Rollup.OutputBundle,
  main: Rollup.OutputChunk,
  filename: string,
  doc: ReturnType<typeof htmlSites>,
  html: string,
) {
  const seen = new Set([main.fileName])
  const direct = main.viteMetadata?.importedCss?.has(filename) === true
  for (const name of seen) {
    const item = bundle[name]
    if (item?.type !== 'chunk' || !Array.isArray(item.imports) || seen.size > 128) return
    for (const dep of item.imports) {
      if (!bundle[dep]) return
      seen.add(dep)
    }
  }
  return {
    script: main.fileName,
    stylesheet: filename,
    staticChunks: seen.size,
    competingRequests: doc.criticalRequests.filter((r) => !r.secondary && r.at !== doc.modules[0].start)
      .length,
    documentBytes: Buffer.byteLength(html),
    direct,
  }
}

// These are stress cases, not a prediction of the visitor's connection.
// Account for bytes before the CSS beyond the initial response and for
// each independent request the inline stylesheet would push back.
const networks = [
  { profile: 'slow', bytesPerMs: 200, rttMs: 150 },
  { profile: 'mobile', bytesPerMs: 500, rttMs: 80 },
  { profile: 'fast', bytesPerMs: 2000, rttMs: 30 },
] as const
const initialWindow = 14 * 1024

function forecast(gzipBytes: number, prefixBytes: number, late: number, singleHero: boolean) {
  const spill = late ? Math.max(0, prefixBytes - initialWindow) : 0
  const shares = !late || singleHero ? 1 : Math.max(2, late)
  return networks.map(({ profile, bytesPerMs, rttMs }) => ({
    profile,
    transferMs: Math.ceil(gzipBytes / bytesPerMs),
    budgetBytes: Math.max(0, Math.floor((bytesPerMs * rttMs) / shares) - spill),
  }))
}

// Keep the script in place. Only give the preload scanner a head start
// when substantial metadata separates the viewport and a large module.
// Both URLs and credentials must match, with no import map or other hints.
function discoverEntry(ctx: Context, doc: ReturnType<typeof htmlSites>, html: string, gzipBytes: number) {
  const entry = doc.modules[0]
  const at = doc.viewports[0]
  const leadBytes = at !== undefined && at < entry.start ? Buffer.byteLength(html.slice(at, entry.start)) : 0
  // Avoid paying to estimate a header that is already short. A short
  // compressed gap is usually delivered with the entry in the same read.
  const late = leadBytes >= 1024 && Buffer.byteLength(html.slice(0, entry.start)) >= 2048
  const gzipLeadBytes = late ? gzipSync(html.slice(at, entry.start), { level: 6 }).length : undefined
  const src = entry.src
  const tag = '<link rel="modulepreload" crossorigin fetchpriority="high" href="' + src + '">'
  const reason =
    ctx.config.build.modulePreload === false ||
    !!ctx.config.build.modulePreload?.resolveDependencies ||
    doc.viewports.length !== 1 ||
    at >= entry.start ||
    !/^\/(?!\/)[\w./-]+-[\w-]{8}\.js$/.test(src) ||
    !html.startsWith('<script type="module" crossorigin src="' + src + '"></script>', entry.start) ||
    html.indexOf(src) !== html.lastIndexOf(src) ||
    /<base\b|<template\b|<noscript\b|importmap|integrity\s*=|referrer|http-equiv|modulepreload|(?:preload|prefetch)\b/i.test(
      html,
    ) ||
    /charset\s*=/i.test(html.slice(at, entry.start)) ||
    /<script\b(?!\s+type="application\/ld\+json">)/i.test(html.slice(0, entry.start))
      ? 'managed'
      : !late
        ? 'already-early'
        : gzipLeadBytes !== undefined && gzipLeadBytes < 1536
          ? 'short-transfer'
          : Buffer.byteLength(html) + gzipBytes + Buffer.byteLength(tag) > initialWindow
            ? 'response-budget'
            : 'late-entry'
  const insert = reason === 'late-entry'
  ctx.critical.entryDiscovery = {
    reason,
    leadBytes,
    gzipLeadBytes,
    script: src,
    action: insert ? 'preload' : 'unchanged',
  }
  if (insert) return { at, tag }
}

// Work only on the final single-page entry link after image/font scheduling.
// Preserve its cascade position, and never remove a shared or public asset.
export async function inlineEntry(ctx: Context, bundle: Rollup.OutputBundle) {
  const { config, critical: c, options } = ctx
  const { build, base } = config
  if (
    !ctx.enabled ||
    !c.page ||
    c.styleManaged ||
    ctx.hydration ||
    !options.inlineCss ||
    !/^\/(?!\/)[\w/-]*$/.test(base) ||
    build.manifest ||
    build.ssrManifest ||
    build.sourcemap ||
    config.html?.cspNonce ||
    (config.server.headers &&
      Object.keys(config.server.headers).some((k) => /content-security-policy/i.test(k))) ||
    (config.preview.headers &&
      Object.keys(config.preview.headers).some((k) => /content-security-policy/i.test(k)))
  )
    return
  const outputs = Object.values(bundle)
  const pages = outputs.filter((x) => x.fileName.endsWith('.html'))
  const page = pages[0]
  if (pages.length !== 1 || page.type !== 'asset' || typeof page.source !== 'string') return
  const html = page.source
  if (html.length > 512 * 1024 || /<base\b|content-security-policy|\bnonce\s*=|no-assetta/i.test(html)) return
  // Fast negative proof before asking parse5 for tag positions.
  const styles = outputs.filter(
    (x) => x.type === 'asset' && x.fileName.endsWith('.css') && html.includes(base + x.fileName),
  )
  const asset = styles[0]
  if (
    styles.length !== 1 ||
    asset.type !== 'asset' ||
    !/-[\w-]{8}\.css$/.test(asset.fileName) ||
    asset.source.length > 384 * 1024 ||
    (options.inlineCss === 'auto' && asset.source.length < 1536)
  )
    return
  const filename = asset.fileName
  const short = basename(filename)
  const href = base + filename
  if (html.indexOf(short) !== html.lastIndexOf(short)) return
  const doc = htmlSites(html)
  const links = doc.styleLinks.filter((x) => x.href === href)
  if (links.length !== 1 || doc.modules.length > 1 || doc.headEnd === undefined) return
  const link = links[0]
  if (
    link.end > doc.headEnd ||
    !/^<link rel="stylesheet" crossorigin href="[^"]+"\s*\/?>$/i.test(html.slice(link.start, link.end))
  )
    return
  const entry = doc.modules[0]
  if (entry && (entry.managed || entry.start >= link.start || !entry.src.startsWith(base))) return
  if (typeof asset.source !== 'string' && !isUtf8(asset.source)) return
  const css =
    typeof asset.source === 'string'
      ? asset.source
      : new TextDecoder('utf-8', { fatal: true }).decode(asset.source)
  const bytes = Buffer.byteLength(css)
  if (bytes > 384 * 1024) return
  const dependencies = portable(css)
  if (!dependencies) return
  // The module scanner must see the application entry before large styles.
  // Standalone HTML gets a smaller cap to avoid delaying the first hero.
  const cache = ctx.encoder.analysis
  const key = fingerprint('css-gzip-v1:' + process.versions.zlib + '\0' + css)
  const previous = await cache.get<number>(key)
  const hit = typeof previous === 'number' && Number.isInteger(previous) && previous > 0
  const compressed = hit ? previous : gzipSync(css, { level: 6 }).length
  if (!hit) cache.put(key, compressed)
  if (compressed > (entry ? 65536 : 32768)) return
  const main = entry && bundle[entry.src.slice(base.length)]
  const graph =
    main?.type === 'chunk' && main.isEntry ? entryDependency(bundle, main, filename, doc, html) : undefined
  if (graph) c.entryDependency = { ...graph, ...dependencies }
  // Small sheets normally stay independently cacheable. Remove the blocking
  // request only for a single unambiguous eager chain whose HTML plus CSS
  // fits a conservative initial response window, without other head hints.
  const small = options.inlineCss === 'auto' && compressed < 12288
  const initialBudget = initialWindow - (graph?.documentBytes ?? 0)
  if (
    small &&
    (dependencies.nestedImport ||
      !graph?.direct ||
      graph.staticChunks !== 1 ||
      graph.competingRequests ||
      c.managed ||
      doc.styleLinks.length !== 1 ||
      compressed < 1536 ||
      compressed > initialBudget)
  )
    return
  if (await deploymentHeaders(config)) return
  for (const item of outputs) {
    if (item === asset || item === page) continue
    if (item.type === 'chunk') {
      if (
        item.code.includes(short) ||
        ('referencedFiles' in item &&
          Array.isArray(item.referencedFiles) &&
          item.referencedFiles.includes(filename))
      )
        return
      if (
        item.viteMetadata?.importedCss?.has(filename) &&
        (!item.isEntry || base + item.fileName !== entry?.src)
      )
        return
    } else if (/\.(?:css|html|json|js|map)$/i.test(item.fileName) && Buffer.from(item.source).includes(short))
      return
  }
  // The document must carry the entire CSS payload before the browser
  // discovers later requests. Only move our own exact, adjacent image hints,
  // and only after all metadata (in particular the viewport) has taken effect.
  const hint = c.imageHint
  const early =
    hint &&
    hint.at >= link.end &&
    doc.headAt !== undefined &&
    doc.headAt <= link.start &&
    hint.at + hint.tags.length <= doc.headEnd &&
    html.startsWith(hint.tags, hint.at) &&
    !html.slice(link.end, hint.at).trim()
      ? hint
      : undefined
  const late = doc.criticalRequests.filter(
    ({ at }) => at >= link.end && (!early || at < early.at || at >= early.at + early.tags.length),
  )
  const entryBytes = main?.type === 'chunk' ? Buffer.byteLength(main.code) : 0
  const prefixBytes =
    Buffer.byteLength(html.slice(0, link.start)) + (early ? Buffer.byteLength(early.tags) : 0)
  // Let ordinary eager images and deferred body scripts share one window.
  // Adding a blocking stylesheet request can cost more than the earlier
  // discovery of these resources is worth.
  const urgent = late.filter((item) => !item.secondary)
  const singleHero = urgent.length === 1 && urgent[0].image
  const estimates = forecast(compressed, prefixBytes, urgent.length, singleHero)
  const window = Math.min(...estimates.map((x) => x.budgetBytes))
  const reason =
    options.inlineCss === true
      ? 'explicit'
      : small
        ? 'direct-entry'
        : singleHero
          ? 'late-image'
          : urgent.length
            ? 'late-resource'
            : late.length
              ? 'deferred-resource'
              : entryBytes >= 384 * 1024
                ? 'entry-size'
                : graph && graph.staticChunks > 1
                  ? 'shared-entry'
                  : prefixBytes >= 16 * 1024
                    ? 'head-size'
                    : 'within-budget'
  const hardCap = entry ? 65536 : 32768
  const budgetBytes = small
    ? initialBudget
    : reason === 'explicit' || reason === 'within-budget'
      ? hardCap
      : Math.min(hardCap, window)
  const inline = compressed <= budgetBytes
  c.styleDecision = {
    action: inline ? 'inline' : 'external',
    reason,
    budgetBytes,
    entryBytes,
    gzipBytes: compressed,
    advancedHint: inline && !!early,
    prefixBytes,
    lateRequests: late.length,
    secondaryRequests: late.length - urgent.length,
    estimates,
  }
  if (!inline) return
  const suffix = early
    ? html.slice(link.end, early.at) + html.slice(early.at + early.tags.length)
    : html.slice(link.end)
  const next = html.slice(0, link.start) + (early?.tags ?? '') + '<style>' + css + '</style>' + suffix
  const hintEntry =
    small &&
    entry &&
    entryBytes >= 384 * 1024 &&
    ctx.modern &&
    options.coordinateEntry &&
    !c.routed &&
    !c.entryBoosted &&
    !early
      ? discoverEntry(ctx, doc, html, compressed)
      : undefined
  page.source = hintEntry ? next.slice(0, hintEntry.at) + hintEntry.tag + next.slice(hintEntry.at) : next
  for (const item of outputs) if (item.type === 'chunk') item.viteMetadata?.importedCss?.delete(filename)
  delete bundle[filename]
  c.inlinedStyle = { file: filename, bytes, gzipBytes: compressed, cached: hit }
}
