import postcss, { type Root, type Rule } from 'postcss'
import type { Cell, Frame, Site } from './sources.js'
import type { Layout, Sheet } from './layout.js'

type Props = Record<string, string>
type Match = { selector: string; media: string; props: Props }
const relevant =
  /^(?:order|visibility|content-visibility|opacity|contain|rotate|perspective|place-items|place-self|justify-self|justify-items|align-items|align-self|overflow(?:-x)?|float|writing-mode|columns|column-count|max-inline-size|min-inline-size|display|box-sizing|width|max-width|min-width|inline-size|position|grid(?:-.+)?|flex(?:-.+)?|gap|column-gap|padding(?:-.+)?|margin(?:-.+)?|border(?:-(?:inline|left|right|width|inline-width|left-width|right-width))?|transform|scale|zoom|font-size|all)$/
function properties(rule: Rule, image?: Props) {
  const out: Props = Object.create(null)
  for (const d of rule.nodes) {
    if (d.type !== 'decl') continue
    const key = d.prop.toLowerCase()
    const target = relevant.test(key)
      ? out
      : image && /^(?:(?:min-|max-)?(?:height|block-size)|aspect-ratio|object-fit)$/.test(key)
        ? image
        : undefined
    if (target) target[key] = d.important || key in target ? '?' : d.value.trim()
  }
  return out
}
export function geometryRules(root: Root, imageBoxes?: Match[]) {
  const matches: Match[] = []
  root.walkRules((rule) => {
    const image = imageBoxes && Object.create(null)
    const props = properties(rule, image)
    const hasBox = image && Object.keys(image).length
    const hasProps = Object.keys(props).length
    if (!hasProps && !hasBox) return
    const p = rule.parent
    const media =
      p?.type === 'root'
        ? ''
        : p?.type === 'atrule' && p.name === 'media' && p.parent?.type === 'root'
          ? p.params
          : '?'
    for (const name of rule.selectors) {
      const selector = name.trim(),
        condition = media.replace(/:\s*/, ': ')
      if (hasProps) matches.push({ selector, media: condition, props })
      if (hasBox) imageBoxes?.push({ selector, media: condition, props: image })
    }
  })
  return matches
}

function reject(): never {
  throw Error('Unresolved layout')
}
const number = (n: number) => Number(n.toFixed(5))
function px(value: string, rem: number) {
  if (value === '0') return 0
  const m = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(value)
  if (!m) return reject()
  const result = Number(m[1]) * (m[2] === 'rem' ? rem : 1)
  if (!Number.isFinite(result) || result > 65536) return reject()
  return result
}
function axis(value: string, rem: number, auto = false) {
  const v = value.split(/\s+/)
  if (!v.length || v.length > 4) reject()
  const read = (s: string) => (auto && s === 'auto' ? 0 : px(s, rem))
  return read(v[1] ?? v[0]) + read(v[3] ?? v[1] ?? v[0])
}
function inset(p: Props, name: 'padding' | 'margin', rem: number) {
  const auto = name === 'margin'
  const shorthand = p[name] ?? p[name + '-inline']
  if ((p[name] && p[name + '-inline']) || Object.keys(p).some((k) => k.startsWith(name + '-inline-')))
    reject()
  const left = p[name + '-left'],
    right = p[name + '-right']
  if (shorthand && (left || right)) reject()
  if (p[name]) return axis(p[name], rem, auto)
  const both = p[name + '-inline']?.split(/\s+/)
  const read = (v?: string) => (!v || (auto && v === 'auto') ? 0 : px(v, rem))
  return read(left ?? both?.[0]) + read(right ?? both?.[1] ?? both?.[0])
}
export function borderPixels(value: string, rem = 16) {
  if (value === 'none' || value === '0') return 0
  if (!/\b(solid|double|inset|outset|dashed|dotted|groove|ridge)\b/.test(value)) reject()
  const width = value.split(/\s+/).find((s) => /^\d+(?:\.\d+)?(?:px|rem)$/.test(s))
  return width ? px(width, rem) : reject()
}
function border(p: Props, rem: number) {
  const names = Object.keys(p).filter((n) => n.startsWith('border'))
  if (!names.length) return 0
  if (names.length === 1 && p.border) return 2 * borderPixels(p.border, rem)
  if (names.every((n) => /^border-(?:left|right)$/.test(n)))
    return borderPixels(p['border-left'] ?? '0', rem) + borderPixels(p['border-right'] ?? '0', rem)
  return reject()
}

export function defaults(sheets: Sheet[]) {
  let rem: number | undefined
  let borderBox = sheets.some((s) => s.preflight)
  for (const sheet of sheets) {
    for (const { selector, media, props } of sheet.geometry ?? []) {
      if (selector === '*' && props['box-sizing']) borderBox = !media && props['box-sizing'] === 'border-box'
      if ((selector === 'html' || selector === ':root') && props['font-size']) {
        const current = Number(/^(\d+(?:\.\d+)?)px$/.exec(props['font-size'])?.[1])
        rem = media || (rem !== undefined && current !== rem) ? NaN : current
      }
    }
  }
  return { borderBox, rem: rem ?? 16 }
}

type Layers = Map<string, Props>
function put(layers: Layers, media: string, props: Props) {
  if (media && !/^\((?:min|max)-width:\s*\d+(?:\.\d+)?px\)$/.test(media)) reject()
  const row = layers.get(media) ?? Object.create(null)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'font-size') continue
    if (value === '?' || (row[key] && row[key] !== value)) reject()
    row[key] = value
  }
  layers.set(media, row)
}
function utilities(token: string, sheet: Sheet, layers: Layers, rem: number) {
  const parts = token.split(':')
  const c = parts.pop()!
  if (
    !/^(?:contents$|space-x-|justify-items-|justify-self-|place-items-|place-self-|rotate-|skew-|transform$|overflow-x-|overflow-|!?-?(?:grid|gap|flex|basis|grow|shrink|col-|w-|max-w-|min-w-|[pm](?:x|l|r)?-|border(?:$|-[0-9[]))|absolute|fixed|hidden|block|inline-flex|inline-grid|scale-)/.test(
      c,
    )
  )
    return
  const b = parts.length === 1 ? sheet.screens.get(parts[0]) : undefined
  if (parts.length && !b?.endsWith('px')) reject()
  const add = (key: string, value: string) => put(layers, b ? '(min-width: ' + b + ')' : '', { [key]: value })
  const space = /^(px|pl|pr|p|mx|ml|mr|m|gap|gap-x)-(\d+(?:\.\d+)?|\[\d+(?:\.\d+)?px\])$/.exec(c)
  if (space) {
    const unit = space[2].startsWith('[')
      ? space[2].slice(1, -1)
      : number((Number(space[2]) * rem) / 4) + 'px'
    if (space[1].startsWith('gap')) return add('column-gap', unit)
    const prefix = space[1][0] === 'p' ? 'padding' : 'margin'
    const side = space[1][1]
    if (side !== 'r') add(prefix + '-left', unit)
    if (side !== 'l') add(prefix + '-right', unit)
    return
  }
  if (c === 'mx-auto') return
  if (/^overflow-(x-)?(hidden|scroll|auto|visible|clip)$/.test(c))
    return add(c.startsWith('overflow-x-') ? 'overflow-x' : 'overflow', c.split('-').at(-1)!)
  if (['flex', 'grid', 'block', 'hidden'].includes(c)) return add('display', c === 'hidden' ? 'none' : c)
  if (c === 'absolute' || c === 'fixed') return add('position', c)
  if (c === 'flex-1') return add('flex', '1')
  if (/^flex-(col|row)(-reverse)?$/.test(c)) return add('flex-direction', c.slice(5).replace('col', 'column'))
  if (c === 'flex-nowrap') return add('flex-wrap', 'nowrap')
  if (c === 'min-w-0') return add('min-width', '0')
  if (c === 'w-full') return add('width', '100%')
  if (c === 'w-auto') return add('width', 'auto')
  const width = /^(max-)?w-\[(\d+(?:\.\d+)?(?:px|%))\]$/.exec(c)
  if (width) return add(width[1] ? 'max-width' : 'width', width[2])
  if (/^grid-cols-\d+$/.test(c))
    return add('grid-template-columns', 'repeat(' + c.slice(10) + ',minmax(0,1fr))')
  reject()
}

function layers(cell: Cell, sheets: Sheet[], rem: number) {
  if (
    cell.unsafe ||
    !cell.tag ||
    cell.attrs.some((a) => a.dynamic && /^(style|class|className|id)$/.test(a.name))
  )
    reject()
  const attr = (name: string) => cell.attrs.find((a) => a.name === name)?.value
  const classes = (attr('class') ?? attr('className') ?? '').split(/\s+/).filter(Boolean)
  const id = attr('id')
  const result: Layers = new Map()
  const order = new Map<string, { media: string; rank: number }>()
  for (const sheet of sheets)
    for (const { selector, media, props } of sheet.geometry ?? []) {
      if (selector === '*') {
        if (
          Object.entries(props).some(
            ([k, v]) =>
              !['box-sizing', 'font-size'].includes(k) &&
              !(/^(?:padding|margin)$/.test(k) && /^0(?:px)?$/.test(v)),
          )
        )
          reject()
        continue
      }
      const match = /^([\w-]+)?(?:([.#])([\w-]+))?$/.exec(selector)
      if (!match) {
        const last = /:(?:where|is|not|has)\(/.test(selector)
          ? selector
          : (selector.split(/[\s>+~]/).at(-1) ?? '')
        if (
          last === '*' ||
          last.split(/[:[]/)[0] === cell.tag ||
          (id && [...last.matchAll(/#([\w-]+)/g)].some((m) => m[1] === id)) ||
          [...last.matchAll(/\.([\w-]+)/g)].some((m) => classes.includes(m[1])) ||
          [...last.matchAll(/\[([\w-]+)/g)].some((m) => attr(m[1]) !== undefined)
        )
          reject()
        continue
      }
      if (
        (match[1] && match[1] !== cell.tag) ||
        (match[2] === '.' && !classes.includes(match[3])) ||
        (match[2] === '#' && id !== match[3])
      )
        continue
      const rank = (match[1] ? 1 : 0) + (match[2] === '.' ? 10 : match[2] === '#' ? 100 : 0)
      for (const key of Object.keys(props)) {
        const prev = order.get(key)
        if (
          prev &&
          prev.media !== media &&
          (rank < prev.rank ||
            !media ||
            (prev.media &&
              (media.startsWith('(min-')
                ? breakpoint(media) <= breakpoint(prev.media)
                : breakpoint(media) >= breakpoint(prev.media))))
        )
          reject()
        order.set(key, { media, rank })
      }
      put(result, media, props)
    }
  const tw = sheets.find((s) => s.utilities)
  if (tw) {
    const computed: Layers = new Map()
    for (const c of classes) utilities(c, tw, computed, rem)
    for (const [key, props] of computed) {
      if (Object.keys(props).some((k) => order.has(k))) reject()
      put(result, key, props)
    }
  }
  const style = attr('style')
  if (style) {
    const rule = postcss.parse('a{' + style + '}').first
    if (rule?.type !== 'rule') reject()
    const props = properties(rule)
    if ([...result].some(([key, p]) => key && Object.keys(props).some((k) => k in p))) reject()
    put(result, '', props)
  }
  return result
}

// A fluid content width is min(viewport * factor - inset, pixel cap).
// Round only when serializing, so nested columns never accumulate truncation.
class Width {
  factor = 1
  offset = 0
  cap = Infinity
  scale(f: number) {
    this.factor *= f
    this.offset *= f
    this.cap *= f
  }
  subtract(n: number) {
    this.offset += n
    this.cap -= n
  }
  at(viewport: number) {
    if (!this.factor) return this.cap
    return Math.min(this.cap, viewport * this.factor - this.offset)
  }
  text() {
    if (!this.factor) return number(this.cap) + 'px'
    const fluid = number(this.factor * 100) + 'vw'
    const value = this.offset ? 'calc(' + fluid + ' - ' + number(this.offset) + 'px)' : fluid
    return isFinite(this.cap) ? 'min(' + value + ', ' + number(this.cap) + 'px)' : value
  }
}

function zeroMinimum(p: Props) {
  return (
    /^0(?:px)?$/.test(p['min-width'] ?? '') ||
    /^(hidden|scroll|auto)$/.test(p['overflow-x'] ?? p.overflow ?? '')
  )
}
function columns(template: string) {
  const t = template.replace(/\s+/g, '')
  const count = /^repeat\((\d+),(?:1fr|minmax\(0(?:px)?,1fr\))\)$/.exec(t)
  const n = count ? Number(count[1]) : /^(?:1fr\s+)+1fr$/.test(template) ? template.split(/\s+/).length : 0
  if (n < 1 || n > 12) reject()
  return n
}
function gap(p: Props, rem: number) {
  if (p.gap && p['column-gap']) reject()
  const value = p['column-gap'] ?? p.gap?.split(/\s+/).at(-1) ?? '0'
  return px(value, rem)
}
function resize(w: Width, p: Props, rem: number, borderBox: boolean, distributed: boolean) {
  if (
    (p.float && p.float !== 'none') ||
    p['writing-mode'] ||
    p.columns ||
    p['column-count'] ||
    p['max-inline-size'] ||
    p['min-inline-size'] ||
    (p.position && /absolute|fixed/.test(p.position)) ||
    p.contain ||
    p.rotate ||
    p.perspective ||
    p['place-self'] ||
    p['place-items'] ||
    p['justify-self'] ||
    p['justify-items'] ||
    p['align-self'] ||
    (p.display === 'flex' &&
      p['flex-direction']?.startsWith('column') &&
      p['align-items'] &&
      p['align-items'] !== 'stretch') ||
    p.transform ||
    p.zoom ||
    p.scale ||
    p.all ||
    p['inline-size'] ||
    (p['min-width'] && !/^0(?:px)?$/.test(p['min-width']))
  )
    reject()
  const declared = p.width && p.width !== 'auto'
  const margin = inset(p, 'margin', rem)
  if (!distributed && !declared) w.subtract(margin)
  if (declared) {
    if (p.width.endsWith('%')) {
      const value = Number(p.width.slice(0, -1))
      if (!(value > 0 && value <= 100)) reject()
      w.scale(value / 100)
    } else {
      w.factor = 0
      w.offset = 0
      w.cap = px(p.width, rem)
    }
  }
  const edges = inset(p, 'padding', rem) + border(p, rem)
  if (p['box-sizing'] && !/^(content|border)-box$/.test(p['box-sizing'])) reject()
  const boxed = p['box-sizing'] ? p['box-sizing'] === 'border-box' : borderBox
  if (!declared && !boxed) w.subtract(edges)
  if (p['max-width'] && p['max-width'] !== '100%') w.cap = Math.min(w.cap, px(p['max-width'], rem))
  if (boxed) w.subtract(edges)
}

export type LayoutInput = { width?: string; max?: string; height?: string }
const breakpoint = (s: string) => parseFloat(s.split(':')[1])
export function containerLayout(
  site: Site,
  sheets: Sheet[],
  boxes: Map<string, LayoutInput>,
  base: Layout,
): Layout | undefined {
  if (!site.frame?.parent || base.basis !== 'viewport-bound') return
  try {
    const path: Frame[] = []
    for (let f: Frame | undefined = site.frame.parent; f && f.item.tag !== 'html'; f = f.parent) {
      if (
        path.length === 10 ||
        !/^(body|div|section|aside|main|figure|header|footer|article|li|ul|nav|a)$/.test(f.item.tag)
      )
        reject()
      path.unshift(f)
    }
    if (!path.length) return
    const { rem, borderBox } = defaults(sheets)
    const map = new Map<Cell, Layers>()
    const get = (cell: Cell) => {
      if (!map.has(cell)) map.set(cell, layers(cell, sheets, rem))
      return map.get(cell)!
    }
    const imageRules = new Map([...boxes].map(([key, value]) => [key.replace(/:\s*/, ': '), value]))
    const points = new Set([...imageRules.keys()].filter(Boolean))
    for (const frame of path) {
      for (const key of get(frame.item).keys()) if (key) points.add(key)
      if ([...get(frame.item).values()].some((p) => p.display === 'flex') && frame.children.length <= 12)
        for (const child of frame.children) {
          if (child === site.frame.item || child.unsafe) continue
          try {
            for (const k of get(child).keys()) if (k) points.add(k)
          } catch {
            /* checked if a row is used */
          }
        }
    }
    if (points.size > 10) reject()
    const min = [...points][0]?.startsWith('(min-') ?? true
    if ([...points].some((k) => !k.endsWith('px)') || k.startsWith('(min-') !== min)) reject()
    const keys = [...points].sort((a, b) => (min ? 1 : -1) * (breakpoint(a) - breakpoint(b)))
    const applied = ['']
    const outputs: { key: string; value: string }[] = []
    let mobileWidth: number | undefined, compactWidth: number | undefined, wideWidth: number | undefined
    let mode: 'block' | 'grid' | 'flex' = 'block'
    for (const key of ['', ...keys]) {
      if (key) applied.push(key)
      const lookup = (cell: Cell): Props =>
        Object.assign(Object.create(null), ...applied.map((k) => get(cell).get(k)))
      const image = Object.assign({}, ...applied.map((k) => imageRules.get(k))) as LayoutInput
      const w = new Width()
      let distributed = false
      for (const [i, frame] of path.entries()) {
        const parent = lookup(frame.item)
        const child = path[i + 1]?.item ?? site.frame.item
        resize(w, parent, rem, borderBox, distributed)
        distributed = false
        if (
          parent.display === 'flex' &&
          (parent['flex-flow'] ||
            (parent['flex-wrap'] && parent['flex-wrap'] !== 'nowrap') ||
            (parent['flex-direction'] && !/^(row|column)(-reverse)?$/.test(parent['flex-direction'])))
        )
          reject()
        if (parent.display === 'grid') {
          if (
            !parent['grid-template-columns'] ||
            parent.grid ||
            parent['grid-template'] ||
            parent['grid-auto-flow'] ||
            parent['grid-template-areas']
          )
            reject()
          // An explicit placement on a sibling may create implicit tracks.
          if (frame.children.length > 48) reject()
          for (const sibling of frame.children) {
            if (sibling === child || sibling.unsafe) continue
            if (
              [...get(sibling).values()].some((p) =>
                Object.keys(p).some((k) => k.startsWith('grid-column') || k === 'grid-area'),
              )
            )
              reject()
          }
          const n = columns(parent['grid-template-columns'])
          const target = lookup(child)
          if (
            Object.keys(target).some(
              (k) =>
                k.startsWith('grid-column') ||
                k === 'grid-area' ||
                k === 'justify-self' ||
                k === 'place-self',
            ) ||
            target.position === 'absolute'
          )
            reject()
          // Bare 1fr tracks have an intrinsic minimum and can overflow.
          if (
            !parent['grid-template-columns'].includes('minmax') &&
            n > 1 &&
            (frame.variable ||
              frame.children.length > 24 ||
              frame.children.some((c) => !zeroMinimum(lookup(c))))
          )
            reject()
          w.subtract((n - 1) * gap(parent, rem))
          w.scale(1 / n)
          mode = 'grid'
        } else if (parent.display === 'flex' && !parent['flex-direction']?.startsWith('column')) {
          if (frame.variable || frame.children.length > 12) reject()
          if (frame.children.length === 1) continue
          const active = frame.children
            .map((c) => [c, lookup(c)] as const)
            .filter(([, p]) => p.display !== 'none' && !/^(absolute|fixed)$/.test(p.position ?? ''))
          if (active.length === 1 && active[0][0] === child) continue
          if (active.length < 2 || !active.some(([c]) => c === child)) reject()
          let margins = 0
          for (const [, p] of active) {
            if (
              !/^1(?:\s+1\s+0(?:%|px)?)?$/.test(p.flex ?? '') ||
              p['flex-basis'] ||
              p['flex-grow'] ||
              p['flex-shrink'] ||
              p.width ||
              p['max-width'] ||
              (p.position && /absolute|fixed/.test(p.position))
            )
              reject()
            if ((!site.columnAt && !zeroMinimum(p)) || (p['min-width'] && !/^0(?:px)?$/.test(p['min-width'])))
              reject()
            if (!site.columnAt && (inset(p, 'padding', rem) || border(p, rem))) reject()
            margins += inset(p, 'margin', rem)
          }
          w.subtract(margins + (active.length - 1) * gap(parent, rem))
          w.scale(1 / active.length)
          distributed = true
          mode = 'flex'
        } else if (parent.display && !/^(flex|block|flow-root)$/.test(parent.display)) reject()
      }
      let value: string
      if (!image.width) reject()
      if (image.width === 'auto') value = 'intrinsic'
      else if (image.width.endsWith('vw')) value = image.width
      else if (image.width.endsWith('px')) value = image.width
      else {
        if (!image.width.endsWith('%')) reject()
        w.scale(parseFloat(image.width) / 100)
        if (image.max && image.max !== '100%') w.cap = Math.min(w.cap, px(image.max, rem))
        if (w.cap <= 0 || !Number.isFinite(w.offset) || (w.at(320) <= 0 && (!key || !min))) reject()
        value = w.text()
        if (image.height === '100%' && site.columnAt && key && breakpoint(key) >= site.columnAt)
          value = 'max(' + value + ', ' + Math.ceil(site.columnAt * 0.55) + 'px)'
      }
      // Each reference viewport can be on a different side of a CSS
      // breakpoint. Never extrapolate a narrow layout past a column change.
      const matches = (viewport: number) =>
        !key || (min ? breakpoint(key) <= viewport : breakpoint(key) >= viewport)
      const sample = (viewport: number) =>
        image.width!.endsWith('%') ? Math.ceil(w.at(viewport)) : undefined
      if (matches(368)) compactWidth = sample(368)
      if (matches(416)) mobileWidth = sample(416)
      if (matches(430)) wideWidth = sample(430)
      if (outputs.at(-1)?.value !== value) outputs.push({ key, value })
    }
    const sizes = outputs
      .reverse()
      .map((x) => (x.key ? x.key + ' ' : '') + x.value)
      .join(', ')
    if (sizes === base.sizes || !mobileWidth || mobileWidth <= 0) return
    return {
      ...base,
      basis: 'container-bound',
      sizes,
      geometry: { mode, mobileWidth, compactWidth, wideWidth },
    }
  } catch {
    return
  }
}
