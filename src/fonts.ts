import { posix, join } from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import type { ResolvedConfig } from 'vite'
import type { File } from '@babel/types'
import type { TemplateChildNode } from '@vue/compiler-dom'
import postcss from 'postcss'
import valueParser from 'postcss-value-parser'
import type { Rollup } from 'vite'
import type { Cell, Frame, htmlSites } from './sources.js'
import type { Resolver } from './transform.js'

export type TextRun = Cell[]
export type FontHint = { href: string; family: string; weight: number; bytes: number }
// A CORS preload and WebKit's same-origin CSS font fetch can
// populate different cache entries. Do not change the host's CORS policy.
export async function variesByOrigin(config: ResolvedConfig, bundle: Rollup.OutputBundle) {
  const varies = (value: string) => value.split(',').some((v) => /^(?:origin|\*)$/i.test(v.trim()))
  if (
    Object.entries(config.preview.headers ?? {}).some(
      ([k, v]) => k.toLowerCase() === 'vary' && varies(String(v)),
    )
  )
    return true
  // Hosts have different wildcard/path matching rules. Treat a declaration
  // anywhere in a deployed _headers file as a conservative site-wide signal.
  const declares = (text: string) =>
    text.split(/\r?\n/).some((line) => {
      const value = /^\s*vary\s*:\s*([^#]*)/i.exec(line)?.[1]
      return !!value && varies(value)
    })
  const output = bundle._headers
  if (output?.type === 'asset' && declares(Buffer.from(output.source).toString())) return true
  if (!config.publicDir || !config.build.copyPublicDir) return false
  const file = join(config.publicDir, '_headers')
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > 262144) return true
    return declares(await readFile(file, 'utf8'))
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

const letters = /[\p{L}\p{N}]/u

// Keep selector evidence, never the site's text. Only direct literal text
// in a statically reachable subtree counts as evidence for a first paint.
export async function collect(code: string, id: string, root: string, resolver: Resolver, file?: File) {
  const runs: TextRun[] = []
  const body = { tag: 'body', attrs: [] }
  const html = { tag: 'html', attrs: [] }
  if (file) {
    const { traverseFast } = await import('./visitors.js')
    const { jsxFrames } = await import('./sources.js')
    const { defaultRoot, resolveClasses } = await import('./columns.js')
    const frames = jsxFrames(file)
    let start = defaultRoot(file)
    if (start == null) {
      // A small React entry can render JSX directly without a default export.
      const roots: number[] = []
      traverseFast(file, (n) => {
        if (
          n.type !== 'CallExpression' ||
          n.callee.type !== 'MemberExpression' ||
          n.callee.property.type !== 'Identifier' ||
          n.callee.property.name !== 'render'
        )
          return
        const element = n.arguments[0]
        if (element?.type === 'JSXElement' && element.start != null) roots.push(element.start)
      })
      if (roots.length === 1) start = roots[0]
    }
    const top = frames.get(start ?? -1)
    if (!top) return runs
    await resolveClasses(file, root, id, resolver, frames)
    traverseFast(file, (n) => {
      if (
        n.type !== 'JSXElement' ||
        runs.length >= 12 ||
        !n.children.some((x) => x.type === 'JSXText' && letters.test(x.value))
      )
        return
      const leaf = frames.get(n.start!)
      if (!leaf || !/^(?:h1|p)$/.test(leaf.item.tag)) return
      const chain: TextRun = []
      for (let f: Frame | undefined = leaf; f; f = f.parent) {
        if (!/^[a-z]/.test(f.item.tag)) return
        chain.push(f.item)
        if (f === top) {
          runs.push([...chain, body, html])
          break
        }
      }
    })
  } else {
    const { parse: parseSfc } = await import('@vue/compiler-sfc')
    const { parse: template, NodeTypes } = await import('@vue/compiler-dom')
    const src = parseSfc(code, { filename: id }).descriptor.template?.content
    if (!src) return runs
    function visit(n: TemplateChildNode, parents: TextRun) {
      if (n.type !== NodeTypes.ELEMENT || runs.length >= 12 || !/^[a-z]/.test(n.tag)) return
      if (n.props.some((p) => p.type === NodeTypes.DIRECTIVE && !['on', 'once'].includes(p.name))) return
      const attrs = n.props.flatMap((p) =>
        p.type === NodeTypes.ATTRIBUTE ? [{ name: p.name, value: p.value?.content, start: 0, end: 0 }] : [],
      )
      const chain = [{ tag: n.tag, attrs }, ...parents]
      if (
        /^(?:h1|p)$/.test(n.tag) &&
        n.children.some((x) => x.type === NodeTypes.TEXT && letters.test(x.content))
      )
        runs.push(chain)
      for (const child of n.children) visit(child, chain)
    }
    for (const child of template(src).children) visit(child, [body, html])
  }
  return runs
}

function visible(chain: TextRun) {
  return !chain.some(
    (c) =>
      c.unsafe ||
      /^(?:dialog|template|aside|footer|details|noscript|svg)$/.test(c.tag) ||
      c.attrs.some(
        (a) =>
          /^(?:hidden|aria-hidden|style)$/i.test(a.name) ||
          (/^(?:class|className|id)$/.test(a.name) &&
            (a.dynamic || /(?:^|\s)(?:hidden|invisible|sr-only|opacity-0)(?:\s|$)/.test(a.value ?? ''))),
      ),
  )
}

type Styles = Map<string, Map<string, string>>
const family = (value: string) =>
  value
    .split(',')[0]
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
const weight = (value = 'normal') => (value === 'normal' ? 400 : value === 'bold' ? 700 : Number(value))
function typography(chain: TextRun, styles: Styles) {
  let name: string | undefined
  let bold: number | undefined
  let style: string | undefined
  for (const cell of chain) {
    const classes =
      cell.attrs
        .find((a) => /^class(?:Name)?$/.test(a.name))
        ?.value?.split(/\s+/)
        .filter(Boolean) ?? []
    const id = cell.attrs.find((a) => a.name === 'id')?.value
    const selectors = [
      cell.tag,
      ...classes.map((x) => '.' + x),
      ...classes.map((x) => cell.tag + '.' + x),
      ...(id ? ['#' + id, cell.tag + '#' + id] : []),
    ]
    const props = new Map<string, string>()
    for (const sel of selectors)
      for (const [key, value] of styles.get(sel) ?? []) {
        if (
          key === 'font' ||
          (key === 'display' && value === 'none') ||
          (key === 'visibility' && value === 'hidden')
        )
          return
        if (value !== 'inherit') props.set(key, value)
      }
    name ??= props.get('font-family')
    style ??= props.get('font-style')
    if (bold === undefined && props.has('font-weight')) bold = weight(props.get('font-weight'))
    if (bold === undefined && /^h[1-6]$/.test(cell.tag) && !styles.get(cell.tag)?.has('font-weight'))
      bold = 700
  }
  if (!name || (style && style !== 'normal')) return
  return { name: family(name).toLowerCase(), weight: bold ?? 400 }
}

// Only read CSS linked by this page. Both the CSS URL and the first source
// of the face must resolve to real output assets, including relative bases.
export function chooseFont(
  bundle: Rollup.OutputBundle,
  doc: ReturnType<typeof htmlSites>,
  page: string,
  base: string,
  runs: TextRun[],
  budget: number,
): FontHint | undefined {
  const texts = runs.filter(visible).slice(0, 24)
  if (!texts.length) return
  const prefix = base === './' || !base ? '/' : base
  const asset = (url: string, from: string) => {
    if (!url || /[\s"'<>?#%&\\:]|^\/\//.test(url)) return
    const path = posix.normalize(url.startsWith('/') ? url : posix.join(prefix, posix.dirname(from), url))
    if (!path.startsWith(prefix)) return
    const item = bundle[path.slice(prefix.length)]
    if (item?.type === 'asset') return item
  }
  const styles: Styles = new Map()
  const faces: { name: string; min: number; max: number; hint?: FontHint }[] = []
  const sheets = doc.styles.map((css) => ({ file: page, css }))
  for (const href of doc.sheets) {
    const sheet = asset(href, page)
    if (sheet && sheet.fileName.endsWith('.css'))
      sheets.push({ file: sheet.fileName, css: Buffer.from(sheet.source).toString() })
  }
  if (
    sheets.reduce((sum, s) => sum + s.css.length, 0) > 2_000_000 ||
    !sheets.some((s) => /@font-face/i.test(s.css))
  )
    return
  for (const { file, css } of sheets) {
    let root
    try {
      root = postcss.parse(css)
    } catch {
      return
    }
    for (const rule of root.nodes) {
      if (rule.type === 'atrule' && rule.name.toLowerCase() === 'font-face' && rule.nodes) {
        const props = new Map(
          rule.nodes.flatMap((d) => (d.type === 'decl' ? [[d.prop, d.value] as const] : [])),
        )
        const name = family(props.get('font-family') ?? '')
        if (
          !name ||
          /icon|awesome|material symbols|glyph|dingbat/i.test(name) ||
          !['normal', undefined].includes(props.get('font-style'))
        )
          continue
        const [min, max = min] = (props.get('font-weight') ?? 'normal').split(/\s+/).map(weight)
        const face: (typeof faces)[number] = { name: name.toLowerCase(), min, max }
        faces.push(face)
        if (
          props.has('unicode-range') ||
          props.has('font-stretch') ||
          props.get('font-display') === 'optional'
        )
          continue
        const first = valueParser(props.get('src') ?? '').nodes[0]
        if (first?.type !== 'function' || first.value !== 'url' || first.nodes.length !== 1) continue
        const font = asset(first.nodes[0].value, file)
        if (!font?.fileName.endsWith('.woff2')) continue
        const bytes = Buffer.byteLength(font.source)
        if (!bytes || bytes > budget) continue
        const href =
          prefix === base ? base + font.fileName : posix.relative(posix.dirname(page), font.fileName)
        face.hint = { href, family: name, weight: min, bytes }
      } else if (rule.type === 'rule') {
        const props = rule.nodes.filter(
          (d) =>
            d.type === 'decl' &&
            (/^(?:font(?:-family|-weight|-style)?)$/.test(d.prop) ||
              (d.prop === 'display' && d.value === 'none') ||
              (d.prop === 'visibility' && d.value === 'hidden')),
        )
        if (!props.length) continue
        for (const sel of rule.selectors) {
          if (!/^(?:[a-z][\w-]*)?(?:[.#][\w-]+)?$/.test(sel)) continue
          const map = styles.get(sel) ?? new Map<string, string>()
          for (const d of props) if (d.type === 'decl') map.set(d.prop, d.value)
          styles.set(sel, map)
        }
      }
    }
  }
  // Favor the regular face shared by body copy. Never preload multiple
  // weights or guess between alternative sources for the same weight.
  const choices: FontHint[] = []
  for (const chain of texts) {
    const use = typography(chain, styles)
    if (!use) continue
    const matches = faces.filter((f) => f.name === use.name && f.min <= use.weight && f.max >= use.weight)
    if (matches.length === 1 && matches[0].hint) choices.push({ ...matches[0].hint, weight: use.weight })
  }
  return choices.find((x) => x.weight === 400) ?? choices[0]
}
