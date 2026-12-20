import { open } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Cell, Site, Frame } from './sources.js'
import type { Sheet } from './layout.js'

const hero = /(?:^|[-_\s])(?:hero|masthead|banner)(?:$|[-_\s])/i
const late = /(?:^|[-_\s])(?:team|portfolio|projects|gallery|highlights|pricing|about)(?:$|[-_\s])/i
export const unsafe =
  /(?:^|[\s:])(?:fixed|absolute|sticky|hidden|sr-only|invisible|carousel|slider|swiper|order-first|flex-col-reverse|flex-row-reverse)(?:$|[-_\s])/i
function names(item: Cell) {
  return item.attrs
    .filter((a) => /^(?:class|className|id)$/.test(a.name))
    .map((a) => a.value ?? '')
    .join(' ')
}
export function blocked(item: Cell) {
  return (
    item.unsafe ||
    unsafe.test(names(item)) ||
    item.attrs.some(
      (a) =>
        /^(?:hidden|aria-hidden|inert|ref|on.*)$/i.test(a.name) ||
        (/^(style|class|className|id)$/.test(a.name) && a.dynamic) ||
        (a.name === 'style' &&
          /(?:display|visibility|position|order|flex|grid|opacity|transform|content-visibility)\s*:/i.test(
            a.value ?? '',
          )),
    )
  )
}

export const deferred = /^(?:Highlights|Pricing|Team|Gallery|Projects|Portfolio)(?:Section|Widget)?$/

function reordered(cell: Cell, sheets: Sheet[]) {
  const tokens = names(cell).split(/\s+/)
  if (
    tokens.some((x) =>
      /(?:^|:)(?:grid|inline-grid|order-.+|flex-row(?:-reverse)?|flex-col-reverse|hidden|absolute|fixed)$/.test(
        x,
      ),
    )
  )
    return true
  return sheets.some((s) =>
    s.geometry?.some(({ selector, props: p }) => {
      if (
        !p.order &&
        !p['grid-area'] &&
        !p['grid-row'] &&
        !/reverse/.test(p['flex-direction'] ?? '') &&
        !/absolute|fixed|sticky/.test(p.position ?? '') &&
        !/none|grid/.test(p.display ?? '')
      )
        return false
      const tail = selector.split(/[\s>~+]/).at(-1) ?? ''
      return (
        tail === cell.tag ||
        selector.trim() === '*' ||
        [...tail.matchAll(/[.#]([\w-]+)/g)].some((x) => tokens.includes(x[1]))
      )
    }),
  )
}

export function section(site: Site, lateComponent: boolean, id: string, duplicate: boolean, sheets: Sheet[]) {
  if (
    site.protected ||
    site.conditional ||
    site.forward ||
    site.managedLoading ||
    !site.frame ||
    site.attrs.some(
      (a) =>
        !/^(?:src|width|height|class|className|alt|title)$/.test(a.name) || a.data || a.runtime || a.dynamic,
    )
  )
    return
  let root: Frame = site.frame
  for (let f: Frame | undefined = site.frame; f; f = f.parent) {
    root = f
    if (f.item.tag === 'html' || f.item.tag === 'body') break
    if (/^(?:template|picture|noscript|details|nav|aside|dialog|footer|button|form)$/i.test(f.item.tag))
      return
    if (
      duplicate &&
      site.syntax === 'html' &&
      f.item.tag === 'div' &&
      f.parent?.item.tag === 'body' &&
      f.item.attrs.some((a) => a.name === 'role' && a.value === 'dialog') &&
      f.item.attrs.some((a) => a.name === 'aria-hidden' && a.value === 'true') &&
      /(?:^|\s)modal(?:\s|$)/.test(names(f.item))
    )
      return 'dialog'
    if (blocked(f.item)) return
    if (f.item.tag === 'section' || f.item.tag === 'header' || f.item.tag === 'div') {
      const role = names(f.item)
      if (!late.test(role) || !f.parent) continue
      if (!/^(?:main|div|body)$/.test(f.parent.item.tag) || blocked(f.parent.item) || f.parent.variable)
        continue
      if (reordered(f.item, sheets) || reordered(f.parent.item, sheets)) return
      const before = f.parent.children.slice(0, f.parent.children.indexOf(f.item))
      const first = before.findIndex(
        (x) => /^(section|header|div)$/.test(x.tag) && hero.test(names(x)) && !blocked(x),
      )
      if (first >= 0 && before.slice(first + 1).some((x) => x.tag === 'section' && !blocked(x))) return 'late'
    }
  }
  if (
    lateComponent &&
    !reordered(root.item, sheets) &&
    late.test(names(root.item)) &&
    deferred.test(basename(id).split('.')[0])
  )
    return 'late'
}

export function fixedBox(site: Site, sheets: Sheet[]) {
  const parent = site.frame?.parent
  if (!parent) return false
  const selectors = parent.item.attrs
    .find((a) => a.name === 'class' || a.name === 'className')
    ?.value?.split(/\s+/)
    .map((x) => '.' + x + ' img')
  if (!selectors?.length) return false
  const size = /^(?:[1-9]\d*(?:\.\d+)?)(?:px|rem)$/
  return sheets.some((s) =>
    s.rules.some(
      (r) =>
        selectors.includes(r.selector) &&
        !r.condition &&
        !r.box.unsafe &&
        size.test(r.box.height ?? '') &&
        size.test(r.box.width ?? ''),
    ),
  )
}

export function fluid(site: Site, sheets: Sheet[]) {
  const tokens = names(site.frame!.item).split(/\s+/)
  return sheets.some(
    (s) =>
      (s.preflight && tokens.some((t) => /^w-(?:full|\d+\/\d+)$/.test(t))) ||
      (tokens.includes('img-fluid') &&
        s.rules.some(
          (r) => r.selector === '.img-fluid' && !r.condition && r.box.height === 'auto' && !r.box.unsafe,
        )),
  )
}

export async function svgSize(path: string) {
  // Only read the root tag. Never parse SVG content, expand entities or
  // touch linked resources. Require fixed dimensions and a matching viewBox.
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    if (size < 65536) return
    const buf = Buffer.alloc(2048)
    const { bytesRead } = await file.read(buf, 0, buf.length, 0)
    const tag = /^\s*<svg\s+([^<>]+)>/.exec(buf.toString('utf8', 0, bytesRead))?.[1]
    if (!tag || /(?:^|\s)(?:style|class|preserveAspectRatio)\s*=/.test(tag)) return
    const dims = new Map<string, string>()
    for (const m of tag.matchAll(/(?:^|\s)([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) {
      if (dims.has(m[1])) return
      dims.set(m[1], m[3])
    }
    const width = Number(dims.get('width')),
      height = Number(dims.get('height'))
    if (
      ![width, height].every((n) => Number.isInteger(n) && n >= 128 && n <= 8192) ||
      dims.get('viewBox')?.trim().replace(/\s+/g, ' ') !== '0 0 ' + width + ' ' + height
    )
      return
    return { width, height, bytes: size }
  } finally {
    await file.close()
  }
}
