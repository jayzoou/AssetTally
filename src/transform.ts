import { readSmall as readFile } from './cache-files.js'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep, dirname } from 'node:path'
import type MagicString from 'magic-string'
import { createRequire } from 'node:module'
import type { ResolvedConfig } from 'vite'
import { type Config, type Use } from './config.js'
import { minimumBytes } from './threshold.js'
import type { Encoder, Result } from './images.js'
import type { Styles, Layout } from './layout.js'
import type { Site } from './sources.js'

const load = createRequire(import.meta.url)
export const slash = (s: string) => s.split(sep).join('/')
// Keep virtual identifiers and query strings opaque at the Vite boundary.
export function nativeId(id: string) {
  if (sep === '/' || !isAbsolute(id)) return id
  const end = id.search(/[?#]/)
  return end < 0 ? id.replaceAll('/', sep) : id.slice(0, end).replaceAll('/', sep) + id.slice(end)
}
export function inside(root: string, path: string) {
  const rel = relative(root, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}
export type Resolver = (id: string, importer: string) => Promise<string | undefined>
export type RecordLine = Partial<Use> & {
  importer: string
  line: number
  column: number
  status: string
  reason?: string
  rules?: string[]
  methods?: string[]
  dataSource?: 'map' | 'v-for' | 'object' | 'runtime'
  runtimeKey?: string
  runtimeFile?: string
  originalBytes?: number
  replacementBytes?: number
  publicBudget?: number
  widths?: number[]
  layout?: Layout
  sizes?: string
  priority?: 'preload' | 'high' | 'route-decode'
  deferred?: boolean
  deferredSlide?: boolean
  scheduling?: 'late' | 'dialog'
  scheduledSource?: string
  background?: Result['background']
  threshold?: Result['threshold']
  dimensions?: [number, number]
  webpQuality?: number
  jpegQuality?: number
  variants?: { width: number; bytes: number; format: string }[]
  variantsBytes?: number
  parameters?: object
  sources?: object
  reasons?: string[]
  protection?: string[]
  retainedSrc?: boolean
  swap?: 'responsive' | 'fallback'
  swapSources?: { asset: string; bytes: number; widths: number[]; jpegQuality?: number }[]
}
export interface Context {
  interactions?: import('./interactions.js').Interactions
  project?: import('./project-cache.js').ProjectCache
  clock?: import('./timing.js').BuildClock
  critical: import('./priority.js').Critical
  config: ResolvedConfig
  styles: Styles
  options: Config
  enabled: boolean
  checked?: Map<string, string>
  fastModules: number
  buildTier?: 'graph'
  skippedPrepass?: 'no-raster' | 'below-floor' | 'no-consumer'
  modern: boolean
  signals?: string[]
  generator?: string
  staticPages?: import('./static-pages.js').StaticReport
  hydration: boolean
  hydrationSource?: import('./timing.js').HydrationSource
  bridges: import('./bridges.js').Bridges
  components: import('./components.js').ComponentCache
  encoder: Encoder
  runtime?: import('./runtime.js').Runtime
  protectedFiles: Set<string>
  rows: RecordLine[]
  parsed: Map<string, import('./sources.js').ParsedJsx>
  emitted: Set<string>
  replacements: Map<string, Set<string>>
  batchThemes?: boolean
  themeBatches?: number
  batchedStyles?: number
  sharedThemes?: number
  verifiedThemes?: number
  keepPublic?: Set<string>
  publicCopies?: { file: string; before: number; after: number }[]
  pruned: { asset: string; file: string; bytes: number }[]
}

async function regular(path: string) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function resolveAsset(c: ResolvedConfig, url: string, id: string, resolver: Resolver) {
  if (!url || /[?#\\\0]|^(?:[a-z][\w+.-]*:|\/\/)/i.test(url)) return
  try {
    url = decodeURIComponent(url)
  } catch {
    return
  }
  if (/[?#\\\0]/.test(url)) return
  let path: string | undefined
  if (url.startsWith('/')) {
    if (c.publicDir) {
      const file = resolve(c.publicDir, '.' + url)
      if (inside(c.publicDir, file) && (await regular(file))) path = file
    }
    path ??= resolve(c.root, '.' + url)
  } else {
    const file = resolve(dirname(id), url)
    path = (await regular(file)) ? file : await resolver(url, id)
  }
  if (!path || !isAbsolute(path) || /[?#\0]/.test(path) || !inside(c.root, path)) return
  const canonical = await realpath(path).catch(() => undefined)
  if (
    !canonical ||
    !inside(c.root, canonical) ||
    /\/(?:node_modules|\.git|\.assettally)\//.test(slash(canonical))
  )
    return
  if (inside(resolve(c.root, c.build.outDir), canonical) || !(await regular(canonical))) return
  return {
    path: canonical,
    asset: slash(relative(c.root, canonical)),
    public: !!c.publicDir && inside(c.publicDir, canonical),
  }
}

export async function sourceAsset(
  c: ResolvedConfig,
  src: Site['attrs'][number],
  id: string,
  resolver: Resolver,
) {
  let url = src.value!
  if (src.symbol) {
    const barrel = await resolver(url, id)
    if (
      !barrel ||
      !inside(c.root, barrel) ||
      !/\.[jt]s$/.test(barrel) ||
      slash(barrel).includes('/node_modules/')
    )
      return
    const file = await realpath(barrel)
    if (!inside(c.root, file) || (await stat(file)).size > 262144) return
    const { namedAsset } = await import('./sources.js')
    const target = namedAsset(await readFile(file, 'utf8'), file, src.symbol)
    if (!target?.startsWith('.')) return
    url = slash(relative(dirname(id), resolve(dirname(file), target)))
    if (!url.startsWith('../')) url = './' + url
    src.value = url
  }
  return resolveAsset(c, url, id, resolver)
}

export async function transformSites(
  ctx: Context,
  code: string,
  id: string,
  sites: Site[],
  resolver: Resolver,
  optimize: boolean,
  stylesheet = false,
  styleEdits?: MagicString,
) {
  if (!styleEdits && !sites.length && !ctx.bridges.patches.has(id) && !ctx.bridges.calls.has(id)) return
  const { marker, readMarker, planKey } = await import('./markup.js')
  const { config: c, options } = ctx
  const importer = slash(relative(c.root, id))
  const gallery =
    optimize && ctx.enabled && id.endsWith('.html') && options.runtimeSources && options.runtimeResponsive
      ? ctx.interactions?.swaps?.gallery
      : undefined
  gallery?.prepare(ctx, sites, ctx.styles.pages.get(resolve(id)) ?? [])
  const slides = gallery && ctx.interactions?.swaps?.slides
  const slideRows = slides && new Map<Site, RecordLine>()
  slides?.prepare(ctx, sites, ctx.styles.pages.get(resolve(id)) ?? [])
  const auto =
    optimize &&
    ctx.enabled &&
    options.autoSizes &&
    sites.some((s) => !s.forward && s.syntax !== 'css' && s.syntax !== 'dom')
  // Only a resolved raster, schedulable SVG, or live runtime binding
  // consumes layout. Share the in-flight read across parallel image jobs.
  let layout: typeof import('./layout.js') | undefined
  let sheets: import('./layout.js').Sheet[] = []
  let reading: Promise<void> | undefined
  function readLayout() {
    return (reading ??= import('./layout.js').then(async (api) => {
      sheets = id.endsWith('.html')
        ? (ctx.styles.pages.get(resolve(id)) ?? [])
        : [
            ...new Set([
              ...ctx.styles.global,
              ...(await api.moduleSheets(c.root, id, code, ctx.styles, resolver)),
            ]),
          ]
      layout = api
    }))
  }
  let out = styleEdits
  const edit = () => (out ??= new (load('magic-string') as typeof MagicString)(code))
  const scheduledPaths = new Set<string>()
  const canSchedule =
    ctx.enabled &&
    optimize &&
    !ctx.hydration &&
    options.deferSections &&
    ctx.critical.page &&
    !ctx.critical.managed &&
    !stylesheet
  const patch = !stylesheet && optimize && ctx.enabled && ctx.bridges.patches.get(id)
  if (patch) {
    const shift = code === patch.source ? 0 : code.indexOf(patch.source)
    if (shift < 0 || (shift !== 0 && code.lastIndexOf(patch.source) !== shift))
      throw Error(
        '[AssetTally] Component changed before transform: ' +
          importer +
          '. Place AssetTally first or set images.componentResponsive to false.',
      )
    for (const [offset, parts] of patch.edits) edit().appendLeft(offset + shift, [...parts].sort().join(''))
  }
  const owner = stylesheet ? undefined : ctx.bridges.calls.get(id)
  const start = owner ? code.indexOf(owner.source) : -1
  const imports = new Map<string, string>()
  // CSS declarations and template elements are visited in source order.
  let cursor = 0,
    currentLine = 1
  function lineAt(offset: number) {
    if (cursor > offset) {
      cursor = 0
      currentLine = 1
    }
    for (; cursor < offset; cursor++) if (code.charCodeAt(cursor) === 10) currentLine++
    return currentLine
  }
  let scriptEnd: number | undefined
  let counter = 0
  function binding(url: string) {
    let name = imports.get(url)
    if (!name) {
      do {
        name = '__assetTally' + counter++
      } while (code.includes(name))
      imports.set(url, name)
    }
    return name
  }
  function reference(path: string) {
    let ref = slash(relative(dirname(id), path))
    if (!ref.startsWith('./') && !ref.startsWith('../')) ref = './' + ref
    if (/[\s,?#"'<>]/.test(ref)) throw new Error('Unsupported generated asset path')
    return ref + '?no-inline'
  }
  type Group = {
    member?: string
    name: string
    expression: string
    spread?: string
    start: number
    end: number
    jsx: boolean
    prop: string
    cases: string[]
  }
  const groups = new Map<number, Group>()
  // Vue setup bindings are available before template expressions run. Keep
  // a single long sizes literal for repeated cards in this component. The
  // first occurrence stays inline so a single use adds no declaration.
  const repeatedSizes = new Map<string, string>()
  function sizesValue(sizes: string | undefined, jsx: boolean) {
    const value = JSON.stringify(sizes)
    if (
      jsx ||
      scriptEnd === undefined ||
      sites.length < 3 ||
      !sizes ||
      sizes.length < 64 ||
      !/^[\w (),.:%+*/-]+$/.test(sizes)
    )
      return value
    const previous = repeatedSizes.get(sizes)
    if (previous) return previous
    if (previous === undefined) {
      repeatedSizes.set(sizes, '')
      return value
    }
    let name: string
    do {
      name = 'assetTallySizes' + counter++
    } while (code.includes(name))
    repeatedSizes.set(sizes, name)
    return name
  }
  function renderData(site: Site, src: Site['attrs'][number], r: Result, meta?: string) {
    const data = src.data!
    const jsx = site.syntax === 'jsx'
    const prop = site.forward?.prop ?? 'src'
    scriptEnd = data.scriptEnd
    let group = groups.get(src.start)
    if (!group) {
      let name: string
      do {
        name = 'assetTallyPick' + counter++
      } while (code.includes(name))
      group = {
        name,
        member: data.member,
        expression: data.expression,
        spread: data.spread,
        start: src.start,
        end: src.end,
        jsx,
        prop,
        cases: [],
      }
      groups.set(src.start, group)
    }
    const key = src.imported ? binding(data.key) : JSON.stringify(data.key)
    const full = r.full && !site.forward?.preserve ? binding(reference(r.full.path)) : 'value'
    const props: string[] = data.spread ? ['...record'] : []
    if (r.variants?.length) {
      const entries = r.variants.map((v) => binding(reference(v.path)) + '+" ' + v.width + 'w"')
      entries.push((data.member ? 'value.' + data.member : full) + '+" ' + r.width + 'w"')
      const fields =
        (r.reserve ? 'width:' + r.width + ',height:' + r.height + ',' : '') +
        'sizes:' +
        sizesValue(r.sizes, jsx) +
        ',' +
        (jsx ? 'srcSet' : 'srcset') +
        ':' +
        entries.join('+ ", " +')
      props.push(meta ? meta + ':{' + fields + '}' : fields)
    }
    props.push(JSON.stringify(prop) + ':' + full)
    group.cases.push('case ' + key + ':return {' + props.join(',') + '};')
    for (const f of r.variants ?? []) ctx.emitted.add(f.path)
    if (r.full && !site.forward?.preserve) ctx.emitted.add(r.full.path)
  }
  function render(
    site: Site,
    src: Site['attrs'][number],
    r: Result,
    meta?: string,
    early?: string,
    preserve = false,
  ) {
    if (src.data) return renderData(site, src, r, meta)
    const jsx = site.syntax === 'jsx'
    const full = r.full && (early ?? reference(r.full.path))
    const smaller = r.variants ?? []
    const files = [...smaller, ...(r.full ? [r.full] : [])]
    let value = code.slice(src.start, src.end)
    if (full && !preserve) {
      if (site.forward) {
        scriptEnd = site.forward.scriptEnd
        value = jsx
          ? site.forward.prop + '={' + binding(full) + '}'
          : ':' + site.forward.prop + '="' + binding(full) + '"'
      } else if (jsx) value = 'src={' + binding(full) + '}'
      else if (site.syntax === 'css') {
        if (site.inlineStyle && /[()&\\]/.test(full)) throw new Error('Unsupported inline URL')
        value = site.inlineStyle ? 'url(' + full + ')' : 'url("' + full + '")'
      } else value = 'src="' + full + '"'
    }
    if (early && ctx.critical.gated)
      value = ':' + ctx.critical.gated.meta + '="{decoding:\'async\'}" ' + value
    if (r.background && site.background) {
      const { end, selector, layers } = site.background
      const url = reference(smaller[0].path)
      edit().appendLeft(
        end,
        '@media ' +
          r.background.media +
          '{' +
          selector +
          '{background-image:' +
          (layers?.before ?? '') +
          'url("' +
          url +
          '")' +
          (layers?.after ?? '') +
          '}}',
      )
    } else if (smaller.length && site.forward && meta) {
      const f = site.forward
      scriptEnd = f.scriptEnd
      const fallback = full ? binding(full) : (src.binding ?? JSON.stringify(f.original))
      const entries = smaller.map((file) => binding(reference(file.path)) + '+" ' + file.width + 'w"')
      entries.push(fallback + '+" ' + r.width + 'w"')
      const fields =
        (r.reserve ? 'width:' + r.width + ',height:' + r.height + ',' : '') +
        'sizes:' +
        sizesValue(r.sizes, jsx) +
        ',' +
        (jsx ? 'srcSet' : 'srcset') +
        ':' +
        entries.join('+ ", " +')
      value =
        (jsx
          ? meta + '={{' + fields + '}} '
          : ':' + meta + '="{' + fields.replaceAll('&', '&amp;').replaceAll('"', '&quot;') + '}" ') + value
    } else if (smaller.length) {
      // WebKit can start a request as soon as Vue sets src. Install the
      // selection hints before either framework assigns the fallback.
      const fallback = value
      value = r.reserve ? 'width="' + r.width + '" height="' + r.height + '" ' : ''
      const entries = smaller.map((f) => ({ url: reference(f.path), width: f.width }))
      const original = src.value!
      if (!full && /[\s,?#"'<>&]/.test(original)) throw new Error('Ambiguous original srcset fallback')
      entries.push({ url: full ?? original, width: r.width! })
      if (jsx) {
        const parts = entries.map(({ url, width }, i) => {
          const prefix =
            !full && i === entries.length - 1 && !src.imported ? JSON.stringify(url) : binding(url)
          return prefix + ' + " ' + width + 'w"'
        })
        value += 'sizes={' + JSON.stringify(r.sizes) + '} srcSet={' + parts.join(' + ", " + ') + '} '
      } else {
        const set = entries.map((e) => e.url + ' ' + e.width + 'w').join(', ')
        value += 'sizes="' + r.sizes!.replaceAll('&', '&amp;') + '" srcset="' + set + '" '
      }
      value += fallback
    } else if (preserve && full) {
      // Keep the attribute visible to URL selectors. A density candidate
      // lets the browser fetch the same-width encoding instead.
      value = (jsx ? 'srcSet={' + binding(full) + ' + " 1x"} ' : 'srcset="' + full + ' 1x" ') + value
    }
    edit().overwrite(src.start, src.end, value)
    for (const f of files) ctx.emitted.add(f.path)
  }

  const removed = new Set<number>()
  function cacheSite(site: Site) {
    return site.attrs.some(
      (a) =>
        a.name === 'hidden' ||
        (/^(class|className)$/.test(a.name) &&
          /\b(?:cache|preload)[\w-]*\b/i.test(code.slice(a.start, a.end))),
    )
  }
  // A hidden duplicate must use the visible slot, never its own 1px box.
  // Reuse only a single matching expression with an unambiguous layout.
  function visibleSlot(expression: string) {
    if (!layout || sites.length > 128) return
    const peers = sites.filter(
      (other) =>
        !other.protected &&
        !cacheSite(other) &&
        other.attrs.some((a) => a.runtime && code.slice(a.runtime.start, a.runtime.end) === expression),
    )
    if (peers.length === 1)
      return layout.inferLayout(peers[0], sheets, options.containerSizes, ctx.styles.mount)
  }
  async function visit(site: Site, previous?: Promise<void>) {
    const flags = site.attrs.filter((a) => marker.test(a.name))
    const sources = site.attrs.filter((a) => a.name === 'src')
    const src = sources[0]
    const offset = (flags[0] ?? src)?.start ?? 0
    const line = lineAt(offset)
    const column = offset - code.lastIndexOf('\n', offset - 1)
    const warn = (msg: string) =>
      c.logger.warn('[AssetTally] ' + importer + ':' + line + ':' + column + ' ' + msg)
    if (flags.length && ctx.hydration)
      throw new Error(
        importer +
          ':' +
          line +
          ':' +
          column +
          ' no-assettally requires a client-only build. Use an exclusion rule instead.',
      )
    let ignore: Use['ignore']
    try {
      ignore = site.forward?.ignore ?? readMarker(flags, warn)
    } catch (e) {
      throw new Error(importer + ':' + line + ':' + column + ' ' + (e as Error).message)
    }
    for (const flag of flags)
      if (!removed.has(flag.start)) {
        edit().remove(flag.start, flag.end)
        removed.add(flag.start)
      }
    if (!optimize) return
    const guard =
      site.syntax !== 'css'
        ? ctx.interactions?.image(
            site.forward?.target ?? site.attrs,
            src?.value,
            site.forward ? undefined : code,
          )
        : undefined
    const swap = site.syntax === 'html' && !site.forward && !src?.data ? guard?.swap : undefined
    const thumb = gallery?.thumbs.get(site)
    if (guard?.mutable && !swap && ignore !== true && !ignore?.includes('responsive'))
      ignore = [...(ignore ?? []), 'responsive']
    if (
      ctx.enabled &&
      ctx.runtime?.roots.size &&
      !ctx.protectedFiles.has('*') &&
      !site.protected &&
      !site.forward &&
      sources.length === 1 &&
      src.runtime &&
      src.dynamic &&
      !src.data &&
      ignore !== true &&
      !site.attrs.some((a) =>
        /^(?:srcset|sizes|data-src|data-srcset|usemap|integrity|crossorigin)$/i.test(a.name),
      )
    ) {
      const runtime = await import('./runtime.js')
      const { start, end, scriptEnd: append } = src.runtime
      const expression = code.slice(start, end)
      if (runtime.simpleSource(expression)) {
        if (auto) await readLayout()
        const dom = src.runtime.dom
        const hidden = cacheSite(site)
        const shared =
          !dom &&
          !site.attrs.some((a) => /^(width|height|style)$/.test(a.name)) &&
          (hidden || /(?:^|\/)(?:Image|Avatar|Thumbnail|Thumb|Icon)(?:View|Image)?\.[jt]sx$/.test(importer))
        const hint: Layout | undefined =
          dom?.width && options.autoSizes
            ? { source: 'inline', basis: 'explicit', sizes: dom.width, reserve: false }
            : !hidden
              ? layout?.inferLayout(site, sheets, options.containerSizes, ctx.styles.mount)
              : visibleSlot(expression)
        const choices = await runtime.runtimePlan(ctx, importer, line, column, ignore, hint, shared)
        if (choices.length) {
          const module = runtime.runtimeModule(ctx, choices)
          if (!module) return
          if (append !== undefined) scriptEnd = append
          if (module.props && dom) {
            const name = binding(module.id + '?apply')
            edit().overwrite(dom.start, dom.end, name + '(' + dom.node + ',' + expression + ')')
          } else {
            const name = binding(module.id)
            if (!module.props) edit().overwrite(start, end, name + '(' + expression + ')')
            else if (site.syntax === 'jsx')
              edit().overwrite(src.start, src.end, '{...' + name + '(' + expression + ',"srcSet")}')
            else
              edit().overwrite(src.start, src.end, 'v-bind="' + name + '(' + expression + ",'srcset')" + '"')
          }
          ctx.runtime.bindings++
          return
        }
      }
    }
    const kind = site.syntax === 'css' ? 'background' : 'img'
    const row: RecordLine = { importer, line, column, status: 'unsupported', kind, ignore }
    slideRows?.set(site, row)
    if (guard)
      row.protection = [
        ...(guard.mutable ? ['src-write'] : []),
        ...(guard.preserve ? [guard.read ? 'src-read' : 'src-selector'] : []),
      ]
    if (src?.data) row.dataSource = src.data.kind
    ctx.rows.push(row)
    if (ignore === true) row.status = 'ignored'
    if (
      site.protected ||
      sources.length !== 1 ||
      !src.value ||
      site.attrs.some((a) =>
        /^(?:srcset|sizes|data-src|data-srcset|usemap|integrity|crossorigin)$/i.test(a.name),
      ) ||
      (site.syntax === 'jsx' && !site.forward && !src.imported && !src.value.startsWith('/'))
    ) {
      // A second, eligible reference must not change the bytes behind
      // an author-managed public URL, even if the protected row is skipped.
      if (options.recompressPublic && src?.value && /\.png(?:[?#]|$)/i.test(src.value)) {
        const owned = await sourceAsset(c, src, id, resolver).catch(() => undefined)
        if (owned?.public) (ctx.keepPublic ??= new Set()).add(owned.path)
      }
      row.reason = 'dynamic, protected or author-managed reference'
      return
    }
    try {
      const asset = await sourceAsset(c, src, id, resolver)
      if (guard?.preserve) {
        if (asset?.public) (ctx.keepPublic ??= new Set()).add(asset.path)
        if (
          (guard.mutable && !swap) ||
          !asset?.public ||
          site.forward ||
          src.data ||
          ignore === true ||
          ignore?.includes('responsive')
        ) {
          row.reason = guard.read
            ? 'Original src read by application code'
            : 'Original src required by a selector'
          return
        }
      }
      // Resolve aliases before testing the extension. A URL ending in
      // .webp may resolve to a local PNG and vice versa.
      const schedule =
        canSchedule &&
        asset &&
        /\.(?:png|jpe?g|svg)$/i.test(asset.asset) &&
        (site.syntax === 'html' || site.syntax === 'vue' || site.syntax === 'jsx')
          ? await import('./schedule.js')
          : undefined
      if (
        auto &&
        asset &&
        (/\.(?:png|jpe?g)$/i.test(asset.asset) || (schedule && /\.svg$/i.test(asset.asset)))
      )
        await readLayout()
      const section =
        asset &&
        schedule &&
        (!guard || guard.readOnly) &&
        !ignore &&
        kind === 'img' &&
        !ctx.protectedFiles.has(asset.path) &&
        !ctx.protectedFiles.has('*')
          ? schedule.section(
              site,
              ctx.critical.lateModules.has(id),
              id,
              scheduledPaths.has(asset.path),
              sheets,
            )
          : undefined
      function defer(width: number, height: number, reserved = false) {
        if (!schedule || !asset || !section) return false
        const w = site.attrs.find((x) => x.name === 'width'),
          h = site.attrs.find((x) => x.name === 'height')
        const sized = w?.value && h?.value && Number(w.value) > 0 && Number(h.value) > 0
        if ((w || h) && !sized) return false
        if (!sized && !reserved) {
          if (schedule.fixedBox(site, sheets)) reserved = true
          else if (!schedule.fluid(site, sheets)) return false
        }
        edit().appendLeft(
          src.start,
          'loading="lazy" ' + (sized || reserved ? '' : 'width="' + width + '" height="' + height + '" '),
        )
        scheduledPaths.add(asset.path)
        row.deferred = true
        row.scheduling = section
        return true
      }
      if (
        asset &&
        section &&
        schedule &&
        /\.svg$/i.test(asset.asset) &&
        options.decide({ asset: asset.asset, public: asset.public, kind, importer }).enabled.length
      ) {
        const dims = await schedule.svgSize(asset.path).catch(() => undefined)
        if (dims) {
          defer(dims.width, dims.height)
          if (row.scheduling) {
            row.status = 'scheduled'
            row.scheduledSource = asset.asset
            row.dimensions = [dims.width, dims.height]
            row.originalBytes = dims.bytes
            return
          }
        }
      }
      if (!asset || !/\.(png|jpe?g)$/i.test(asset.asset)) {
        row.reason = 'unresolved, external or unsupported source'
        return
      }
      const use: Use = {
        asset: asset.asset,
        public: asset.public,
        kind,
        importer,
        ignore,
        via: site.forward?.files,
      }
      const planned = site.forward && owner && start >= 0 ? owner.plans.get(planKey(src, start)) : undefined
      const d = options.decide(use, ctx.modern, !!planned || !!site.background)
      Object.assign(row, use, {
        rules: d.hits,
        methods: d.enabled,
        reasons: d.reasons,
        parameters: d.p,
        sources: d.origin,
      })
      if (!d.enabled.length || (guard?.preserve && !d.p.responsive)) {
        row.status = ignore === true ? 'ignored' : (d.reasons[0] ?? 'unsupported')
        return
      }
      if (!ctx.enabled || ctx.protectedFiles.has(asset.path) || ctx.protectedFiles.has('*')) {
        row.reason = 'preload conflict or unsupported build'
        return
      }
      if (site.forward?.preserve && !planned) {
        row.originalBytes = (await stat(asset.path)).size
        row.status = row.originalBytes < minimumBytes(d.p) ? 'small' : 'unsupported'
        row.reason = 'Shared prop requires responsive metadata. Original retained.'
        return
      }
      const group =
        asset.public && c.build.copyPublicDir && d.p.responsive && !d.p.sizes && !d.p.widths
          ? gallery?.layouts.get(site)
          : undefined
      const alternatives =
        swap && gallery && asset.public && d.p.responsive
          ? gallery.urls(swap.sources, src.value, c.base, group?.urls)
          : []
      let hint =
        planned?.hint ??
        group?.layout ??
        (site.syntax !== 'css' && d.p.responsive && !d.p.sizes && layout
          ? layout.inferLayout(site, sheets, options.containerSizes, ctx.styles.mount, !!swap || !!thumb)
          : undefined)
      if (hint && (alternatives.length || thumb)) {
        hint = { ...hint, gallery: true }
        if (thumb && layout && gallery)
          hint = gallery.thumbnail(site, thumb, hint, sheets, options.containerSizes)
        else if (gallery && options.containerSizes && swap?.sources.some((s) => s.copy))
          hint = gallery.cap(site, hint, sheets)
      }
      const r =
        planned?.result ??
        (await ctx.encoder.optimize(
          asset.path,
          d.p,
          hint,
          false,
          site.background,
          asset.public && c.build.copyPublicDir,
          d.autoPhoto || (!!(hint?.squareCover || hint?.gallery) && d.autoQuality),
        ))
      // Independent list entries may finish out of order. Serialize edits,
      // binding allocation and priority decisions in template order.
      if (previous) await previous
      if (hint && r.width)
        row.layout = {
          ...hint,
          sizes: hint.sizes.replaceAll('intrinsic', r.width + 'px'),
          reserve: !swap && !!r.reserve,
        }
      if (r.width && r.height) row.dimensions = [r.width, r.height]
      row.background = r.background
      row.webpQuality = r.webpQuality
      row.jpegQuality = r.jpegQuality
      row.threshold = r.threshold
      row.publicBudget = r.publicBudget
      row.sizes = r.sizes
      if (r.variants?.length)
        row.variants = r.variants.map(({ width, bytes, format }) => ({ width, bytes, format }))
      if (site.syntax === 'css' && r.full && !r.background) ctx.critical.backgroundFiles.set(row, r.full.path)
      const sizes = r.sizes ?? d.p.sizes ?? row.layout?.sizes
      const choices =
        gallery &&
        alternatives.length &&
        sizes &&
        !sizes.includes('intrinsic') &&
        r.width &&
        (r.status === 'optimized' || r.status === 'no-benefit')
          ? await gallery.plan(ctx, id, row, alternatives, hint, sizes)
          : []
      if (r.status === 'optimized' || choices.length) {
        let early: string | undefined
        if (
          ctx.critical.rootHero === id &&
          site.forward &&
          !ignore &&
          d.p.priority &&
          !site.forward.preserve &&
          !src.data
        ) {
          const { decodeModule } = await import('./route-hero.js')
          early = decodeModule(ctx, id, site, r, code)
          if (early) row.priority = 'route-decode'
        }
        const dynamic = !!(
          swap &&
          (r.variants?.length || choices.length || ((group || guard?.read) && r.full) || r.jpegQuality)
        )
        const keepSrc = !!(dynamic || group || (thumb && d.p.responsive) || guard?.preserve)
        render(site, src, dynamic ? { ...r, reserve: false } : r, planned?.meta, early, keepSrc)
        if (dynamic && swap) edit().appendLeft(src.start, swap.register(row, sizes!, choices))
        if (keepSrc) row.retainedSrc = true
        if (r.full && !row.retainedSrc && !asset.public && !site.forward?.preserve) {
          const replacements = ctx.replacements.get(asset.asset) ?? new Set<string>()
          replacements.add(r.full.path)
          ctx.replacements.set(asset.asset, replacements)
        }
      }
      if (
        d.p.priority &&
        section &&
        r.width &&
        r.height &&
        (r.bytes ?? 0) >= 8192 &&
        ['optimized', 'small', 'no-benefit'].includes(r.status) &&
        (!r.variants?.length || r.reserve) &&
        !ctx.critical.plan?.late.has(id)
      )
        defer(r.width, r.height, !!(r.reserve && r.variants?.length))
      if (
        d.p.priority &&
        (!guard || guard.readOnly) &&
        !row.scheduling &&
        ctx.options.priority &&
        r.width &&
        r.height &&
        !site.forward &&
        !src.data &&
        !ignore &&
        !site.conditional &&
        (r.status === 'optimized' || r.status === 'no-benefit')
      ) {
        const { consider } = await import('./priority.js')
        if (
          site.syntax === 'html' &&
          !r.variants?.length &&
          (r.bytes ?? 0) >= 65536 &&
          r.width === r.height &&
          r.width <= 1024 &&
          !asset.public
        )
          ctx.critical.lateImages.set(row, r.full?.path ?? asset.path)
        const plan = ctx.critical.plan
        const late = plan?.late.get(id)
        if (
          late?.path === asset.path &&
          late.offset === src.start &&
          !site.managedLoading &&
          r.reserve &&
          r.variants?.length &&
          !site.attrs.some((a) => /^(?:loading|fetchpriority|on|ref)/i.test(a.name))
        ) {
          edit().appendLeft(src.start, 'loading="lazy" ')
          row.deferred = true
        } else if (consider(ctx, site, row, r, asset.path, id))
          edit().appendLeft(src.start, (plan?.hero === id ? plan.attribute : 'fetchpriority') + '="high" ')
      }
      row.status = r.status
      row.originalBytes = r.bytes
      row.replacementBytes = r.full?.bytes
      row.widths = r.variants?.map((f) => f.width)
      row.variantsBytes = r.variants?.reduce((s, f) => s + f.bytes, 0)
    } catch (e) {
      row.status = 'failed'
      row.reason = String(e).replaceAll(c.root, '<root>').slice(0, 300)
      warn('Preserved original. ' + row.reason)
    }
  }

  // Keep both workers fed for ordinary static HTML galleries too. Dialog
  // copies must see completed section decisions. Never cross a dynamic,
  // protected or author-managed reference when scheduling this window.
  const listEntry = (s: Site) => {
    const src = s.attrs.find((a) => a.name === 'src')
    if (src?.data) return true
    if (
      s.syntax !== 'html' ||
      s.protected ||
      s.conditional ||
      s.managedLoading ||
      !src?.value ||
      !/\.(?:png|jpe?g)$/i.test(src.value) ||
      s.attrs.some((a) => a.dynamic || marker.test(a.name))
    )
      return false
    for (let frame = s.frame; frame; frame = frame.parent)
      if (frame.item.attrs.some((a) => a.name === 'role' && a.value === 'dialog')) return false
    return true
  }
  for (let i = 0; i < sites.length;) {
    if (!optimize || !ctx.enabled || !listEntry(sites[i])) {
      await visit(sites[i++])
      continue
    }
    // Refill on each ordered completion instead of draining batches.
    // An ignored or unsupported entry must not break the ordering chain.
    // Two descriptors per encoder slot keep a later card ready while
    // an earlier cover holds up the ordered edit chain.
    const depth = sites[i].attrs.some((a) => a.data) ? 6 : 4
    const window: Promise<void>[] = []
    let failure: PromiseRejectedResult | undefined
    while (i < sites.length && listEntry(sites[i]) && !failure) {
      const previous = window.at(-1)
      const job = visit(sites[i++], previous)
      window.push(
        Promise.allSettled([previous, job]).then(([, result]) => {
          if (result.status === 'rejected') failure ??= result
        }),
      )
      if (window.length === depth) await window.shift()
    }
    await window.at(-1)
    if (failure) throw failure.reason
  }
  if (slideRows) slides?.register(slideRows, edit)
  const helpers: string[] = []
  for (const [value, name] of repeatedSizes)
    if (name) helpers.push('const ' + name + '=' + JSON.stringify(value) + ';')
  for (const g of groups.values()) {
    const call = g.name + '(' + g.expression + ')'
    const value = g.jsx
      ? '{...' + call + '}'
      : 'v-bind="' + call.replaceAll('&', '&amp;').replaceAll('"', '&quot;') + '"'
    edit().overwrite(g.start, g.end, value)
    // Copy a spread once, so getters are not evaluated a second time.
    // Preserve unknown rows and any responsive attributes supplied later.
    const head = g.spread
      ? '(row){const record={...row};if("srcset" in record||"srcSet" in record||"sizes" in record)return record;const value=record.' +
        g.spread +
        ';'
      : '(value){'
    const fallback = g.spread ? 'record' : '{' + JSON.stringify(g.prop) + ':value}'
    helpers.push(
      'function ' +
        g.name +
        head +
        'switch(' +
        (g.member ? 'value?.' + g.member : 'value') +
        '){' +
        g.cases.join('') +
        'default:return ' +
        fallback +
        '}}',
    )
  }
  if (imports.size) {
    const text = [...imports]
      .map(([url, name]) => 'import ' + name + ' from ' + JSON.stringify(url) + ';')
      .concat(helpers)
      .join('\n')
    if (scriptEnd !== undefined) edit().appendLeft(scriptEnd, '\n' + text + '\n')
    else edit().append('\n' + text + '\n')
  }
  if (!out?.hasChanged()) return
  return {
    code: out.toString(),
    map: out.generateMap({ hires: true, source: slash(id), includeContent: true }),
  }
}
