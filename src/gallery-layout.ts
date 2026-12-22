import type { Layout, Sheet } from './layout.js'
import type { Frame, Site } from './sources.js'

type Props = Record<string, string>
type Pair = { small: Props; wide: Props; breakpoint?: string }
type Group = { layout: Layout; urls?: string[] }
const src = (s: Site) => s.attrs.find((a) => a.name === 'src')!.value!
const length = /^(?:\d+(?:\.\d+)?)(?:px|rem)$/
const attr = (f: Frame, key: string) => f.item.attrs.find((a) => a.name === key)?.value
function sharedLayout(kind: 'flex' | 'carousel', breakpoint: string, mobile: string): Layout {
  return {
    source: 'css',
    basis: 'viewport-bound',
    reserve: false,
    gallery: true,
    galleryLayout: kind,
    sizes: '(min-width: ' + breakpoint + ') intrinsic, min(intrinsic, ' + mobile + ')',
    ...(kind === 'flex' ? { squareCover: true } : {}),
  }
}

// A chain of literal tags/classes, with either child or descendant combinators.
// Treat an unsupported selector that could address this node as ambiguous.
export function applies(frame: Frame, selector: string) {
  if (/::(?:before|after)$/.test(selector)) return false
  if (/:\w+\(|[+~]/.test(selector)) return
  const conditional = /:(?:hover|focus|active)$/.test(selector)
  if (conditional) selector = selector.slice(0, selector.lastIndexOf(':'))
  const parts = selector
    .replace(/\s*>\s*/g, ' > ')
    .split(/\s+/)
    .reverse()
  const match = (f: Frame, token: string) => {
    if (token === '*') return true
    const tag = /^[\w-]+/.exec(token)?.[0]
    if (tag && tag !== f.item.tag) return false
    const classes = attr(f, 'class')?.split(/\s+/)
    for (const m of token.matchAll(/([.#])([\w-]+)/g))
      if (m[1] === '.' ? !classes?.includes(m[2]) : attr(f, 'id') !== m[2]) return false
    if (!/^[\w-]*(?:[.#][\w-]+)*$/.test(token)) return undefined
    return true
  }
  let f: Frame | undefined = frame
  let direct = true
  for (const token of parts) {
    if (token === '>') {
      direct = true
      continue
    }
    while (f) {
      const ok = match(f, token)
      if (ok === undefined) return
      if (ok) break
      if (direct) return false
      f = f.parent
    }
    if (!f) return false
    f = f.parent
    direct = false
  }
  return conditional ? undefined : true
}

function styles(sheets: Sheet[]) {
  const cache = new Map<Frame, Pair | undefined>()
  const read = (frame: Frame) => {
    if (frame.item.unsafe || attr(frame, 'style') !== undefined) return
    const pair: Pair = { small: Object.create(null), wide: Object.create(null) }
    for (const sheet of sheets) {
      if (sheet.utilities) return
      for (const rules of [sheet.geometry, sheet.imageBoxes])
        for (const { selector, props, media } of rules ?? []) {
          const match = applies(frame, selector)
          if (match === false) continue
          if (match === undefined) return
          const layer = media ? pair.wide : pair.small
          for (const [key, val] of Object.entries(props)) {
            if (key.startsWith('margin') && /-|calc\(|var\(/.test(val)) return
            if (
              /^(?:opacity|visibility|align-items|box-sizing|margin.*|padding.*|border.*|gap|font-size|overflow|justify-items)$/.test(
                key,
              )
            )
              continue
            if (frame.item.tag !== 'img' && /height$/.test(key)) continue
            if (key === 'transform' && /^translate\([^)]+\)$/.test(val)) continue
            if (!/^(?:width|height|max-width|display|flex-direction|position|object-fit)$/.test(key)) return
            if (key === 'position' && /^(?:relative|absolute)$/.test(val) && frame.item.tag === 'img')
              continue
            if (val === '?' || (layer[key] && layer[key] !== val)) return
            if (media) {
              const bp = /^(?:(?:only )?screen and )?\(min-width: (\d+px)\)$/.exec(media)?.[1]
              if (!bp || (pair.breakpoint && pair.breakpoint !== bp)) return
              pair.breakpoint = bp
            }
            layer[key] = val
          }
        }
    }
    return pair
  }
  return (f: Frame) => {
    if (!cache.has(f)) cache.set(f, read(f))
    return cache.get(f)
  }
}

// Replaced elements contribute their intrinsic width to flex min-content.
// Keep that width in the desktop media branch, even for initially hidden
// peers. On mobile every visible use must fit the shared source size.
export function galleryLayouts(groups: Map<string, Site[]>, writers: Set<Site>, sheets: Sheet[]) {
  const result = new Map<Site, Group>()
  const css = styles(sheets)
  function bounded(parent: Frame) {
    for (let f: Frame | undefined = parent; f; f = f.parent) {
      const box = css(f)?.small
      if (
        !box ||
        (box.width && box.width !== '100%') ||
        (box['max-width'] && !/^(?:100%|\d+px)$/.test(box['max-width'])) ||
        (box.position && box.position !== 'relative') ||
        (box.display && !['block', 'flex'].includes(box.display)) ||
        (box.display === 'flex' && box['flex-direction'] !== 'column')
      )
        return false
    }
    return true
  }
  const plain = (site: Site) => {
    const box = css(site.frame!)
    return box?.small['max-width'] === '100%' && !box.breakpoint && Object.keys(box.small).length === 1
  }
  const parents = new Map<Frame, Site[]>()
  for (const list of groups.values())
    for (const s of list) {
      const p = s.frame!.parent!
      if (!parents.has(p)) parents.set(p, [])
      parents.get(p)!.push(s)
    }
  for (const list of groups.values()) {
    if (list.length > 2) continue
    const main = list.find((s) => writers.has(s) && css(s.frame!)?.small['object-fit'] === 'cover')
    const peer = list.find((s) => s !== main)
    if (!main || (peer && !writers.has(peer))) continue
    const p = main.frame!.parent!,
      root = p.parent
    if (!root || !bounded(root)) continue
    const container = css(root),
      parent = css(p),
      image = css(main.frame!)
    const bp = container?.breakpoint
    if (!bp || !parent || !image || (container?.wide.display && container.wide.display !== 'flex')) continue
    if (
      container.small.display === 'flex' &&
      container.small['flex-direction'] === 'column' &&
      container.wide['flex-direction'] === 'row' &&
      /^(?:[1-9]\d?(?:\.\d+)?|100)%$/.test(parent.wide.width) &&
      parent.breakpoint === bp &&
      bounded(p) &&
      image.small.width === '100%' &&
      image.small['object-fit'] === 'cover' &&
      length.test(image.small.height) &&
      image.breakpoint === bp &&
      (!image.wide.width || image.wide.width === '100%') &&
      image.wide.height === 'auto' &&
      (!image.wide['object-fit'] || image.wide['object-fit'] === 'fill')
    ) {
      const limits = ['100vw', image.small.height]
      if (peer) {
        const dialog = css(peer.frame!.parent!),
          photo = css(peer.frame!)
        if (
          dialog?.small.position !== 'fixed' ||
          dialog.small.display !== 'none' ||
          dialog.breakpoint ||
          !photo ||
          photo.breakpoint ||
          !length.test(photo.small.width) ||
          photo.small.height ||
          photo.small['object-fit']
        )
          continue
        limits.push(photo.small.width)
      }
      const layout = sharedLayout('flex', bp, 'max(' + limits.join(', ') + ')')
      for (const s of list) result.set(s, { layout })
    }
  }
  // A static stack of mobile slides and its desktop sibling share the
  // first file. Reuse the slide URLs only when the breakpoint is reciprocal.
  for (const [stack, slides] of parents) {
    if (
      slides.length < 2 ||
      slides.length > 16 ||
      !stack.parent ||
      stack.variable ||
      stack.children.filter((c) => c.tag === 'img').length !== slides.length ||
      slides.some((s) => writers.has(s)) ||
      new Set(slides.map(src)).size !== slides.length
    )
      continue
    const twins = groups.get(src(slides[0]))!
    const main = twins.find((s) => writers.has(s))
    if (
      twins.length !== 2 ||
      !main ||
      main.frame!.parent?.parent !== stack.parent ||
      !plain(main) ||
      !slides.every(plain)
    )
      continue
    const mobile = css(stack),
      desktop = css(main.frame!.parent!),
      root = css(stack.parent)
    const bp = mobile?.breakpoint
    if (
      !bp ||
      !bounded(stack) ||
      mobile?.wide.display !== 'none' ||
      desktop?.small.display !== 'none' ||
      desktop.small.width ||
      desktop.wide.width ||
      desktop.wide.display !== 'flex' ||
      desktop.breakpoint !== bp ||
      root?.wide.display !== 'flex' ||
      root.breakpoint !== bp
    )
      continue
    const layout = sharedLayout('carousel', bp, '100vw')
    for (const s of slides) result.set(s, { layout })
    result.set(main, { layout, urls: slides.map(src) })
  }
  return result
}
