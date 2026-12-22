import { readSmall as readFile } from './cache-files.js'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { fingerprint, type AnalysisCache } from './analysis-cache.js'
import { realpath, stat } from 'node:fs/promises'
import { dirname, resolve, isAbsolute } from 'node:path'
import { createRequire } from 'node:module'
import postcss, { type Rule } from 'postcss'
import { containerLayout, geometryRules } from './geometry.js'
import type { Site, Cell } from './sources.js'
import { inside, slash, type Resolver } from './transform.js'

// Percentages are relative to a containing block. For ordinary fluid images
// we use the viewport as an upper bound. Never report this as an exact match.
export type Layout = {
  source: 'inline' | 'css' | 'tailwind' | 'component'
  basis: 'explicit' | 'viewport-bound' | 'container-bound'
  slots?: number[]
  geometry?: {
    mode: 'block' | 'grid' | 'flex' | 'square'
    mobileWidth: number
    compactWidth?: number
    wideWidth?: number
  }
  sizes: string
  reserve: boolean
  gallery?: boolean
  galleryLayout?: 'flex' | 'carousel'
  squareCover?: boolean
  cappedCover?: boolean
  coverGutter?: number
  coverScale?: number
  columnAt?: number
}
type Box = { squareCover?: boolean; width?: string; max?: string; height?: string; unsafe?: boolean }
type Entry = { selector: string; condition: string; box: Box }
export type Sheet = {
  geometry?: ReturnType<typeof geometryRules>
  imageBoxes?: ReturnType<typeof geometryRules>
  rules: Entry[]
  utilities: boolean
  screens: Map<string, string>
  defaultBreakpoints?: boolean
  customSpacing?: boolean
  preflight: boolean
}
export type Styles = {
  analysis?: AnalysisCache
  layoutHits?: number
  backgroundHits?: number
  // A small, build-local handoff to the Vite CSS hook. Never persist an AST.
  parsedCss?: Map<string, { text: string; root: postcss.Root }>
  mount?: Cell
  global: Sheet[]
  pages: Map<string, Sheet[]>
  cache: Map<string, Promise<Sheet | undefined>>
}

function declarations(rule: Rule): Box {
  const box: Box = {}
  let square = false,
    cover = false
  for (const d of rule.nodes) {
    if (d.type !== 'decl') continue
    const p = d.prop.toLowerCase()
    if (p === 'width' || p === 'max-width' || p === 'height') {
      const k = p === 'width' ? 'width' : p === 'height' ? 'height' : 'max'
      if (box[k] !== undefined || d.important) box.unsafe = true
      box[k] = d.value.trim()
    } else if (p === 'aspect-ratio' && /^(?:1|1\s*\/\s*1)$/.test(d.value) && !d.important && !square)
      square = true
    else if (p === 'object-fit' && d.value === 'cover' && !d.important && !cover) cover = true
    else if (
      /^(?:min-width|min-height|max-height|inline-size|max-inline-size|flex-basis|zoom|aspect-ratio|scale|rotate|transform|all)$/.test(
        p,
      ) ||
      (p === 'object-fit' && d.value !== 'contain') ||
      (p === 'position' && /absolute|fixed/.test(d.value))
    )
      box.unsafe = true
  }
  if (square && cover && box.width === '100%') box.squareCover = true
  else if (square || cover) box.unsafe = true
  return box
}
function parseSheet(
  text: string,
  tailwind: boolean,
  remember?: (root: postcss.Root) => void,
): Sheet | undefined {
  const sheet: Sheet = { rules: [], utilities: false, preflight: false, screens: new Map() }
  try {
    const root = postcss.parse(text)
    const boxes: ReturnType<typeof geometryRules> = []
    sheet.geometry = geometryRules(
      root,
      /height|object-fit|aspect-ratio|block-size/i.test(text) ? boxes : undefined,
    )
    if (boxes.length) sheet.imageBoxes = boxes
    sheet.customSpacing =
      /--spacing(?:-|\s*:)|@config\b|@utility\b|@plugin\b|@theme\s+[^{}]*\{[^}]*--\*\s*:|(?:^|[;{])\s*(?:padding[\w-]*|font-size|font|all)\s*:/i.test(
        text,
      )
    root.walkAtRules((a) => {
      if (!tailwind) return
      if (a.name === 'tailwind' && a.params === 'utilities') sheet.utilities = true
      if (a.name === 'tailwind' && a.params === 'base') sheet.preflight = true
      if (a.name === 'import' && /^['"]tailwindcss['"]$/.test(a.params)) {
        sheet.defaultBreakpoints = !/@config\b|--breakpoint-|@theme\s+[^{}]*\{[^}]*--\*\s*:/i.test(text)
        sheet.utilities = true
        sheet.preflight = true
      }
      if (a.name === 'theme')
        a.walkDecls(/^--breakpoint-/, (d) => {
          if (/^\d+(?:\.\d+)?(?:px|rem|em)$/.test(d.value)) sheet.screens.set(d.prop.slice(13), d.value)
        })
    })
    root.walkRules((rule) => {
      const box = declarations(rule)
      if (!Object.keys(box).length) return
      const parent = rule.parent
      let condition = ''
      if (parent?.type !== 'root') {
        if (
          parent?.type === 'atrule' &&
          parent.name === 'media' &&
          parent.parent?.type === 'root' &&
          /^\((min|max)-width:\s*\d+(\.\d+)?(px|rem|em)\)$/.test(parent.params)
        )
          condition = parent.params
        else box.unsafe = true
      }
      for (const selector of rule.selectors) sheet.rules.push({ selector: selector.trim(), box, condition })
    })
    remember?.(root)
    return sheet
  } catch {
    return
  }
}

// Large framework sheets often cost more to parse than the rest of the
// plugin. Persist only layout facts, never a stylesheet, path or PostCSS tree.
// Tailwind depends on the installed package and external configuration.
const sheetLimit = 512 * 1024
function restoreSheet(data: string): Sheet | undefined {
  try {
    const { rules, geometry, imageBoxes, customSpacing } = JSON.parse(
      inflateRawSync(Buffer.from(data, 'base64'), { maxOutputLength: sheetLimit }).toString(),
    )
    if (typeof customSpacing !== 'boolean' || !Array.isArray(rules) || !Array.isArray(geometry)) return
    const valid = (obj: unknown) =>
      !!obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.values(obj).every((x) => typeof x === 'string' || x === true)
    for (const r of rules)
      if (typeof r.selector !== 'string' || typeof r.condition !== 'string' || !valid(r.box)) return
    if (imageBoxes !== undefined && !Array.isArray(imageBoxes)) return
    for (const g of [...geometry, ...(imageBoxes ?? [])]) {
      if (typeof g.selector !== 'string' || typeof g.media !== 'string' || !valid(g.props)) return
      Object.setPrototypeOf(g.props, null)
    }
    return {
      rules,
      geometry,
      ...(imageBoxes ? { imageBoxes } : {}),
      customSpacing,
      utilities: false,
      preflight: false,
      screens: new Map(),
    }
  } catch {
    return
  }
}

async function analyzeSheet(styles: Styles, path: string, text: string, tailwind: boolean) {
  if (text.length < 32768 || tailwind) return parseSheet(text, tailwind)
  const cache = styles.analysis
  const key = cache && 'sheet:' + fingerprint(path)
  const digest = key && fingerprint('layout-v3\0' + postcss().version + '\0' + text)
  if (cache && key) {
    const prior = await cache.get<{ digest: string; data: string }>(key)
    if (prior?.digest === digest && typeof prior?.data === 'string') {
      const sheet = restoreSheet(prior.data)
      if (sheet) {
        styles.layoutHits = (styles.layoutHits ?? 0) + 1
        return sheet
      }
    }
  }
  const sheet = parseSheet(text, false, (root) => {
    if (text.length <= sheetLimit && text.includes('url(') && (styles.parsedCss?.size ?? 0) < 2)
      (styles.parsedCss ??= new Map()).set(path, { text, root })
  })
  if (
    sheet &&
    cache &&
    key &&
    sheet.rules.length + (sheet.geometry?.length ?? 0) + (sheet.imageBoxes?.length ?? 0) <= 8192
  ) {
    const { rules, geometry, imageBoxes, customSpacing } = sheet
    // A selector list can repeat a very large declaration thousands of
    // times in JSON. Bound the expansion before creating the full string.
    let remaining = sheetLimit
    try {
      const raw = JSON.stringify({ rules, geometry, imageBoxes, customSpacing }, (_, value) => {
        if (typeof value === 'string') remaining -= value.length
        if (remaining < 0) throw Error('Layout index too large')
        return value
      })
      if (Buffer.byteLength(raw) <= sheetLimit)
        cache.put(key, { digest, data: deflateRawSync(raw, { level: 1 }).toString('base64') })
    } catch {
      /* Always use live facts when serialization exceeds the budget. */
    }
  }
  return sheet
}

async function readSheet(root: string, id: string, url: string, resolver: Resolver, styles: Styles) {
  if (!/\.css$/i.test(url) || /^(?:[a-z]+:|\/\/)|[?#\\\0]/i.test(url)) return
  try {
    const candidate = url.startsWith('/')
      ? resolve(root, '.' + url)
      : ((await resolver(url, id)) ?? resolve(dirname(id), url))
    if (!isAbsolute(candidate) || !inside(root, candidate)) return
    const path = await realpath(candidate)
    if (!inside(root, path) || /\/(?:node_modules|\.git)\//.test(slash(path))) return
    let pending = styles.cache.get(path)
    if (!pending) {
      pending = (async () => {
        const info = await stat(path)
        if (!info.isFile() || info.size > 1024 * 1024) return
        const text = await readFile(path, 'utf8')
        let tailwind = false
        if (/@tailwind\b|@import\s+["']tailwindcss/.test(text)) {
          try {
            createRequire(path).resolve('tailwindcss')
            tailwind = true
          } catch {
            /* optional */
          }
        }
        const sheet = await analyzeSheet(styles, path, text, tailwind)
        if (sheet?.utilities && /@tailwind\s+utilities/.test(text))
          sheet.screens = await (await import('./columns.js')).screens(root)
        return sheet
      })()
      styles.cache.set(path, pending)
    }
    return await pending
  } catch {
    return
  }
}
export async function loadSheets(
  root: string,
  id: string,
  styles: Styles,
  resolver: Resolver,
  urls: string[],
  embedded: string[],
) {
  const sheets: Sheet[] = []
  for (const url of urls) {
    const sheet = await readSheet(root, id, url, resolver, styles)
    if (sheet && !sheets.includes(sheet)) sheets.push(sheet)
  }
  for (const text of embedded) {
    const sheet = parseSheet(text, false)
    if (sheet) sheets.push(sheet)
  }
  return sheets
}

// Read a bounded set of literal Sass dependencies for two global facts.
// Do not execute Sass or treat nested selectors / interpolations as CSS.
async function rootStyles(root: string, entry: string, urls: string[], resolver: Resolver) {
  const facts: string[] = []
  const seen = new Set<string>()
  let budget = 32
  // Literal relative @use siblings can overlap their disk reads. Keep
  // Vite alias resolution, traversal limits and the final cascade ordered.
  const pending = new Map<string, Promise<{ path: string; text: string } | undefined>>()
  function sheet(candidate: string) {
    const cached = pending.get(candidate)
    if (cached) return cached
    const task = (async () => {
      const path = await realpath(candidate)
      if (!inside(root, path) || /\/(?:node_modules|\.git)\//.test(slash(path))) return
      const info = await stat(path)
      if (!info.isFile() || info.size > 256 * 1024) return
      const text = (await readFile(path, 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
      return { path, text }
    })().catch(() => undefined)
    if (pending.size < 32) pending.set(candidate, task)
    return task
  }
  async function visit(url: string, from: string, depth: number) {
    if (depth > 3 || budget-- <= 0 || !/^([./]|@\/|~\/)[\w./@-]+$/.test(url)) return
    try {
      const name = url.endsWith('.scss') ? url : url + '.scss'
      const candidate = name.startsWith('.') ? resolve(dirname(from), name) : await resolver(name, from)
      if (!candidate || !inside(root, candidate)) return
      const loaded = await sheet(candidate)
      if (!loaded || seen.has(loaded.path)) return
      const { path, text } = loaded
      seen.add(path)
      // A global Bootstrap entry imports the universal border-box reset.
      if (
        /^@(?:import|use)\s+['"](?:\/node_modules\/|~)?bootstrap\/scss\/(?:bootstrap|reboot)(?:\.scss)?['"]\s*;/m.test(
          text,
        )
      ) {
        const pkg = createRequire(path).resolve('bootstrap/package.json')
        const rebootPath = await realpath(resolve(dirname(pkg), 'scss/_reboot.scss'))
        if (!inside(dirname(pkg), rebootPath) || (await stat(rebootPath)).size > 256 * 1024) return
        const reboot = await readFile(rebootPath, 'utf8')
        if (/^\*\s*,[^{]+\{\s*box-sizing:\s*border-box;/m.test(reboot)) facts.push('*{box-sizing:border-box}')
      }
      let level = 0,
        cursor = 0
      for (const m of text.matchAll(/^(html|:root)\s*\{([^{}]*)\}/gm)) {
        while (cursor < m.index!) {
          const char = text[cursor++]
          level += char === '{' ? 1 : char === '}' ? -1 : 0
        }
        if (level) continue
        const size = /(?:^|;)\s*font-size:\s*([^;]+);/.exec(m[2])?.[1]
        if (size) facts.push('html{font-size:' + (/^\d+(?:\.\d+)?px$/.test(size) ? size : 'unset') + '}')
      }
      const imports = Array.from(text.matchAll(/^@use\s+['"]([^'"]+)['"]\s*;/gm), (m) => m[1])
      for (let i = 0; i < imports.length && depth < 3 && budget > 0; i += 6) {
        const batch = imports.slice(i, i + Math.min(6, budget))
        for (const spec of batch) {
          if (pending.size >= 32 || !/^\.\/[\w./-]+$/.test(spec)) continue
          const local = resolve(dirname(path), spec.endsWith('.scss') ? spec : spec + '.scss')
          if (inside(root, local)) void sheet(local)
        }
        for (const spec of batch) await visit(spec, path, depth + 1)
      }
    } catch {
      /* Optional preprocessors and packages may be unavailable. */
    }
  }
  for (const url of urls) if (url.endsWith('.scss')) await visit(url, entry, 0)
  return facts
}

// Avoid loading a JS parser for a contiguous header of plain ESM
// imports. Never scan past arbitrary JS, comments or escaped specifiers.
function stylesheetImports(script: string) {
  const urls: string[] = []
  const header =
    /\s*import\s+(?:([\w$]+|\{\s*[\w$]+(?:\s*,\s*[\w$]+)*\s*\})\s+from\s+)?(['"])([\w@./~-]+)\2\s*;/y
  let at = 0
  for (;;) {
    const m = header.exec(script)
    if (!m) break
    at = header.lastIndex
    if (!m[1]) urls.push(m[3])
  }
  if (!at || /\.s?css|\\|\bimport\b/i.test(script.slice(at))) return
  return urls
}

// Read only direct side-effect stylesheet imports, without running modules,
// evaluating configuration files or relying on the transform hook order.
export async function moduleSheets(
  root: string,
  id: string,
  code: string,
  styles: Styles,
  resolver: Resolver,
  entry = false,
) {
  const urls: string[] = [],
    embedded: string[] = []
  try {
    const scripts: string[] = []
    if (id.endsWith('.vue')) {
      if (!/<style\b|\.s?css/i.test(code)) return []
      const { parseSfc: sfc } = await import('./vue.js')
      const { descriptor } = sfc(code, { filename: id, sourceMap: false })
      for (const block of descriptor.styles) {
        if (block.module || (block.lang && block.lang !== 'css')) continue
        if (block.src) urls.push(block.src)
        else embedded.push(block.content)
      }
      for (const s of [descriptor.script, descriptor.scriptSetup]) if (s) scripts.push(s.content)
    } else scripts.push(code)
    for (const script of scripts) {
      if (!/\.s?css/.test(script)) continue
      const simple = stylesheetImports(script)
      if (simple) {
        urls.push(...simple)
        continue
      }
      const { program } = await import('./sources.js')
      for (const stmt of program(script, true, true).program.body) {
        if (stmt.type === 'ImportDeclaration' && !stmt.specifiers.length) urls.push(stmt.source.value)
      }
    }
  } catch {
    return []
  }
  if (!entry || !urls.some((url) => url.endsWith('.scss')))
    return loadSheets(root, id, styles, resolver, urls, embedded)
  // Sass root facts come last in the cascade. Resolve both independent
  // groups in parallel and fold the results in that same order.
  const [facts, sheets] = await Promise.all([
    rootStyles(root, id, urls, resolver),
    loadSheets(root, id, styles, resolver, urls, embedded),
  ])
  return sheets.concat(await loadSheets(root, id, styles, resolver, [], facts))
}

function utilityWidth(token: string) {
  if (token === 'full') return '100%'
  if (token === 'screen') return '100vw'
  if (token === 'auto') return 'auto'
  const bracket = /^\[(\d+(?:\.\d+)?(?:px|vw|%))\]$/.exec(token)
  if (bracket) return bracket[1]
  const ratio = /^(\d+)\/(\d+)$/.exec(token)
  if (ratio && Number(ratio[2]) > 0)
    return Math.ceil((10000 * Number(ratio[1])) / Number(ratio[2])) / 100 + '%'
}
function matchRule(selector: string, classes: string[], id: string) {
  if (selector === 'img') return true
  if (/^img\.[\w-]+$|^\.[\w-]+$/.test(selector)) return classes.includes(selector.split('.')[1])
  if (/^img#[\w-]+$|^#[\w-]+$/.test(selector)) return id === selector.split('#')[1]
  // A more complex selector with the same target may override a simple
  // declaration. Do not try to approximate the entire CSS cascade.
  const last = /:(?:where|is|not|has)\(/.test(selector) ? selector : (selector.split(/[\s>+~]/).at(-1) ?? '')
  if (
    last === '*' ||
    last.startsWith('[') ||
    (id && [...last.matchAll(/#([\w-]+)/g)].some((m) => m[1] === id)) ||
    /(?:^|[ (,:])img(?:[).:[#,]|$)/.test(last) ||
    [...last.matchAll(/\.([\w-]+)/g)].some((m) => classes.includes(m[1]))
  )
    return 'ambiguous'
  return false
}

function length(value: string | undefined) {
  if (value === 'auto') return 'intrinsic'
  const match = /^(\d+(?:\.\d+)?)(px|vw|%|rem|em)$/.exec(value ?? '')
  if (!match || !(Number(match[1]) > 0)) return
  if (match[2] === '%' || match[2] === 'vw') {
    if (Number(match[1]) > 100) return
    return match[1] + 'vw'
  }
  // Relative font units in sizes are evaluated against the document's
  // initial font metrics, not necessarily the element's computed font.
  return match[2] === 'px' ? value : undefined
}
// Restrict the viewport estimate only for a directly mounted app whose
// static root supplies simple Tailwind v4 fractional width breakpoints.
function coverSizes(scale: number, utility: Sheet, sheets: Sheet[], mount?: Cell) {
  const fallback = Math.ceil(scale * 100) + 'vw'
  if (!mount || !utility.defaultBreakpoints || mount.attrs.some((a) => a.name === 'style')) return fallback
  const classes = mount.attrs.find((a) => a.name === 'class')?.value?.split(/\s+/) ?? []
  const id = mount.attrs.find((a) => a.name === 'id')?.value ?? ''
  if (
    !classes.includes('w-full') ||
    sheets.some((s) =>
      s.geometry?.some(
        ({ selector, props }) =>
          (props.width || props['min-width'] || props.transform || props.scale) &&
          (selector === '*' || selector.includes(mount.tag) || matchRule(selector, classes, id)),
      ),
    )
  )
    return fallback
  const steps = new Map<string, number>([
    ['sm', 40],
    ['md', 48],
    ['lg', 64],
    ['xl', 80],
    ['2xl', 96],
  ])
  const slots = new Map<number, number>()
  for (const c of classes) {
    if (c === 'w-full') continue
    if (!/(?:^|:)!?(?:w-|min-w-|size-|scale-|transform|\[)/.test(c)) continue
    const match = /^(\w+):w-(\d+)\/(\d+)$/.exec(c)
    if (!match) return fallback
    const bp = steps.get(match[1])
    const ratio = Number(match[2]) / Number(match[3])
    if (!bp || slots.has(bp) || !(ratio > 0 && ratio <= 1)) return fallback
    slots.set(bp, Math.ceil(10000 * scale * ratio) / 100)
  }
  return [
    ...[...slots].sort(([a], [b]) => b - a).map(([bp, w]) => '(min-width: ' + bp + 'rem) ' + w + 'vw'),
    fallback,
  ].join(', ')
}
export function inferLayout(
  site: Site,
  sheets: Sheet[],
  containers = true,
  mount?: Cell,
  swap = false,
): Layout | undefined {
  if (site.forward || site.protected || site.syntax === 'css') return
  const attrs = site.attrs
  const get = (name: string) => attrs.find((a) => a.name === name)?.value
  if (attrs.some((a) => a.dynamic && /^(style|class|className|id|width|height|loading)$/.test(a.name))) return
  const classes = (get('class') ?? get('className') ?? '').split(/\s+/).filter(Boolean)
  const id = get('id') ?? ''
  if (['style', 'class', 'className', 'id'].some((name) => attrs.filter((a) => a.name === name).length > 1))
    return
  // A gallery often gives its thumbnails and its main image different
  // widths. Resolve only bare ancestor classes in the static HTML tree.
  const ancestors = swap && site.syntax === 'html' && site.frame ? new Set<string>() : undefined
  if (ancestors) {
    for (let f = site.frame?.parent; f; f = f.parent)
      for (const c of f.item.attrs.find((a) => a.name === 'class')?.value?.split(/\s+/) ?? [])
        ancestors.add(c)
  }
  const boxes = new Map<string, Box>()
  const merge = (condition: string, box: Box) => {
    const old = boxes.get(condition) ?? {}
    if (box.squareCover && (!swap || condition)) return false
    if (box.unsafe || (Object.keys(box) as (keyof Box)[]).some((k) => k in old && old[k] !== box[k]))
      return false
    boxes.set(condition, { ...old, ...box })
    return true
  }
  let source: Layout['source'] = 'css'
  const cssWidths: { condition: string; rank: number }[] = []
  for (const sheet of sheets) {
    for (const entry of sheet.rules) {
      const parent = ancestors && /^\.([\w-]+)\s+img$/.exec(entry.selector)
      const match = parent ? ancestors!.has(parent[1]) : matchRule(entry.selector, classes, id)
      if (match === 'ambiguous' || (match && !merge(entry.condition, entry.box))) return
      if (match && entry.box.width) {
        const rank =
          (entry.selector.includes('#') ? 100 : entry.selector.includes('.') ? 10 : 0) +
          (parent || entry.selector.startsWith('img') ? 1 : 0)
        cssWidths.push({ condition: entry.condition, rank })
      }
    }
  }
  const utility = sheets.find((s) => s.utilities)
  // For lazy images with a real width and an unconstrained intrinsic
  // aspect ratio, the browser can use the laid-out width of a grid card.
  // Never infer a crop size from object-fit itself.
  // A max-height alone can only crop the vertical extent of a fluid
  // intrinsic image. Its raster still needs the full slot width. Permit
  // just a bounded hover zoom, reserving its larger width in sizes.
  if (
    utility?.preflight &&
    get('loading') !== 'lazy' &&
    !boxes.size &&
    classes.includes('w-full') &&
    classes.includes('object-cover') &&
    classes.filter((c) => /^max-h-\d+$/.test(c)).length === 1 &&
    !attrs.some((a) => /^(?:width|height|style)$/.test(a.name))
  ) {
    let scale = 1,
      known = true
    for (const token of classes) {
      if (/^(?:w-full|object-cover|max-h-\d+)$/.test(token)) continue
      const hover = /^hover:scale-\[(1\.\d+)\]$/.exec(token)
      if (hover && Number(hover[1]) <= 1.1) {
        scale = Math.max(scale, Number(hover[1]))
        continue
      }
      if (
        (token.includes('[') && !/(?:^|:)border-\[#/.test(token)) ||
        /^(?:!?-?(?:h-|min-h-|max-h-|w-|max-w-|min-w-|size-|aspect-|scale-|translate-|rotate-|skew-|transform|object-|flex-|basis-|absolute|fixed|zoom-))/.test(
          token.split(':').at(-1)!,
        )
      ) {
        known = false
        break
      }
    }
    if (known) {
      const sizes = coverSizes(
        scale,
        utility,
        sheets,
        containers && site.syntax === 'jsx' ? mount : undefined,
      )
      const spacing = site.coverGutter
      const gutter =
        spacing &&
        sizes.includes('min-width:') &&
        !sheets.some(
          (s) =>
            s.customSpacing ||
            s.geometry?.some(({ selector, props }) => {
              if (/^\.[\w-]+$/.test(selector) && !spacing.tokens.has(selector.slice(1))) return false
              return Object.keys(props).some((k) =>
                /^(?:width|min-width|inline-size|margin|transform|zoom|scale|padding|all)/.test(k),
              )
            }),
        )
          ? spacing.rem
          : undefined
      return {
        source: 'tailwind',
        basis: 'viewport-bound',
        sizes: gutter
          ? sizes.replace(
              /[\d.]+vw/g,
              (w) => 'max(1px, calc(' + w + ' - ' + Math.floor(scale * gutter * 100 + 1e-8) / 100 + 'rem))',
            )
          : sizes,
        ...(gutter ? { coverGutter: gutter, coverScale: scale } : {}),
        reserve: true,
        cappedCover: true,
      }
    }
  }
  const autoLazy =
    utility?.preflight &&
    get('loading') === 'lazy' &&
    classes.includes('w-full') &&
    classes.includes('object-cover') &&
    !attrs.some((a) => /^(?:width|height|style)$/.test(a.name)) &&
    !classes.some((token) =>
      /^(?:!?-?(?:h-|min-h-|max-h-|size-|aspect-|scale-|translate-|rotate-|skew-|transform|object-(?!cover)|w-(?!full$)|max-w-|min-w-)|\[)/.test(
        token.split(':').at(-1)!,
      ),
    ) &&
    !boxes.size
  if (utility)
    for (const token of classes) {
      // An arbitrary declaration contains a colon of its own, possibly
      // after breakpoint variants. Splitting first would hide the property.
      if (
        /\[(?:width|height|(?:max|min)-(?:width|height)|inline-size|object-fit|aspect-ratio|transform|scale):/i.test(
          token,
        )
      )
        return
      const parts = token.split(':')
      const c = parts.pop()!
      if (c === 'object-cover' && autoLazy && !parts.length) continue
      if (
        /^(?:!|min-w-|size-|object-cover|scale-|aspect-|absolute$|fixed$|\[(?:width|height|max-width))/.test(
          c,
        )
      )
        return
      if (!/^(?:w-|max-w-|h-)/.test(c)) continue
      const bp = parts.length === 1 ? utility.screens.get(parts[0]) : undefined
      if (parts.length && !bp) return
      const field = c.startsWith('max-') ? 'max' : c.startsWith('h-') ? 'height' : 'width'
      const value = utilityWidth(c.replace(/^(?:max-w|w|h)-/, ''))
      if (field === 'width' && cssWidths.length) return
      if (!value || !merge(bp ? '(min-width: ' + bp + ')' : '', { [field]: value })) return
      source = 'tailwind'
    }
  const style = get('style')
  if (style) {
    try {
      const root = postcss.parse('img{' + style + '}')
      if (root.nodes.length !== 1 || root.first?.type !== 'rule') return
      const box = declarations(root.first)
      if (!merge('', box)) return
      if (box.width && [...boxes.keys()].some(Boolean)) return
      if (box.width) source = 'inline'
    } catch {
      return
    }
  }
  if (autoLazy && boxes.size === 1 && boxes.get('')?.width === '100%')
    return { source: 'tailwind', basis: 'viewport-bound', sizes: 'auto, 100vw', reserve: true }
  const base = boxes.get('')
  if (!base?.width || base.width === 'auto') return
  // A square crop needs only the slot width for a square source. The
  // encoder checks the source aspect ratio before considering any sizes.
  if (base.squareCover) {
    if (
      boxes.size !== 1 ||
      (base.max && base.max !== '100%') ||
      (base.height && base.height !== 'auto') ||
      attrs.some((a) => a.name === 'width' || a.name === 'height')
    )
      return
    return { source, basis: 'viewport-bound', sizes: '100vw', reserve: false, squareCover: true }
  }
  const media = [...boxes.keys()].filter(Boolean)
  if (media.length > 6) return
  // Overlapping queries must not rely on a previous query's cap or height.
  if (media.length > 1 && media.some((m) => boxes.get(m)?.max || boxes.get(m)?.height)) return
  const kind = media[0]?.startsWith('(min-')
  const unit = media[0]?.match(/(px|rem|em)\)$/)?.[1]
  if (media.some((m) => m.startsWith('(min-') !== kind || !m.endsWith(unit + ')'))) return
  const n = (m: string) => parseFloat(m.split(':')[1])
  media.sort((a, b) => (kind ? -1 : 1) * (n(a) - n(b)))
  // The first matching sizes clause must win in CSS too. Avoid combining
  // declarations whose specificity or source order reverses the cascade.
  const order = [...media, ''].reverse()
  for (let i = 1; i < cssWidths.length; i++) {
    const previous = cssWidths[i - 1],
      current = cssWidths[i]
    if (current.rank < previous.rank || order.indexOf(current.condition) < order.indexOf(previous.condition))
      return
  }
  if (!media.length && !base.max && base.width === base.height && /^\d+px$/.test(base.width)) {
    const edge = parseInt(base.width)
    if (edge >= 16 && edge <= 4096)
      return { source, basis: 'explicit', sizes: base.width, slots: [edge], reserve: false }
  }
  const sizes: string[] = []
  let bound = false
  for (const condition of [...media, '']) {
    const box = { ...base, ...boxes.get(condition) }
    if (
      box.height &&
      box.height !== 'auto' &&
      !(source === 'tailwind' && box.height === '100%' && site.columnAt)
    )
      return
    if (condition && !boxes.get(condition)?.width) return
    const w = length(box.width)
    const max = length(box.max)
    if (!w || (box.max && !max) || max === 'intrinsic') return
    if (box.width?.endsWith('%')) bound = true
    let size = w
    if (max && (max !== '100vw' || !w.endsWith('vw'))) {
      if (max === '100vw' && w.endsWith('px')) size = 'min(' + w + ', 100vw)'
      else {
        if (!max.endsWith('px') || w === 'intrinsic') return
        size = 'min(' + w + ', ' + max + ')'
      }
    }
    sizes.push((condition ? condition + ' ' : '') + size)
  }
  let columnAt: number | undefined
  if (source === 'tailwind' && base.width === '100%' && !base.max && site.columnAt && !media.length) {
    // Allow for vertical stretch as the two columns first appear. The
    // original remains the final candidate on wide and high-DPR screens.
    columnAt = site.columnAt
    const size = base.height === '100%' ? 'max(50vw, ' + Math.ceil(columnAt * 0.55) + 'px)' : '50vw'
    sizes.unshift('(min-width: ' + columnAt + 'px) ' + size)
  }
  // Only reserve intrinsic dimensions where CSS already controls height.
  // In particular, a height attribute alone would stretch a fluid image.
  const reserve =
    !attrs.some((a) => a.name === 'width' || a.name === 'height') &&
    (base.height === 'auto' || !!(source === 'tailwind' && utility?.preflight))
  const fallback: Layout = {
    source,
    columnAt,
    basis: bound ? 'viewport-bound' : 'explicit',
    sizes: sizes.join(', '),
    reserve,
  }
  return (containers ? containerLayout(site, sheets, boxes, fallback) : undefined) ?? fallback
}
