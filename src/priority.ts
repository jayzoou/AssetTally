import { basename, dirname, posix, resolve } from 'node:path'
import type { Rollup } from 'vite'
import { nativeId, type Context, type RecordLine } from './transform.js'
import type { Site } from './sources.js'
import type { Result } from './images.js'

type Candidate = { row: RecordLine; result: Result; original: string; id: string; syntax: Site['syntax'] }
export type Critical = {
  rootView?: string
  rootHero?: string
  gated?: { source: string; offset: number; meta: string }
  manifestGroups: {
    importer: string
    manifest: string
    files: string[]
    bytes: number
    concurrency: number
  }[]
  readGroups: { importer: string; files: string[]; bytes: number }[]
  loaders: Map<string, string>
  logos: Map<string, string>
  loadingLogo?: string
  styleManaged?: boolean
  imageHint?: { at: number; tags: string }
  entryDiscovery?: {
    action: 'preload' | 'unchanged'
    reason: 'late-entry' | 'already-early' | 'short-transfer' | 'managed' | 'response-budget'
    leadBytes: number
    gzipLeadBytes?: number
    script: string
  }
  entryDependency?: {
    script: string
    stylesheet: string
    staticChunks: number
    competingRequests: number
    documentBytes: number
    direct: boolean
    nestedImport: boolean
  }
  styleDecision?: {
    action: 'inline' | 'external'
    reason:
      | 'late-image'
      | 'late-resource'
      | 'entry-size'
      | 'head-size'
      | 'within-budget'
      | 'explicit'
      | 'deferred-resource'
      | 'shared-entry'
      | 'direct-entry'
    prefixBytes: number
    lateRequests: number
    secondaryRequests: number
    estimates: { profile: 'slow' | 'mobile' | 'fast'; transferMs: number; budgetBytes: number }[]
    gzipBytes: number
    budgetBytes: number
    entryBytes: number
    advancedHint: boolean
  }
  inlinedStyle?: { file: string; bytes: number; gzipBytes: number; cached: boolean }
  lateModules: Set<string>
  canvasStyles: Map<string, Set<string>>
  reservedCanvases: { importer: string; selector: string }[]
  overlays: { importer: string; selector: string }[]
  loaderProofs: Map<string, import('./stability.js').LoaderProof>
  backgroundFiles: Map<RecordLine, string>
  lateImages: Map<RecordLine, string>
  page?: string
  document?: { code: string; doc: ReturnType<typeof import('./markup.js').htmlSites> }
  plan?: import('./entry.js').EntryPlan
  fontInputs?: Map<string, string>
  texts: Map<string, import('./fonts.js').TextRun[]>
  fontSkipped?: 'vary-origin'
  font?: import('./fonts.js').FontHint
  entryBoosted?: boolean
  blocks: Set<string>
  heroes: Set<string>
  sheets: Set<string>
  routed: boolean
  managed: boolean
  candidates: Candidate[]
}

const hero = /(?:^|[\s.#_-])(?:hero|masthead|banner)(?:$|[\s._-]|image|section|widget)/i
const hidden =
  /(?:^|\s)(?:hidden|invisible|sr-only|opacity-0)(?:\s|$)|display\s*:\s*none|visibility\s*:\s*hidden/i

// Signals must come from a real image or a top-level HTML block. Asset
// filenames alone commonly identify unused slides, previews and icons.
export function consider(
  ctx: Context,
  site: Site,
  row: RecordLine,
  result: Result,
  original: string,
  id: string,
) {
  const c = ctx.critical
  if (
    !c.page ||
    c.managed ||
    result.width! < 480 ||
    result.height! < 200 ||
    site.attrs.some((a) => /^(loading|fetchpriority|referrerpolicy|hidden|aria-hidden)$/i.test(a.name))
  )
    return false
  if (site.attrs.some((a) => a.name === 'style' && a.dynamic)) return false
  const component = site.syntax === 'vue' || site.syntax === 'jsx'
  let signal = component && hero.test(basename(id))
  if (site.syntax === 'css') {
    const selector = site.background?.selector
    if (!selector || !hero.test(selector) || !c.heroes.has(selector) || (!c.sheets.has(id) && c.page !== id))
      return false
    signal = true
  }
  if (/^\d+px$/.test(result.sizes ?? '') && parseInt(result.sizes!) < 240) return false
  for (let f = site.frame; f; f = f.parent) {
    if (
      site.syntax === 'html' &&
      f.parent?.item.tag === 'body' &&
      f.parent.children
        .slice(0, f.parent.children.indexOf(f.item))
        .some((x) => !/^(?:nav|header|h1|hgroup|img)$/.test(x.tag))
    )
      return false
    if (/^(?:noscript|dialog|template|footer|aside|nav|details)$/i.test(f.item.tag)) return false
    if (
      f.item.attrs.some(
        (a) =>
          /^(hidden|aria-hidden)$/i.test(a.name) ||
          (/^(class|className|style)$/.test(a.name) && hidden.test(a.value ?? '')),
      )
    )
      return false
    if (f.item.attrs.some((a) => /^(id|class|className)$/.test(a.name) && hero.test(a.value ?? '')))
      signal = true
  }
  if (site.attrs.some((a) => /^(class|className|style)$/.test(a.name) && hidden.test(a.value ?? '')))
    return false
  if (
    !signal &&
    !site.attrs.some((a) => /^(id|class|className|alt)$/.test(a.name) && hero.test(a.value ?? ''))
  )
    return false
  if (c.plan?.hero === id && c.plan.asset === original && component) {
    c.candidates.push({ row, result, original, id, syntax: site.syntax })
    row.priority = 'high'
    return true
  }
  if (c.routed && component) {
    // A route may never be visited. Only raise the priority at mount.
    if (site.syntax === 'vue' && hero.test(basename(id)) && !c.candidates.some((x) => x.id === id)) {
      c.candidates.push({ row, result, original, id, syntax: site.syntax })
      row.priority = 'high'
      return true
    }
    return false
  }
  c.candidates.push({ row, result, original, id, syntax: site.syntax })
  return false
}

// Limit lazy loading to a portrait section after a header and two
// content sections. Never infer this from a file name or source order.
function isLatePortrait(site: Site) {
  for (let f = site.frame?.parent; f; f = f.parent) {
    if (
      !/^(?:div|article|figure|section|li|ul)$/.test(f.item.tag) ||
      f.item.attrs.some(
        (a) =>
          /^(?:hidden|aria-hidden|style|on.*)$/.test(a.name) ||
          (a.name === 'class' && /(?:carousel|slider|fixed|sticky|absolute|hidden)/i.test(a.value ?? '')),
      )
    )
      return false
    if (f.parent?.item.tag !== 'body') continue
    if (
      f.item.tag !== 'section' ||
      !f.item.attrs.some(
        (a) =>
          /^(?:id|class)$/.test(a.name) &&
          /(?:^|\s)(?:testimonials|reviews|team)(?:\s|$)/i.test(a.value ?? ''),
      )
    )
      return false
    const earlier = f.parent.children.slice(0, f.parent.children.indexOf(f.item))
    const masthead = earlier.findIndex(
      (x) =>
        x.tag === 'header' && x.attrs.some((a) => /^(?:id|class)$/.test(a.name) && hero.test(a.value ?? '')),
    )
    return masthead >= 0 && earlier.slice(masthead + 1).filter((x) => x.tag === 'section').length >= 2
  }
  return false
}

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Resolve through Vite's final assets. Never predict hash names or emit a
// second copy, and never preload a file from a lazy chunk or removed module.
export async function preload(ctx: Context, bundle: Rollup.OutputBundle) {
  const c = ctx.critical
  if (
    !ctx.enabled ||
    !c.page ||
    (!ctx.options.fontBudget && !c.candidates.length && !c.plan && !c.logos.size)
  )
    return
  // A routed page never promotes component images, fonts or loader
  // logos here. Skip the output graph when it has no static candidate.
  if (c.routed && !c.candidates.some((x) => x.syntax === 'html' || x.syntax === 'css')) return
  const outputs = Object.values(bundle)
  const fontEnabled =
    ctx.options.fontBudget > 0 && outputs.some((x) => x.type === 'asset' && x.fileName.endsWith('.woff2'))
  if (!fontEnabled && !c.candidates.length && !c.plan && !c.logos.size) return
  const pages = outputs.filter((x) => x.fileName.endsWith('.html'))
  const page = pages[0]
  if (pages.length !== 1 || page?.type !== 'asset' || typeof page.source !== 'string') return
  let html = page.source
  if (/<base\b/i.test(html)) return
  const base = ctx.config.base
  if (base !== './' && base !== '' && !/^\/(?!\/)/.test(base)) return
  const { htmlSites } = await import('./markup.js')
  const doc = htmlSites(html)
  let at = doc.headAt
  if (at === undefined) return
  const files = new Map<string, string>()
  const eager = new Set<string>()
  const queue = new Set(outputs.filter((x) => x.type === 'chunk' && x.isEntry))
  let router = c.routed
  for (const chunk of queue) {
    if (chunk.type !== 'chunk') continue
    for (const file of chunk.imports) if (bundle[file]) queue.add(bundle[file])
    for (const id of Object.keys(chunk.modules)) {
      if (/(?:^|\/)(?:react-router(?:-dom)?|vue-router|@tanstack\/react-router)\//.test(id)) router = true
      if (chunk.modules[id].renderedLength !== 0) eager.add(nativeId(id))
    }
  }
  for (const x of outputs)
    if (x.type === 'asset')
      for (const src of x.originalFileNames ?? []) {
        files.set(resolve(ctx.config.root, src), x.fileName)
      }
  const entry = doc.modules[0]
  const coordinated =
    c.plan &&
    !router &&
    eager.has(c.plan.hero) &&
    c.candidates.some((x) => x.id === c.plan?.hero && x.row.priority === 'high') &&
    ctx.rows.some((r) => r.deferred)
  if (coordinated && doc.modules.length === 1 && !entry.managed && entry.start >= at) {
    const position = entry.start + 7
    html = html.slice(0, position) + ' fetchpriority="high"' + html.slice(position)
    page.source = html
    c.entryBoosted = true
  }
  if (fontEnabled && !router && !doc.fontManaged && c.fontInputs?.size) {
    const { collect } = await import('./fonts.js')
    for (const [id, code] of c.fontInputs) {
      if (!eager.has(id)) continue
      try {
        const file = id.endsWith('.vue')
          ? undefined
          : (await import('./sources.js')).program(code, id.endsWith('.tsx'), true)
        const runs = await collect(code, id, ctx.config.root, async () => undefined, file)
        if (runs.length) c.texts.set(id, runs)
      } catch {
        /* An unsupported template cannot nominate a font. */
      }
    }
  }
  if (fontEnabled && !router && !doc.fontManaged && (c.texts.size || doc.textRuns.length)) {
    const { chooseFont, variesByOrigin } = await import('./fonts.js')
    const runs = [
      ...doc.textRuns,
      ...[...c.texts]
        .filter(([id]) => eager.has(id))
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([, texts]) => texts),
    ]
    const hint = chooseFont(bundle, doc, page.fileName, base, runs, ctx.options.fontBudget)
    if (hint && (ctx.options.fontVaryOrigin ?? (await variesByOrigin(ctx.config, bundle)))) {
      c.fontSkipped = 'vary-origin'
    } else if (hint) {
      const tag =
        '<link rel="preload" as="font" type="font/woff2" crossorigin href="' + escape(hint.href) + '">'
      html = html.slice(0, at) + tag + html.slice(at)
      page.source = html
      at += tag.length
      c.font = hint
    }
  }
  if (
    !ctx.options.priority ||
    c.managed ||
    coordinated ||
    /<link\b[^>]*\bas\s*=\s*["']?image\b|<img\b[^>]*\bfetchpriority\s*=\s*["']?high\b/i.test(html)
  )
    return
  // A small SVG used by the load gate may already be declared as the
  // favicon. An icon link alone is not an early image request.
  if (
    !router &&
    !c.candidates.length &&
    doc.modules.length === 1 &&
    !entry.managed &&
    c.logos.size === 1 &&
    [...c.loaders].some(([id, logo]) => eager.has(id) && c.logos.has(logo))
  ) {
    const [id, src] = [...c.logos][0]
    const href = base + src.slice(1)
    if (eager.has(id) && doc.icons.includes(href) && /^\/(?!\/)[\w/-]*$/.test(base)) {
      const { smallPublic } = await import('./blocking.js')
      if (await smallPublic(ctx, src, 8192).catch(() => undefined)) {
        const tag = '<link rel="preload" as="image" href="' + escape(href) + '">'
        page.source = html.slice(0, at) + tag + html.slice(at)
        c.loadingLogo = href
      }
    }
  }
  const choices = c.candidates.filter(
    (x) => x.syntax === 'html' || x.syntax === 'css' || (!router && eager.has(x.id)),
  )
  if (choices.length !== 1) return
  const { result: r, original, row } = choices[0]
  // Shared URLs are safe only if all uses resolve to the same single
  // output. Prefer early discovery when multiple eager images compete.
  let shared = false
  if (row.kind === 'background') {
    const others = ctx.rows.filter((x) => x !== row && x.asset === row.asset)
    if (others.length) {
      shared = true
      const path = c.backgroundFiles.get(row)
      if (!path || others.some((x) => c.backgroundFiles.get(x) !== path) || c.lateImages.size < 2) return
    }
  }
  const url = (path: string) => {
    const file = files.get(path)
    if (!file || /[\s"'<>?#%,&\\]/.test(file)) return
    return base === './' || !base ? posix.relative(dirname(page.fileName), file) : base + file
  }
  const fallback =
    url(r.full?.path ?? original) ??
    (!r.full && row.public && base === '/' && ctx.config.publicDir && ctx.config.build.copyPublicDir
      ? '/' + posix.relative(ctx.config.publicDir.replaceAll('\\', '/'), original.replaceAll('\\', '/'))
      : undefined)
  if (!fallback || /[\s,"'<>?#%&\\]/.test(fallback)) return
  const variants = (r.variants ?? []).map((v) => url(v.path))
  if (variants.some((x) => !x)) return
  const link = '<link rel="preload" as="image" fetchpriority="high" '
  let tags: string
  if (r.background) {
    const media = escape(r.background.media)
    tags =
      link +
      'href="' +
      escape(variants[0]!) +
      '" media="' +
      media +
      '">' +
      link +
      'href="' +
      escape(fallback) +
      '" media="not all and ' +
      media +
      '">'
  } else if (r.variants?.length && r.sizes) {
    // No href for responsive preloads. A browser without imagesrcset
    // support should wait for the image rather than download the fallback.
    const list = r.variants.map((v, i) => variants[i] + ' ' + v.width + 'w')
    list.push(fallback + ' ' + r.width + 'w')
    tags = link + 'imagesrcset="' + escape(list.join(', ')) + '" imagesizes="' + escape(r.sizes) + '">'
  } else tags = link + 'href="' + escape(fallback) + '">'
  // Schedule the background only with a matching group of noncritical
  // images. Match final URLs again after Vite and other HTML transforms.
  if (shared) {
    if (doc.headEnd === undefined) return
    at = doc.headEnd
    if (router || doc.modules.length || c.font || r.background || r.variants?.length) return
    const late = new Map<string, RecordLine | null>()
    for (const [line, path] of c.lateImages) {
      const key = url(path)
      if (key) late.set(key, late.has(key) ? null : line)
    }
    const pending: { at: number; attrs: string; line: RecordLine }[] = []
    for (const site of doc.sites) {
      if (
        site.syntax !== 'html' ||
        site.protected ||
        site.attrs.some((a) => !/^(?:src|class|alt|width|height|title)$/.test(a.name))
      )
        continue
      const src = site.attrs.find((a) => a.name === 'src')
      const line = late.get(src?.value ?? '')
      if (
        !src ||
        !line?.dimensions ||
        !isLatePortrait(site) ||
        !/^src\s*=\s*["']/i.test(html.slice(src.start, src.end)) ||
        site.attrs.some(
          (a) =>
            a.name === 'class' && /(?:carousel|slider|fixed|sticky|absolute|hidden)/i.test(a.value ?? ''),
        )
      )
        continue
      const width = site.attrs.find((a) => a.name === 'width'),
        height = site.attrs.find((a) => a.name === 'height')
      const [w, h] = line.dimensions
      if (width || height) {
        if (!width?.value || !height?.value || +width.value !== +height.value || +width.value <= 0) continue
      } else if (
        !site.attrs.some((a) => a.name === 'class' && /(?:^|\s)img-fluid(?:\s|$)/.test(a.value ?? '')) ||
        !outputs.some(
          (x) =>
            x.type === 'asset' &&
            x.fileName.endsWith('.css') &&
            /\.img-fluid\s*\{(?:[^{}]*;)?\s*height\s*:\s*auto\b/.test(String(x.source)),
        )
      )
        continue
      pending.push({
        at: src.start,
        attrs: 'loading="lazy" ' + (width ? '' : 'width="' + w + '" height="' + h + '" '),
        line,
      })
    }
    if (pending.length < 2 || new Set(pending.map((x) => x.line)).size !== pending.length) return
    for (const x of pending.reverse()) {
      html = html.slice(0, x.at) + x.attrs + html.slice(x.at)
      x.line.deferred = true
    }
  }
  // The viewport meta must be effective before the parser selects a density.
  page.source = html.slice(0, at) + tags + html.slice(at)
  c.imageHint = { at, tags }
  row.priority = 'preload'
}
