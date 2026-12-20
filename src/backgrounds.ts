import type { Declaration } from 'postcss'

// Keep the cascade intact. Insert one adjacent override at the same specificity,
// leaving the original declaration as the fallback for other viewports.
export type Background = {
  selector: string
  end: number
  fit: 'cover' | 'contain' | 'stretch' | 'center'
  width?: number
  height?: number
  layers?: { before: string; after: string }
}
export type MobileBackground = {
  media: string
  width: number
  cropLeft?: number
}

export function backgroundRule(
  d: Declaration,
  conflicts: Map<string, number>,
  blocks: Set<string> | undefined,
  tail: string,
): Background | undefined {
  const rule = d.parent
  if (rule?.type !== 'rule' || rule.parent?.type !== 'root' || d.important) return
  const { selector } = rule
  const end = rule.source?.end?.offset
  if (end == null || !/^(?:[a-z][\w-]*)?[.#][a-zA-Z_][\w-]*$/.test(selector) || conflicts.get(selector) !== 1)
    return
  const props = new Map<string, string>()
  for (const n of rule.nodes) {
    if (n.type === 'comment') continue
    if (n.type !== 'decl') return
    const key = n.prop.toLowerCase()
    if (
      (key === 'display' && n.value === 'none') ||
      (key === 'visibility' && n.value === 'hidden') ||
      (key === 'opacity' && n.value === '0')
    )
      return
    if (
      d.prop === 'background' &&
      key !== 'background-color' &&
      n.source!.start!.offset < d.source!.start!.offset &&
      key.startsWith('background-')
    )
      return
    if (
      !/^(?:background|width|height|padding|box-sizing|min-width|min-height|max-height|inline-size|block-size|all|animation|transform|zoom)/.test(
        key,
      )
    )
      continue
    if (props.has(key) || n.important) return
    props.set(key, n.value.trim().toLowerCase())
  }
  if (
    [...props.keys()].some((k) =>
      /^(?:animation|all|transform|zoom|min-width|inline-size|block-size|background-(?:origin|clip|position-|blend|repeat-))/.test(
        k,
      ),
    )
  )
    return
  if (props.has('background-attachment') && props.get('background-attachment') !== 'scroll') return
  let fit = props.get('background-size') ?? 'auto'
  let position = props.get('background-position') ?? ''
  let repeat = props.get('background-repeat')
  if (tail.trim()) {
    if (d.prop !== 'background') return
    // Only the image layer supplies shorthand geometry. Longhands after
    // the shorthand win, including explicit repeat/position overrides.
    const m =
      /^(?:no-repeat\s+)?(center(?:\s+center)?)(?:\s*\/\s*(cover|contain|100% auto))?(?:\s+no-repeat)?$/.exec(
        tail.trim().toLowerCase(),
      )
    if (!m) return
    position = props.get('background-position') ?? m[1]
    fit = props.get('background-size') ?? m[2] ?? 'auto'
    if (/\bno-repeat\b/i.test(tail)) repeat ??= 'no-repeat'
  }
  if (
    repeat !== 'no-repeat' ||
    (position && !/^(?:center|top|bottom|left|right)(?:\s+(?:center|top|bottom|left|right))?$/.test(position))
  )
    return
  const size = props.get('width')
  const pixels = (x: string | undefined) => (x && /^[1-9]\d*px$/.test(x) ? parseInt(x) : undefined)
  if (size && !/^(?:100%|100vw|[1-9]\d*px)$/.test(size)) return
  const width = pixels(size)
  if (
    (width || size) &&
    props.get('box-sizing') !== 'border-box' &&
    [...props.keys()].some((k) => k.startsWith('padding'))
  )
    return
  const base = { selector, end, width }
  if (fit === 'cover') {
    // A pixel cap bounds even an auto-height box. A minimum alone
    // never bounds the painted area, and overrides max-height in CSS.
    const height = pixels(props.get('height')) ?? pixels(props.get('max-height'))
    if (
      !height ||
      props.has('min-height') ||
      ([...props.keys()].some((k) => k.startsWith('padding')) && props.get('box-sizing') !== 'border-box')
    )
      return { ...base, fit: 'cover' } // Can still be a critical image.
    return { ...base, fit: 'cover', height }
  }
  if (fit === 'contain') return { ...base, fit: 'contain' }
  if (/^100%(?: auto)?$/.test(fit)) return { ...base, fit: 'stretch' }
  // At natural size a centered non-repeating PNG can drop the hidden sides
  // without changing its scale. Require a bounded, normal-flow box.
  if (
    fit === 'auto' &&
    /^center(?: center)?$/.test(position) &&
    (blocks?.has(selector) || size === '100vw' || width) &&
    ![...props.keys()].some((k) => k.startsWith('padding'))
  )
    return { ...base, fit: 'center' }
}

// CSS resolution guards cover fractional DPR without assigning a lower
// density source to high-DPR screens. Never infer a cover height from width.
export function mobileBackground(
  box: Background,
  width: number,
  height: number,
  png: boolean,
): MobileBackground | undefined {
  const media = '(max-width: 480px)'
  const slot = box.width ?? 480
  if (box.fit === 'center') {
    if (!png || slot >= width * 0.8) return
    // Preserve the center on quarter-step DPRs as well. A fractional
    // origin can move WebKit's sampling grid even for a lossless crop.
    const cropLeft = Math.floor((width - slot) / 8) * 4
    if (!cropLeft) return
    return { media, width: width - 2 * cropLeft, cropLeft }
  }
  if (box.fit === 'cover' && !box.height) return
  const bound = box.fit === 'cover' ? Math.max(slot, (box.height! * width) / height) : slot
  const target = Math.ceil((bound * 2) / 16) * 16
  const h = (height * target) / width
  if (target > width * 0.9 || Math.abs(Math.round(h) - h) > h * 0.01) return
  return { media: media + ' and (max-resolution: 2dppx)', width: target }
}
