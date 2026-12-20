import { isUtf8 } from 'node:buffer'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { parse, type DefaultTreeAdapterMap } from 'parse5'
import type { Rollup } from 'vite'
import { describeCssMapping } from './css-mapping.js'
import { replaceFile } from './cache-files.js'
import { portable, deploymentHeaders } from './entry-style.js'
import { configure, fields, type AssetTallyOptions } from './config.js'
import type { Context } from './transform.js'

type Element = DefaultTreeAdapterMap['element']
export type StaticOptions = Pick<AssetTallyOptions, 'mode' | 'inlineCss' | 'renderBlocking'> & {
  base?: string
}
type Decision = {
  action: 'inline-css' | 'modulepreload'
  from: string
  to?: string
  reason: string
  gzipDelta?: number
}
type Source = {
  files: Map<string, string>
  chunks: Map<string, Rollup.OutputChunk>
  base: string
  stage: 'bundle' | 'external' | 'pending'
  generator: string
  signals: string[]
  blocked?: string
  css: boolean
  hints: boolean
  describeCss?: boolean
  save: (file: string, html: string) => Promise<void>
}
const gzip = (text: string) => gzipSync(text).length
const safePath = (path: string) =>
  !!path && !/[\\?#%:\0]/.test(path) && path.split('/').every((p) => p && p !== '.' && p !== '..')
const attr = (el: Element, k: string) => el.attrs.find((a) => a.name === k)?.value
const local = (url: string, base: string) =>
  url.startsWith(base) && safePath(url.slice(base.length)) ? url.slice(base.length) : ''

// A plugin name protects the client pass, but only a manifest emitted in
// this very bundle can confer ownership of generated pages.
function sidePages(s: Source) {
  if (s.generator !== 'sidepages' || s.stage !== 'bundle') return
  try {
    const site = JSON.parse(s.files.get('sidepages.json') ?? '')
    if (
      site.version !== 1 ||
      site.base !== s.base ||
      !site.pages ||
      typeof site.pages !== 'object' ||
      Array.isArray(site.pages) ||
      !Array.isArray(site.staticScopes)
    )
      return
    const routes = new Map<string, string>()
    for (const [url, file] of Object.entries(site.pages)) {
      if (
        typeof file !== 'string' ||
        !url.startsWith('/') ||
        !url.endsWith('/') ||
        !safePath(file) ||
        file !== decodeURIComponent(url.slice(1)) + 'index.html' ||
        !s.files.has(file) ||
        routes.has(file)
      )
        return
      routes.set(file, url)
    }
    if (site.notFound !== null) {
      if (site.notFound !== '404.html' || !s.files.has(site.notFound)) return
      routes.set(site.notFound, '/404.html')
    }
    if (site.spa !== null) {
      const { fallback, scope } = site.spa
      if (
        typeof fallback !== 'string' ||
        typeof scope !== 'string' ||
        !safePath(fallback) ||
        !s.files.has(fallback) ||
        routes.has(fallback)
      )
        return
      routes.set(fallback, 'spa-fallback')
    }
    return routes
  } catch {
    return
  }
}

function inspect(file: string, html: string, s: Source, route?: string) {
  const doc = parse(html, { sourceCodeLocationInfo: true })
  const nodes: DefaultTreeAdapterMap['node'][] = [doc]
  const elements: Element[] = []
  for (const node of nodes) {
    if ('tagName' in node) elements.push(node)
    if ('childNodes' in node) for (const child of node.childNodes) nodes.push(child)
  }
  const head = elements.find((e) => e.tagName === 'head')
  const end = head?.sourceCodeLocation?.endTag?.startOffset
  const links = elements.filter((e) => e.tagName === 'link')
  const styles = links.filter((l) => attr(l, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet'))
  const scripts = elements.filter(
    (e) => e.tagName === 'script' && !/^application\/(ld\+)?json$/i.test(attr(e, 'type') ?? ''),
  )
  const script = scripts[0]
  const src = (script && attr(script, 'src')) || ''
  const entry = s.chunks.get(local(src, s.base))
  const roots = elements.filter((e) => attr(e, 'id') === 'sidepages-root')
  const fallback = route === 'spa-fallback'
  const verified =
    !!route &&
    !fallback &&
    roots.length === 1 &&
    roots[0].parentNode === script?.parentNode &&
    roots[0].tagName === 'div' &&
    elements.some(
      (e) =>
        e.tagName === 'script' &&
        attr(e, 'type') === 'application/json' &&
        e.parentNode === script.parentNode,
    ) &&
    scripts.length === 1 &&
    attr(script, 'type') === 'module' &&
    entry?.isEntry &&
    /^\0virtual:sidepages\/hydrate-\d+\.js$/.test(entry.facadeModuleId ?? '')
  const islands = elements.some((e) => e.tagName === 'astro-island' || attr(e, 'data-island') !== undefined)
  const astro = elements.some(
    (e) => e.tagName === 'astro-island' || e.attrs.some((a) => a.name.startsWith('data-astro-cid-')),
  )
  const boundary = fallback
    ? 'spa'
    : verified
      ? '#sidepages-root'
      : islands
        ? 'partial'
        : scripts.length || roots.length
          ? s.signals.some((x) => x.endsWith(':document'))
            ? 'document'
            : 'unknown'
          : 'none'
  const managed =
    elements.some(
      (e) =>
        e.tagName === 'meta' &&
        attr(e, 'charset') !== undefined &&
        attr(e, 'charset')?.toLowerCase() !== 'utf-8',
    ) ||
    (head?.attrs.length ?? 0) > 0 ||
    elements.some(
      (e) =>
        e.tagName === 'base' ||
        e.attrs.some((a) =>
          /^(?:nonce|integrity|data-react-helmet|data-rh|data-hid|data-vite-dev-id|data-precedence|on\w+)$/i.test(
            a.name,
          ),
        ) ||
        attr(e, 'http-equiv')?.toLowerCase() === 'content-security-policy' ||
        attr(e, 'property') === 'csp-nonce',
    )
  const reason =
    s.blocked ??
    (s.stage === 'pending'
      ? 'final-html-unavailable'
      : s.stage === 'bundle' && !route
        ? 'unconfirmed-route'
        : fallback
          ? 'spa-fallback'
          : !head || !end || managed
            ? 'managed-head'
            : !verified && boundary !== 'none'
              ? 'protected-document'
              : undefined)
  return {
    file,
    html,
    route,
    boundary,
    reason,
    astro,
    styles: styles.map((link) => ({
      href: attr(link, 'href') ?? '',
      pos: link.sourceCodeLocation?.startTag,
      managed: link.parentNode !== head || link.attrs.length !== 2 || attr(link, 'rel') !== 'stylesheet',
    })),
    links: links.map((link) => attr(link, 'href') ?? ''),
    end,
    entry: verified ? entry : undefined,
    scriptAt: script?.sourceCodeLocation?.startOffset,
    managedScript: script?.attrs.length !== 2,
  }
}

// Only the tiny forwarding modules behind several serial import edges.
// Never walk dynamicImports or try to guess a framework's lazy route.
function analyzeEntry(entry: Rollup.OutputChunk, s: Source) {
  const depths = new Map([[entry, 0]])
  for (const [chunk, depth] of depths)
    for (const id of chunk.imports) {
      const next = s.chunks.get(id)
      if (next && !depths.has(next)) depths.set(next, depth + 1)
    }
  const styles = new Set<string>()
  const candidates = []
  for (const [chunk, depth] of depths) {
    for (const name of chunk.viteMetadata?.importedCss ?? []) styles.add(name)
    if (depth < 3 || Buffer.byteLength(chunk.code) > 6144) continue
    const children = chunk.imports
      .map((id) => s.chunks.get(id))
      .filter((x): x is Rollup.OutputChunk => !!x && (depths.get(x) ?? 0) > depth)
    if (children.length)
      candidates.push({
        chunk,
        fanout: children.length,
        bytes: children.reduce((n, x) => n + Buffer.byteLength(x.code), 0),
      })
  }
  // Leave room in the connection pool for styles and direct imports. Break
  // one wide dependency chain and one with a large outstanding transfer.
  const wide = candidates.sort((a, b) => b.fanout - a.fanout).shift()
  const heavy = candidates.sort((a, b) => b.bytes - a.bytes).shift()
  const hints = [entry]
  if (wide) hints.push(wide.chunk)
  if (heavy) hints.push(heavy.chunk)
  return { styles, hints, staticChunks: depths.size }
}

async function optimize(s: Source) {
  const routes = sidePages(s)
  const docs = [...s.files]
    .filter(([file]) => file.endsWith('.html'))
    .map(([file, html]) => inspect(file, html, s, routes?.get(file)))
  // Resolve aliases for collision checks only. Rewrite absolute local URLs only.
  function reference(href: string, file: string) {
    try {
      const url = new URL(href, new URL(s.base + file, 'https://local.invalid'))
      return decodeURIComponent(url.pathname)
    } catch {
      return ''
    }
  }
  if (s.stage === 'external' && docs.some((doc) => doc.astro)) {
    s.generator = 'astro'
    s.signals.push('astro-markup')
  }
  const uses = new Map<string, number>()
  for (const doc of docs)
    for (const link of doc.links) {
      const href = reference(link, doc.file)
      uses.set(href, (uses.get(href) ?? 0) + 1)
    }
  const scripts = [...s.files].filter(([name]) => /\.[cm]?js$/.test(name)).map(([, text]) => text)
  const pages = []
  for (const doc of docs) {
    const { file, html, styles, route, boundary, reason, entry } = doc
    const graph = entry && analyzeEntry(entry, s)
    const decisions: Decision[] = []
    let next = html,
      removed = 0,
      budget = 4096
    for (const link of [...styles].reverse()) {
      const { href, pos } = link,
        name = local(href, s.base),
        css = s.files.get(name)
      const candidate: Decision = { action: 'inline-css', from: href, reason: 'applied' }
      decisions.push(candidate)
      if (reason) candidate.reason = reason
      else if (!s.css || html.includes('<style data-assettally>')) candidate.reason = 'disabled'
      else if (link.managed || !pos) candidate.reason = 'managed-link'
      else if (!css || !name.endsWith('.css')) candidate.reason = 'unresolved-css'
      else if (uses.get(href) !== 1) candidate.reason = 'shared-or-preloaded'
      else if (graph && !graph.styles.has(name)) candidate.reason = 'outside-static-graph'
      else if (scripts.some((code) => code.includes(name.split('/').at(-1)!)))
        candidate.reason = 'runtime-reference'
      else if (Buffer.byteLength(css) > 32768 || gzip(css) > budget) candidate.reason = 'inline-budget'
      else {
        const tokens = portable(css)
        if (!tokens || tokens.nestedImport || /@(?:namespace|font-face)\b/i.test(css))
          candidate.reason = 'css-dependency'
        else {
          const updated =
            next.slice(0, pos.startOffset) +
            '<style data-assettally>' +
            css +
            '</style>' +
            next.slice(pos.endOffset)
          candidate.gzipDelta = gzip(updated) - gzip(next) - gzip(css)
          if (candidate.gzipDelta > 0) candidate.reason = 'gzip-regression'
          else {
            next = updated
            budget -= gzip(css)
            candidate.to = 'style'
            removed++
          }
        }
      }
    }
    let gzipLeadBytes: number | undefined
    if (graph) {
      const at = doc.scriptAt
      gzipLeadBytes = at ? gzip(html.slice(0, at)) : 0
      let tags = ''
      for (const chunk of graph.hints) {
        const url = s.base + chunk.fileName
        const skip =
          reason ??
          (!s.hints
            ? 'disabled'
            : gzipLeadBytes < 14 * 1024
              ? 'early-entry'
              : doc.managedScript || !/^\/(?!\/)[\w./-]+\.m?js$/.test(url)
                ? 'managed-script'
                : doc.links.some((link) => reference(link, file) === url)
                  ? 'existing-hint'
                  : undefined)
        decisions.push({
          action: 'modulepreload',
          from: url,
          reason: skip ?? 'applied',
          to: skip ? undefined : url,
        })
        if (!skip) tags += '<link rel="modulepreload" crossorigin href="' + url + '">'
      }
      if (tags) {
        const at = doc.end! + next.length - html.length
        next = next.slice(0, at) + tags + next.slice(at)
      }
    }
    let failure: string | undefined
    if (next !== html)
      try {
        await s.save(file, next)
      } catch (e) {
        failure = String(e)
        next = html
        removed = 0
        for (const d of decisions)
          if (d.to) {
            delete d.to
            d.reason = 'write-failed'
          }
      }
    pages.push({
      file,
      route,
      boundary,
      body: 'preserved',
      imageAndFontHints: 'unsupported-in-static-pass',
      reason,
      failure,
      entry: entry?.fileName,
      staticChunks: graph?.staticChunks,
      gzipLeadBytes,
      decisions,
      htmlDelta: Buffer.byteLength(next) - Buffer.byteLength(html),
      estimatedRequestDelta: -removed,
    })
  }
  const cssMapping =
    s.describeCss && routes
      ? describeCssMapping(
          docs
            .filter((d) => d.route && d.route !== 'spa-fallback')
            .map((d) =>
              d.styles.map((link) => {
                const file = local(link.href, s.base)
                return !link.managed && file.endsWith('.css') && s.files.has(file) ? file : undefined
              }),
            ),
          s.files,
          s.chunks,
        )
      : undefined
  const decisions = pages.flatMap((p) => p.decisions)
  const applied = decisions.filter((d) => d.to).length,
    failed = decisions.filter((d) => d.reason === 'write-failed').length
  return {
    stage: s.stage,
    generator: routes ? 'sidepages' : s.generator === 'sidepages' ? 'unknown' : s.generator,
    signals: s.signals,
    cssMapping,
    manifest: routes ? 'sidepages-v1' : undefined,
    htmlAvailable: s.stage !== 'pending' && pages.length > 0,
    finalHtml: pages.length > 0 && (s.stage === 'external' || !!routes),
    bodyRewrites: false,
    candidates: decisions.length,
    applied,
    failed,
    skipped: decisions.length - applied - failed,
    htmlDelta: pages.reduce((n, p) => n + p.htmlDelta, 0),
    estimatedRequestDelta: pages.reduce((n, p) => n + p.estimatedRequestDelta, 0),
    pages,
  }
}
export type StaticReport = Awaited<ReturnType<typeof optimize>>

export async function optimizeBundle(ctx: Context, bundle: Rollup.OutputBundle, settings: AssetTallyOptions) {
  const { config, options } = ctx
  const files = new Map<string, string>(),
    chunks = new Map<string, Rollup.OutputChunk>()
  for (const item of Object.values(bundle)) {
    if (item.type === 'chunk') {
      chunks.set(item.fileName, item)
      files.set(item.fileName, item.code)
    } else if (
      /\.(?:html|css|[cm]?js)$|^sidepages\.json$/.test(item.fileName) &&
      (typeof item.source === 'string' || isUtf8(item.source))
    )
      files.set(item.fileName, Buffer.from(item.source).toString())
  }
  const headers = [config.server.headers, config.preview.headers].some(
    (x) => x && Object.keys(x).some((k) => /content-security-policy/i.test(k)),
  )
  const blocked =
    settings.mode === 'audit'
      ? 'audit'
      : !options.renderBlocking || settings.include || settings.exclude
        ? 'disabled'
        : config.experimental.renderBuiltUrl ||
            config.build.sourcemap ||
            !/^\/(?!\/)[\w/-]*$/.test(config.base)
          ? 'custom-output'
          : config.html?.cspNonce || headers || (await deploymentHeaders(config))
            ? 'deployment-policy'
            : undefined
  return optimize({
    files,
    chunks,
    base: config.base,
    stage: settings.ssg === 'external' ? 'pending' : 'bundle',
    generator: ctx.generator ?? 'unknown',
    signals: ctx.signals ?? [],
    blocked,
    css: !!options.inlineCss,
    describeCss: options.report === 'detailed' && settings.analyze?.css !== false,
    hints: config.build.modulePreload !== false && options.coordinateEntry,
    async save(file, html) {
      const asset = bundle[file]
      if (asset?.type !== 'asset') throw Error('Missing HTML asset')
      asset.source = html
    },
  })
}

// Only files enumerated under the supplied deployment root are considered.
// No manifest paths are opened and no CSS asset is removed or overwritten.
export async function optimizeStaticPages(directory: string, options: StaticOptions = {}) {
  fields(options, ['mode', 'inlineCss', 'renderBlocking', 'base'], 'static options')
  const { base = '/', ...settings } = options
  const policyOptions = configure(settings)
  const root = resolve(directory)
  if (!(await lstat(root)).isDirectory()) throw Error('Expected an output directory, not a symlink')
  const files = new Map<string, string>()
  let policy = false
  async function scan(dir: string, prefix: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name),
        name = prefix + entry.name
      if (entry.isSymbolicLink()) throw Error('Symlink in output: ' + name)
      if (entry.isDirectory()) await scan(path, name + '/')
      else if (entry.isFile()) {
        if (/^(?:_headers|\.htaccess|netlify\.toml|vercel\.json)$/.test(entry.name)) policy = true
        if (!/\.(?:html|css|[cm]?js)$/.test(name)) continue
        const data = await readFile(path)
        if (isUtf8(data)) files.set(name, data.toString())
      }
    }
  }
  await scan(root, '')
  return optimize({
    files,
    chunks: new Map(),
    base,
    stage: 'external',
    generator: 'unknown',
    signals: ['external-output'],
    blocked:
      options.mode === 'audit'
        ? 'audit'
        : options.renderBlocking === false || !/^\/(?!\/)[\w/-]*$/.test(base)
          ? 'disabled'
          : policy
            ? 'deployment-policy'
            : undefined,
    css: !!policyOptions.inlineCss,
    hints: false,
    async save(file, html) {
      await replaceFile(join(root, file), html)
    },
  })
}
