import { minimumBytes } from './threshold.js'
import { createRequire } from 'node:module'
import type { VerifyOptions } from './verify-options.js'
const load = createRequire(import.meta.url)

export const methods = ['compress', 'webp', 'responsive'] as const
export type Method = (typeof methods)[number]
export type Kind = 'img' | 'background'
export type Ignore = true | Method[]
type Pattern = string | string[]
type Tuning = { strategy?: 'balanced' | 'lossless'; quality?: number; widths?: number[]; sizes?: string }

export interface ImageOptions extends Tuning, Partial<Record<Method, boolean>> {
  dataSources?: boolean
  runtimeSources?: boolean
  runtimeResponsive?: boolean
  autoSizes?: boolean
  componentResponsive?: boolean
  containerSizes?: boolean
  components?: boolean
  prune?: boolean
  /** Recompress eligible copied PNGs without changing their URLs or pixels. */
  recompressPublic?: boolean
  elements?: boolean
  backgrounds?: boolean
  backgroundResponsive?: boolean
  priority?: boolean
  deferSections?: boolean
  coordinateEntry?: boolean
  public?: boolean
  highDpr?: boolean
  maxVariantPixels?: number
  maxVariantBytes?: number
  /** Extra image files per copied public source and layout, including the full replacement. */
  maxPublicBytes?: number | 'auto' | false
  maxVariants?: number
  minBytes?: number | 'auto'
  minSavingsBytes?: number
  minSavingsPercent?: number
}
export interface Rule extends Tuning {
  name: string
  match: { asset?: Pattern; importer?: Pattern; kind?: Kind }
  ignore?: Ignore
}
export interface AssetTallyOptions {
  ssg?: 'auto' | 'external'
  mode?: 'audit' | 'optimize'
  images?: ImageOptions | boolean
  renderBlocking?: boolean
  inlineCss?: boolean | 'auto'
  manifestConcurrency?: 1 | 2 | 3 | 4
  layoutStability?: boolean
  fonts?: boolean | { preload?: boolean; maxBytes?: number; varyOrigin?: boolean }
  include?: Pattern
  exclude?: Pattern
  rules?: Rule[]
  analyze?: { fonts?: boolean; js?: boolean; css?: boolean }
  report?: 'summary' | 'detailed' | false
  verify?: boolean | VerifyOptions
  cache?: boolean
}
export type Use = {
  asset: string
  importer: string
  kind: Kind
  public: boolean
  ignore?: Ignore
  via?: string[]
  runtime?: boolean
}
const defaults = {
  components: true,
  componentResponsive: true,
  containerSizes: true,
  prune: true,
  recompressPublic: true,
  elements: true,
  backgrounds: true,
  backgroundResponsive: true,
  priority: true,
  deferSections: true,
  coordinateEntry: true,
  public: true,
  compress: true,
  webp: true,
  responsive: true,
  dataSources: true,
  runtimeSources: true,
  runtimeResponsive: true,
  autoSizes: true,
  strategy: 'balanced',
  quality: 88,
  highDpr: true,
  maxVariantPixels: Number.MAX_SAFE_INTEGER,
  maxVariantBytes: 1024 * 1024,
  maxPublicBytes: 'auto',
  maxVariants: 3,
  minBytes: 'auto',
  minSavingsBytes: 8192,
  minSavingsPercent: 10,
} as const

function check(ok: unknown, key: string): asserts ok {
  if (!ok) throw new Error('[AssetTally] Invalid option: ' + key)
}
export function fields(obj: object, allowed: string[], key: string) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), key)
  for (const [name, value] of Object.entries(obj)) {
    check(allowed.includes(name) && value !== undefined && value !== null, key + '.' + name)
  }
}
function range(n: number | undefined, min: number, max: number, key: string) {
  check(n === undefined || (Number.isInteger(n) && n >= min && n <= max), key)
}
function validateTuning(v: Tuning, key: string) {
  check(v.strategy === undefined || ['balanced', 'lossless'].includes(v.strategy), key + '.strategy')
  range(v.quality, 1, 100, key + '.quality')
  if (v.widths !== undefined) {
    check(Array.isArray(v.widths) && v.widths.length && v.widths.length <= 32, key + '.widths')
    for (const w of v.widths) check(Number.isInteger(w) && w > 0 && w <= 16383, key + '.widths')
  }
  if (v.sizes !== undefined) {
    check(
      typeof v.sizes === 'string' && !!v.sizes.trim() && !/["'`<>{};\\\r\n]|^\s*auto\b/i.test(v.sizes),
      key + '.sizes',
    )
  }
}
function matcher(input: Pattern | undefined, fallback: boolean, key: string) {
  if (input === undefined) return () => fallback
  const list = Array.isArray(input) ? input : [input]
  check(list.length && list.every((s) => typeof s === 'string' && s.trim() && !s.startsWith('!')), key)
  const picomatch = load('picomatch') as typeof import('picomatch')
  return picomatch(
    list.map((s) => s.replaceAll('\\', '/').replace(/^\.\//, '')),
    { dot: true, nonegate: true },
  )
}

export function configure(o: AssetTallyOptions = {}) {
  fields(
    o,
    [
      'mode',
      'ssg',
      'images',
      'renderBlocking',
      'inlineCss',
      'manifestConcurrency',
      'layoutStability',
      'fonts',
      'include',
      'exclude',
      'rules',
      'analyze',
      'report',
      'verify',
      'cache',
    ],
    'options',
  )
  check(['auto', 'external', undefined].includes(o.ssg), 'ssg')
  check(['audit', 'optimize', undefined].includes(o.mode), 'mode')
  check([false, 'summary', 'detailed', undefined].includes(o.report), 'report')
  check(o.cache === undefined || typeof o.cache === 'boolean', 'cache')
  check([undefined, 1, 2, 3, 4].includes(o.manifestConcurrency), 'manifestConcurrency')
  check(o.inlineCss === undefined || o.inlineCss === 'auto' || typeof o.inlineCss === 'boolean', 'inlineCss')
  check(o.renderBlocking === undefined || typeof o.renderBlocking === 'boolean', 'renderBlocking')
  check(o.layoutStability === undefined || typeof o.layoutStability === 'boolean', 'layoutStability')
  const analyze = o.analyze ?? {}
  fields(analyze, ['fonts', 'js', 'css'], 'analyze')
  check(
    Object.values(analyze).every((v) => typeof v === 'boolean'),
    'analyze',
  )
  const fonts = typeof o.fonts === 'boolean' ? { preload: o.fonts } : (o.fonts ?? {})
  fields(fonts, ['preload', 'maxBytes', 'varyOrigin'], 'fonts')
  check(fonts.preload === undefined || typeof fonts.preload === 'boolean', 'fonts.preload')
  check(fonts.varyOrigin === undefined || typeof fonts.varyOrigin === 'boolean', 'fonts.varyOrigin')
  range(fonts.maxBytes, 0, Number.MAX_SAFE_INTEGER, 'fonts.maxBytes')
  const img = typeof o.images === 'boolean' ? {} : (o.images ?? {})
  fields(img, [...Object.keys(defaults), 'widths', 'sizes'], 'images')
  const settings = { ...defaults, ...img }
  for (const k of [
    'highDpr',
    'dataSources',
    'runtimeSources',
    'runtimeResponsive',
    'autoSizes',
    'componentResponsive',
    'containerSizes',
    'components',
    'prune',
    'recompressPublic',
    'elements',
    'backgrounds',
    'backgroundResponsive',
    'priority',
    'deferSections',
    'coordinateEntry',
    'public',
    ...methods,
  ] as const)
    check(typeof settings[k] === 'boolean', 'images.' + k)
  validateTuning(settings, 'images')
  if (settings.minBytes !== 'auto') range(settings.minBytes, 0, Number.MAX_SAFE_INTEGER, 'images.minBytes')
  range(settings.minSavingsBytes, 0, Number.MAX_SAFE_INTEGER, 'images.minSavingsBytes')
  range(settings.minSavingsPercent, 0, 100, 'images.minSavingsPercent')
  range(settings.maxVariantPixels, 0, Number.MAX_SAFE_INTEGER, 'images.maxVariantPixels')
  range(settings.maxVariantBytes, 0, Number.MAX_SAFE_INTEGER, 'images.maxVariantBytes')
  if (settings.maxPublicBytes !== 'auto' && settings.maxPublicBytes !== false)
    range(settings.maxPublicBytes, 0, Number.MAX_SAFE_INTEGER, 'images.maxPublicBytes')
  range(settings.maxVariants, 1, 6, 'images.maxVariants')
  const include = matcher(o.include, true, 'include')
  const exclude = matcher(o.exclude, false, 'exclude')
  const names = new Set<string>()
  check(o.rules === undefined || Array.isArray(o.rules), 'rules')
  const rules = (o.rules ?? []).map((rule, index) => {
    const key = 'rules[' + index + ']'
    fields(rule, ['name', 'match', 'ignore', 'quality', 'widths', 'sizes', 'strategy'], key)
    check(typeof rule.name === 'string' && rule.name.trim() && !names.has(rule.name), key + '.name')
    names.add(rule.name)
    fields(rule.match, ['asset', 'importer', 'kind'], key + '.match')
    const { asset, importer, kind } = rule.match
    check(Object.keys(rule.match).length && ['img', 'background', undefined].includes(kind), key + '.match')
    check(Object.keys(rule).length > 2, key + ' requires an action')
    validateTuning(rule, key)
    const skip = rule.ignore
    check(
      skip === undefined ||
        skip === true ||
        (Array.isArray(skip) && skip.length && skip.every((m) => methods.includes(m))),
      key + '.ignore',
    )
    return { rule, kind, asset: matcher(asset, true, key), importer: matcher(importer, true, key) }
  })

  function decide(use: Use, webpSupported = true, transferable = false) {
    const p = { ...settings }
    const hits: string[] = []
    const reasons: string[] = []
    const origin: Record<string, string> = {}
    function deny(skip?: Ignore) {
      if (skip === true) reasons.push('ignored')
      for (const m of skip === true ? methods : (skip ?? [])) p[m] = false
    }
    if (
      o.mode === 'audit' ||
      o.images === false ||
      (use.public && !p.public) ||
      !(use.kind === 'img' ? p.elements : p.backgrounds)
    )
      reasons.push('disabled')
    if (!include(use.asset) || exclude(use.asset)) reasons.push('excluded')
    for (const { rule, kind, asset, importer } of rules) {
      if (
        (kind && kind !== use.kind) ||
        !asset(use.asset) ||
        ![use.importer, ...(use.via ?? [])].some((s) => importer(s))
      )
        continue
      hits.push(rule.name)
      deny(rule.ignore)
      if (rule.strategy === 'lossless') p.strategy = 'lossless'
      if (rule.widths) p.widths = rule.widths
      if (rule.sizes) p.sizes = rule.sizes
      if (rule.quality) p.quality = rule.quality
      for (const k of ['quality', 'sizes', 'widths'] as const)
        if (rule[k] !== undefined) origin[k] = rule.name
    }
    deny(use.ignore)
    if (
      (use.via &&
        (!transferable || !(use.runtime ? settings.runtimeResponsive : settings.componentResponsive))) ||
      (use.kind === 'background' && (!transferable || !settings.backgroundResponsive)) ||
      p.strategy === 'lossless'
    )
      p.responsive = false
    if (!webpSupported) p.webp = false
    if (p.widths) p.widths = [...new Set(p.widths)].sort((a, b) => a - b)
    const enabled = methods.filter((m) => p[m])
    if (!enabled.length && !reasons.length) reasons.push('disabled')
    const autoQuality = img.quality === undefined && !origin.quality && p.strategy === 'balanced'
    return {
      autoQuality,
      p,
      hits,
      reasons,
      enabled: reasons.length ? [] : enabled,
      origin,
      autoPhoto: (use.kind === 'background' || use.runtime) && autoQuality,
    }
  }
  return {
    decide,
    audit: o.mode === 'audit',
    manifestConcurrency: o.manifestConcurrency ?? 4,
    inlineCss:
      o.mode === 'audit' || o.renderBlocking === false || o.include || o.exclude
        ? false
        : (o.inlineCss ?? 'auto'),
    renderBlocking: o.mode !== 'audit' && o.renderBlocking !== false,
    allowBlocking: (name: string) => include(name) && !exclude(name),
    stabilize: (id: string) =>
      o.mode !== 'audit' && o.layoutStability !== false && !exclude(id) && include(id),
    analyze,
    highDpr: settings.highDpr,
    minBytes: minimumBytes(settings),
    priority: settings.priority && o.images !== false && o.mode !== 'audit',
    deferSections: settings.deferSections && settings.priority && o.images !== false && o.mode !== 'audit',
    coordinateEntry:
      settings.coordinateEntry && settings.priority && o.images !== false && o.mode !== 'audit',
    fontVaryOrigin: fonts.varyOrigin,
    fontBudget: fonts.preload !== false && o.mode !== 'audit' ? (fonts.maxBytes ?? 32768) : 0,
    runtimeResponsive:
      settings.runtimeResponsive &&
      settings.responsive &&
      settings.strategy !== 'lossless' &&
      o.mode !== 'audit',
    runtimeSources:
      settings.runtimeSources &&
      settings.dataSources &&
      settings.elements &&
      settings.public &&
      o.images !== false,
    dataSources: settings.dataSources && settings.elements && o.images !== false,
    autoSizes:
      settings.autoSizes &&
      settings.responsive &&
      settings.elements &&
      settings.strategy !== 'lossless' &&
      o.images !== false &&
      o.mode !== 'audit',
    containerSizes:
      settings.containerSizes &&
      settings.autoSizes &&
      settings.responsive &&
      settings.elements &&
      settings.strategy !== 'lossless' &&
      o.images !== false &&
      o.mode !== 'audit',
    componentResponsive:
      settings.components &&
      settings.componentResponsive &&
      settings.responsive &&
      settings.elements &&
      settings.strategy !== 'lossless' &&
      o.images !== false &&
      o.mode !== 'audit' &&
      (settings.autoSizes || !!settings.sizes || rules.some((r) => r.rule.sizes)),
    components: settings.components && settings.elements && o.images !== false,
    recompressPublic:
      settings.recompressPublic &&
      settings.prune &&
      settings.public &&
      settings.compress &&
      settings.maxPublicBytes !== 0 &&
      o.images !== false &&
      o.mode !== 'audit',
    prune: settings.prune && o.images !== false && o.mode !== 'audit',
    report: o.report ?? 'summary',
    cache: o.cache !== false,
  }
}
export type Config = ReturnType<typeof configure>
export type Policy = ReturnType<Config['decide']>['p']
