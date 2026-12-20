import { readSmall as readFile } from './cache-files.js'
import { realpath, stat } from 'node:fs/promises'
import postcss, { type Root } from 'postcss'
import { parseSfc as parse } from './vue.js'
import { inferLayout, moduleSheets, loadSheets, type Layout } from './layout.js'
import { inside, slash, type Context, type Resolver } from './transform.js'
import { defaults, borderPixels } from './geometry.js'
import { vueSites, jsxSites, jsxFrames, type ComponentCall, type Site } from './sources.js'
import type { Hop } from './components.js'

// Compile just the relevant SFC blocks with the application's own Vite
// settings. Reuse the result across callers and never parse Sass as CSS.
export type StyleCache = Map<string, Promise<Root[]>>
async function styles(ctx: Context, file: string, code: string) {
  const cache = ctx.bridges.styles
  let pending = cache.get(file)
  if (!pending) {
    pending = (async () => {
      const roots: Root[] = []
      for (const block of parse(code, { filename: file, sourceMap: false }).descriptor.styles) {
        if (block.src || block.module) continue
        let css = block.content
        if (block.lang === 'scss') {
          const { probeScss } = await import('./scss-cache.js')
          const end = ctx.clock?.enter('layoutSass')
          css = await probeScss(ctx, css, file).finally(end)
        } else if (block.lang && block.lang !== 'css') continue
        if (css.length > 1024 * 1024) throw Error('Stylesheet too large')
        roots.push(postcss.parse(css))
      }
      return roots
    })()
    cache.set(file, pending)
  }
  return pending
}

type Target = { tag: string; classes: string[] }
type Series = Map<string, string>
type Box = Map<string, Series>
function box(roots: Root[], target?: Target, prefix?: Target) {
  const attrs: Box = new Map()
  const match = (s: string, t: Target) =>
    s === t.tag || t.classes.some((c) => s === '.' + c || s === t.tag + '.' + c)
  for (const sheet of roots)
    sheet.walkRules((rule) => {
      if (
        !rule.selectors.some((selector) => {
          if (!target) return selector === ':root'
          if (!prefix) return match(selector, target)
          const parts = selector.split(/\s+/)
          return parts.length === 2 && match(parts[0], prefix) && match(parts[1], target)
        })
      )
        return
      for (const d of rule.nodes) {
        if (d.type !== 'decl') continue
        if (
          target &&
          /^(?:min-width|max-width|min-height|max-height|object-fit|transform|scale|zoom|inline-size|flex-basis)$/.test(
            d.prop,
          )
        )
          throw Error('Unresolved dimensions')
        if (
          target
            ? !/^(width|height|aspect-ratio|box-sizing|border(?:-width|-left|-right)?|padding(?:-.+)?)$/.test(
                d.prop,
              )
            : !d.prop.startsWith('--')
        )
          continue
        const parent = rule.parent
        const condition =
          parent?.type === 'root'
            ? ''
            : parent?.type === 'atrule' &&
                parent.parent?.type === 'root' &&
                parent.name === 'media' &&
                /^\(max-width:\s*\d+(?:\.\d+)?px\)$/.test(parent.params)
              ? parent.params
              : undefined
        const series = attrs.get(d.prop) ?? new Map<string, string>()
        if (condition === undefined || d.important || series.has(condition)) throw Error('Ambiguous cascade')
        series.set(condition, d.value.trim())
        attrs.set(d.prop, series)
      }
    })
  return attrs
}
const single = (v: Series | undefined) => (v?.size === 1 ? v.get('') : undefined)
const full = (v: Box) => single(v.get('width')) === '100%' && single(v.get('height')) === '100%'
function square(v: Box) {
  const w = v.get('width'),
    h = v.get('height')
  if (w && h && w.size === h.size && [...w].every(([k, x]) => x === h.get(k))) return w
  if (/^1(?:\s*\/\s*1)?$/.test(single(v.get('aspect-ratio')) ?? '') && (!w || !h)) return w ?? h
}
function squareInset(ctx: Context, box: Box) {
  if (!ctx.options.containerSizes || !box.has('border')) return 0
  const { borderBox, rem } = defaults(ctx.styles.global)
  if (box.has('box-sizing') ? single(box.get('box-sizing')) !== 'border-box' : !borderBox) return 0
  const border = single(box.get('border'))
  if (!border || [...box.keys()].some((k) => k.startsWith('border-') || k.startsWith('padding'))) return 0
  try {
    const width = borderPixels(border, rem)
    return Number.isInteger(width) ? 2 * width : 0
  } catch {
    return 0
  }
}
function squareLayout(series: Series, inset = 0): Layout | undefined {
  if (!series.has('') || series.size > 7) return
  const sizes: string[] = [],
    slots: number[] = []
  let previous = Infinity
  for (const [media, value] of series) {
    const limit = media ? parseFloat(media.split(':')[1]) : Infinity
    if (sizes.length && limit >= previous) return
    previous = limit
    const pixels = /^(\d+)px$/.exec(value) ?? /^min\((\d+)px,\s*\d+(?:\.\d+)?vw\)$/.exec(value)
    // Keep the author's bounded viewport expression in sizes. Use a
    // phone estimate only to choose candidate widths for the encoder.
    const clamp =
      /^min\(clamp\((\d+)px,\s*[\d.]+vh,\s*(\d+)px\),\s*clamp\((\d+)px,\s*(\d+(?:\.\d+)?)vw,\s*(\d+)px\)\)$/.exec(
        value,
      )
    if (!pixels && !clamp) return
    const target = pixels
      ? Number(pixels[1])
      : Math.min(
          Number(clamp![2]),
          Number(clamp![5]),
          media ? Math.max(Number(clamp![3]), Math.ceil(4.16 * Number(clamp![4]))) : Infinity,
        )
    if (!Number.isFinite(target) || target < 16 || target > 4096) return
    const width = target - inset
    if (width < 16) return
    const size = inset
      ? value.startsWith('min(')
        ? 'max(1px, calc(' + value + ' - ' + inset + 'px))'
        : width + 'px'
      : value
    sizes.unshift((media ? media + ' ' : '') + size)
    slots.unshift(width)
  }
  return {
    source: 'component',
    basis: 'container-bound',
    sizes: sizes.join(', '),
    slots,
    reserve: false,
    ...(inset ? { geometry: { mode: 'square' as const, mobileWidth: slots[0] } } : {}),
  }
}

async function vueContainer(
  ctx: Context,
  id: string,
  call: ComponentCall,
  hops: Hop[],
  resolver: Resolver,
  leaf: Root[],
) {
  const last = hops.at(-1)!
  const { parent, root, attrs } = last.port
  if (
    !root ||
    !parent ||
    !/^(div|span|figure)$/.test(root) ||
    attrs.some((a) => /^(style|width|height)$/.test(a.name) || (a.dynamic && a.name === 'class'))
  )
    return
  const classes = attrs.find((a) => a.name === 'class')?.value?.split(/\s+/) ?? []
  if (!full(box(leaf, { tag: 'img', classes }))) return
  if (parent.attrs.some((a) => a.name === 'style' || (a.name === 'class' && a.dynamic && !a.inheritedClass)))
    return
  const local = box(leaf, parent)
  const own = square(local)
  if (own && single(own) !== '100%') return squareLayout(own, squareInset(ctx, local))
  if (local.size && !full(local)) return
  const prev = hops.at(-2)
  if (!prev) return
  const cls = prev.port.attrs.find((a) => a.name === 'class')
  if (cls?.dynamic || prev.port.attrs.some((a) => a.name === 'style')) return
  const roots = await styles(ctx, prev.file, prev.port.source)
  // A class passed to a single root can size a full-bleed image. For an
  // outer wrapper require a separate rule proving that the root fills it.
  const outer = prev.port.parent
  let selected: Box = cls?.value ? box(roots, { tag: root, classes: cls.value.split(/\s+/) }) : new Map()
  let series = square(selected)
  if (!series && outer && (full(local) || full(box(roots, parent, outer)))) {
    // An optional class controlled by an omitted Boolean prop is absent.
    // Other dynamic container overrides cannot be resolved here.
    const incoming = hops.at(-3)?.port.attrs ?? call.attrs
    if (
      outer.attrs.some(
        (a) =>
          a.name === 'style' ||
          (a.name === 'class' && a.dynamic && (!a.when || incoming.some((x) => x.name === a.when))),
      )
    )
      return
    selected = box(roots, outer)
    series = square(selected)
  }
  if (!series) return
  const variable = /^var\((--[\w-]+)\)$/.exec(single(series) ?? '')
  if (variable) {
    if (!call.container) return
    const resolved = await resolver(call.container, id)
    if (!resolved?.endsWith('.vue')) return
    const file = await realpath(resolved)
    if (
      !inside(ctx.config.root, file) ||
      slash(file).includes('/node_modules/') ||
      (await stat(file)).size > 512 * 1024
    )
      return
    const source = await readFile(file, 'utf8')
    if (!/<slot\b|\buseSlots\s*\(\s*\)/.test(source)) return
    series = box(await styles(ctx, file, source)).get(variable[1])
  }
  if (series) return squareLayout(series, squareInset(ctx, selected))
}

export function componentLayout(
  ctx: Context,
  id: string,
  call: ComponentCall,
  hops: Hop[],
  resolver: Resolver,
) {
  const { file, port } = hops.at(-1)!
  const compute = () => resolveLayout(ctx, id, call, hops, resolver)
  // A React leaf reads only its own AST and styles. Vue may inherit
  // call-site classes or Sass variables, so keep its per-caller probe.
  if (file.endsWith('.vue')) return compute()
  const cache = (ctx.bridges.reactLayouts ??= new WeakMap())
  const prior = cache.get(port)
  const sheets = ctx.styles.global.length
  if (prior?.sheets === sheets) {
    ctx.bridges.sharedLayouts++
    return prior.result
  }
  const result = compute()
  cache.set(port, { sheets, result })
  void result.catch(() => {
    if (cache.get(port)?.result === result) cache.delete(port)
  })
  return result
}

async function resolveLayout(
  ctx: Context,
  id: string,
  call: ComponentCall,
  hops: Hop[],
  resolver: Resolver,
): Promise<Layout | undefined> {
  const { file, port } = hops.at(-1)!
  const vue = file.endsWith('.vue')
  const target: Site = { syntax: vue ? 'vue' : 'jsx', attrs: port.attrs, protected: false }
  const sheets = new Set([
    ...ctx.styles.global,
    ...(await moduleSheets(ctx.config.root, file, port.source, ctx.styles, resolver)),
  ])
  const leaf = vue ? await styles(ctx, file, port.source) : []
  if (vue && /<style\b[^>]*\blang=["']scss["']/.test(port.source)) {
    for (const sheet of await loadSheets(
      ctx.config.root,
      file,
      ctx.styles,
      resolver,
      [],
      leaf.map((x) => x.toString()),
    ))
      sheets.add(sheet)
  }
  if (ctx.options.containerSizes && port.parent) {
    let frames: ReturnType<typeof jsxFrames> | undefined
    const sites = vue
      ? vueSites(port.source, file)
      : jsxSites(port.source, file.endsWith('.tsx'), undefined, (ast) => {
          frames = jsxFrames(ast)
        })
    const leaf = sites.find((s) => s.attrs.some((a) => a.start === port.offset))
    target.frame = leaf?.frame ?? frames?.get(leaf?.elementStart ?? -1)
  }
  const direct = inferLayout(target, [...sheets], ctx.options.containerSizes)
  if (direct?.geometry) return { ...direct, source: 'component' }
  const parent = port.parent
  if (
    vue &&
    direct &&
    !parent &&
    (hops.at(-2)?.port.attrs ?? call.attrs).some((a) => /^(class|style|width|height)$/.test(a.name))
  )
    return
  // Only substitute a containing width when the image fills its parent.
  // Exclude type selectors for the img itself from the parent's cascade.
  if (
    direct?.sizes === '100vw' &&
    direct.basis === 'viewport-bound' &&
    parent &&
    /^(div|section|aside|article|figure)$/.test(parent.tag)
  ) {
    const parentSheets = [...sheets].map((sheet) => ({
      ...sheet,
      rules: sheet.rules
        .filter((r) => !/^img\b/.test(r.selector))
        .map((r) => ({
          ...r,
          selector: r.selector.replace(new RegExp('^' + parent.tag + '(?=[.#]|$)'), 'img'),
        })),
    }))
    const container = inferLayout({ ...target, frame: undefined, attrs: parent.attrs }, parentSheets)
    if (container && /^\d+px$/.test(container.sizes))
      return { ...container, reserve: direct.reserve, source: 'component', basis: 'container-bound' }
  }
  if (direct || !vue) return direct
  if (!leaf.length) return
  return vueContainer(ctx, id, call, hops, resolver, leaf)
}
