import type { Site, Frame, Cell, Attr } from './sources.js'
import { methods, type Ignore, type Method } from './config.js'
import { fingerprint } from './analysis-cache.js'
import type { Styles } from './layout.js'
import { viteShell } from './shell.js'
import type { DefaultTreeAdapterMap } from 'parse5'

import { createRequire } from 'node:module'
import type valueParser from 'postcss-value-parser'
import { backgroundRule } from './backgrounds.js'
const load = createRequire(import.meta.url)

export const marker = /^no-assetta(?:ll|ii)y$/

export function planKey(src: Attr, shift = 0) {
  return src.start - shift + '#' + (src.data?.key ?? '')
}

export function readMarker(attrs: Attr[], warn: (msg: string) => void): Ignore | undefined {
  if (!attrs.length) return
  if (attrs.some((a) => a.dynamic))
    throw new Error('no-assettally must be static. Use a literal method list or a path rule.')
  const list = attrs[0].value?.trim() ?? ''
  if (attrs.length === 1) {
    if (!list || list === 'all') return true
    const tokens = [...new Set(list.split(/\s+/))] as Method[]
    if (tokens.every((m) => methods.includes(m))) return tokens
  }
  warn('Invalid or repeated no-assettally. Skipping this image. Use compress, webp, responsive or all.')
  return true
}

export function htmlSites(code: string, interactions?: import('./interactions.js').Interactions) {
  const sites: Site[] = []
  const preloads: string[] = []
  const fontPreloads: string[] = []
  const blocks = new Set<string>()
  const heroes = new Set<string>()
  const mounts = new Map<string, Cell>()
  const unique = new Map<string, number>()
  const sheets: string[] = []
  const criticalRequests: { at: number; image: boolean; secondary: boolean }[] = []
  const styleLinks: { href: string; start: number; end: number }[] = []
  const styles: string[] = []
  const canvasScripts: string[] = []
  const scripts: string[] = []
  const inlineScripts: string[] = []
  let prerendered = false
  const icons: string[] = []
  const viewports: number[] = []
  let customBase = false
  let headAt: number | undefined
  let headEnd: number | undefined
  const modules: { start: number; src: string; managed: boolean }[] = []
  let fontManaged = false
  const textRuns: import('./fonts.js').TextRun[] = []
  function visit(node: DefaultTreeAdapterMap['node'], picture: boolean, parent?: Frame, loader?: string) {
    let frame = parent
    if ('tagName' in node) {
      if (node.tagName === 'head') {
        headAt = node.sourceCodeLocation?.startTag?.endOffset
        headEnd = node.sourceCodeLocation?.endTag?.startOffset
      }
      if (node.tagName === 'meta' && parent?.item.tag === 'head' && headAt !== undefined)
        headAt = node.sourceCodeLocation?.endOffset ?? headAt
      const attrs = node.attrs.flatMap((a) => {
        const pos = node.sourceCodeLocation?.attrs?.[a.name]
        return pos ? [{ name: a.name, value: a.value, start: pos.startOffset, end: pos.endOffset }] : []
      })
      const get = (key: string) => attrs.find((a) => a.name === key)?.value
      for (const a of attrs)
        if (
          /^on/i.test(a.name) &&
          /querySelector|getElementById|getElementsBy|document\.images|propertyName|getComputedStyle/.test(
            a.value,
          )
        )
          inlineScripts.push('function ' + a.name.replace(/[^a-z]/gi, '') + '(event){' + a.value + '}')
      if (
        !picture &&
        (node.tagName === 'astro-island' ||
          attrs.some((a) => ['data-island', 'data-server-rendered', 'data-reactroot'].includes(a.name)))
      )
        prerendered = true
      if (
        !picture &&
        node.tagName === 'script' &&
        /^(?:module|(?:text|application)\/javascript)?$/i.test(get('type') ?? '')
      ) {
        const src = get('src')
        if (src) scripts.push(src)
        else for (const child of node.childNodes) if ('value' in child) inlineScripts.push(child.value)
      }
      if (
        node.tagName === 'meta' &&
        parent?.item.tag === 'head' &&
        get('name')?.toLowerCase() === 'viewport' &&
        node.sourceCodeLocation?.endOffset
      )
        viewports.push(node.sourceCodeLocation.endOffset)
      if (
        node.sourceCodeLocation?.startTag &&
        ((node.tagName === 'link' &&
          (/(?:^|\s)modulepreload(?:\s|$)/i.test(get('rel') ?? '') ||
            (/(?:^|\s)preload(?:\s|$)/i.test(get('rel') ?? '') &&
              /^(?:font|image|script|style|fetch)$/i.test(get('as') ?? '')))) ||
          (node.tagName === 'img' &&
            (get('fetchpriority')?.toLowerCase() === 'high' ||
              (get('loading')?.toLowerCase() === 'eager' &&
                get('fetchpriority')?.toLowerCase() !== 'low' &&
                (get('src') || get('srcset'))))) ||
          (node.tagName === 'script' &&
            get('src') &&
            (parent?.item.tag === 'head' ||
              get('fetchpriority')?.toLowerCase() === 'high' ||
              attrs.some((a) => a.name === 'defer'))))
      )
        criticalRequests.push({
          at: node.sourceCodeLocation.startTag.startOffset,
          image: node.tagName === 'img',
          secondary:
            get('fetchpriority')?.toLowerCase() !== 'high' &&
            (node.tagName === 'img' || (node.tagName === 'script' && parent?.item.tag !== 'head')),
        })
      if (
        node.tagName === 'link' &&
        parent?.item.tag === 'head' &&
        get('rel') === 'icon' &&
        !attrs.some((a) => /^(media|crossorigin|referrerpolicy|no-assetta)/.test(a.name))
      )
        icons.push(get('href') ?? '')
      const names = [
        ...(get('class')
          ?.split(/\s+/)
          .filter(Boolean)
          .map((x) => '.' + x) ?? []),
        ...(get('id') ? ['#' + get('id')] : []),
      ]
      if (interactions) {
        for (const a of attrs)
          if (
            /^data-(?:image|slide|index)$/.test(a.name) &&
            /^\d{1,4}$/.test(a.value) &&
            interactions.slideIds.size < 16
          )
            interactions.slideIds.add(a.value)
        if (loader) interactions.descendant(loader, [node.tagName, ...names], get('style'))
        loader =
          names.find(
            (name) => name.startsWith('.') && /(?:^|[.-])(?:loader|preloader|splash)(?:$|-)/i.test(name),
          ) ?? loader
      }
      for (const token of names)
        for (const key of [token, node.tagName + token]) unique.set(key, (unique.get(key) ?? 0) + 1)
      if (
        parent?.item.tag === 'body' &&
        /^(?:header|main|section|div)$/.test(node.tagName) &&
        !attrs.some((a) => /^(?:hidden|style|aria-hidden)$/.test(a.name)) &&
        !/(?:^|\s)(?:hidden|invisible|sr-only|opacity-0)(?:\s|$)/.test(get('class') ?? '')
      ) {
        for (const token of names)
          for (const key of [token, node.tagName + token]) {
            blocks.add(key)
            if (!parent.children.some((x) => !['nav', 'h1', 'hgroup'].includes(x.tag))) heroes.add(key)
          }
      }
      if (
        node.tagName === 'script' &&
        get('type')?.toLowerCase() === 'module' &&
        node.sourceCodeLocation?.startTag
      ) {
        const tag = node.sourceCodeLocation.startTag
        modules.push({
          start: tag.startOffset,
          src: get('src') ?? '',
          managed: !get('src') || attrs.some((a) => ['async', 'fetchpriority', 'nomodule'].includes(a.name)),
        })
      }
      if (
        node.tagName === 'script' &&
        !get('src') &&
        ['', 'module', 'text/javascript', 'application/javascript'].includes(get('type') ?? '') &&
        !picture
      )
        for (const child of node.childNodes)
          if ('value' in child && child.value.includes('innerWidth') && child.value.includes('innerHeight'))
            canvasScripts.push(child.value)
      if (
        node.tagName === 'link' &&
        parent?.item.tag === 'head' &&
        get('rel') === 'stylesheet' &&
        node.sourceCodeLocation?.startTag
      ) {
        const tag = node.sourceCodeLocation.startTag
        styleLinks.push({ href: get('href') ?? '', start: tag.startOffset, end: tag.endOffset })
      }
      if (node.tagName === 'base' && get('href')) customBase = true
      if (!get('media') && !attrs.some((a) => a.name === 'disabled')) {
        if (node.tagName === 'link' && get('rel')?.toLowerCase() === 'stylesheet' && get('href'))
          sheets.push(get('href')!)
        if (node.tagName === 'style')
          for (const child of node.childNodes) if ('value' in child) styles.push(child.value)
      }
      if (
        node.tagName === 'link' &&
        get('rel')?.toLowerCase() === 'preload' &&
        get('as')?.toLowerCase() === 'image'
      )
        preloads.push(get('imagesrcset') ? '*' : (get('href') ?? '*'))
      if (
        node.tagName === 'link' &&
        get('rel')?.toLowerCase() === 'preload' &&
        get('as')?.toLowerCase() === 'font' &&
        get('href')
      ) {
        fontManaged = true
        const href = get('href')!
        if (!/^(?:[a-z]+:|\/\/)/i.test(href)) fontPreloads.push(href)
      }
      const item: Cell = { tag: node.tagName, attrs }
      if (parent?.item.tag === 'body' && get('id') && /^(?:div|main)$/.test(item.tag))
        mounts.set(get('id')!, item)
      if (!['link', 'script', 'style', 'meta'].includes(item.tag)) {
        parent?.children.push(item)
        frame = {
          item,
          parent,
          children: [],
          variable: node.childNodes.some((c) => c.nodeName === '#text' && 'value' in c && !!c.value.trim()),
        }
      }
      if (
        !picture &&
        frame &&
        textRuns.length < 12 &&
        /^(?:h1|p|h2|span|a|button|div|body)$/.test(node.tagName) &&
        node.childNodes.some((n) => n.nodeName === '#text' && 'value' in n && /[\p{L}\p{N}]/u.test(n.value))
      ) {
        const chain: Cell[] = []
        for (let f: Frame | undefined = frame; f; f = f.parent) chain.push(f.item)
        if (!chain.some((x) => /^(?:footer|aside|details|dialog|noscript|template)$/.test(x.tag)))
          textRuns.push(chain)
      }
      if (node.tagName === 'img') sites.push({ syntax: 'html', frame, attrs, protected: picture })
      const style = attrs.find((a) => a.name === 'style')
      if (style && /background(?:-image)?\s*:/i.test(style.value) && /url\(/i.test(style.value)) {
        // parse5 decodes entities and normalizes line endings. Only rewrite
        // when the original, quoted source maps exactly to the parsed value.
        const raw = code.slice(style.start, style.end)
        const quoted = /^style\s*=\s*(["'])([\s\S]*)\1$/i.exec(raw)
        if (quoted && quoted[2] === style.value && !/[{}]/.test(style.value)) {
          const shift = style.end - 1 - style.value.length - 2
          try {
            for (const site of cssSites('x{' + style.value + '}')) {
              const src = site.attrs[0]
              src.start += shift
              src.end += shift
              sites.push({
                syntax: 'css',
                inlineStyle: true,
                protected: picture,
                attrs: [src, ...attrs.filter((a) => marker.test(a.name))],
              })
            }
          } catch {
            // Leave malformed style attributes for Vite and the browser.
          }
        }
      }
      picture ||= node.tagName === 'picture'
    }
    if ('childNodes' in node) for (const c of node.childNodes) visit(c, picture, frame, loader)
    if ('content' in node) visit(node.content, true)
  }
  const shell = viteShell(code)
  if (shell) {
    headAt = shell.headAt
    headEnd = shell.headEnd
    modules.push(shell.entry)
    scripts.push(shell.entry.src)
    if (shell.inline) inlineScripts.push(shell.inline)
    if (shell.built) criticalRequests.push({ at: shell.entry.start, image: false, secondary: false })
    for (const at of shell.modulePreloads) criticalRequests.push({ at, image: false, secondary: false })
    icons.push(...shell.icons)
    viewports.push(...shell.viewports)
    styleLinks.push(...shell.styleLinks)
    for (const link of styleLinks) sheets.push(link.href)
    mounts.set(shell.id, { tag: 'div', attrs: [shell.attr] })
    for (const key of ['#' + shell.id, 'div#' + shell.id]) {
      blocks.add(key)
      heroes.add(key)
    }
  } else {
    const { parse } = load('parse5') as typeof import('parse5')
    visit(parse(code, { sourceCodeLocationInfo: true }), false)
  }
  for (const [key, count] of unique)
    if (count > 1) {
      if (key.startsWith('#')) mounts.delete(key.slice(1))
      blocks.delete(key)
      heroes.delete(key)
    }
  return {
    sites,
    mounts,
    preloads,
    customBase,
    fontPreloads,
    sheets,
    styleLinks,
    criticalRequests,
    styles,
    canvasScripts,
    scripts,
    inlineScripts,
    prerendered,
    icons,
    viewports,
    blocks,
    heroes,
    headAt,
    headEnd,
    modules,
    textRuns,
    fontManaged,
  }
}

// Retain the other image layers verbatim for the media override. Copy
// gradients only, never a second request, variable, image-set or paint().
function imageLayers(value: string, parseValue: typeof valueParser) {
  const nodes = parseValue(value).nodes
  const layers: string[] = []
  let index = -1,
    tail = ''
  let url: valueParser.FunctionNode | undefined
  let start = 0
  for (let i = 0; i <= nodes.length; i++) {
    const n = nodes[i]
    if (n && (n.type !== 'div' || n.value !== ',')) continue
    const layer = nodes.slice(start, i).filter((x) => x.type !== 'space')
    start = i + 1
    const image = layer.find((x) => x.type === 'function' && x.value === 'url')
    if (image?.type === 'function') {
      if (url || image.unclosed || image.nodes.length !== 1) return
      const other = layer.filter((x) => x !== image)
      if (
        other.some(
          (x) =>
            !(x.type === 'word' && /^(?:center|no-repeat|cover|contain|100%|auto)$/i.test(x.value)) &&
            !(x.type === 'div' && x.value === '/'),
        )
      )
        return
      tail = other.map((x) => x.value).join(' ')
      index = layers.length
      layers.push('')
      url = image
    } else {
      const g = layer[0]
      if (
        layer.length !== 1 ||
        g?.type !== 'function' ||
        g.unclosed ||
        !/^(?:repeating-)?(?:linear|radial|conic)-gradient$/i.test(g.value)
      )
        return
      const gradient = parseValue.stringify(g)
      if (/(?:url|var|env|attr|image-set)\s*\(|[\\{};]/i.test(gradient)) return
      layers.push(gradient)
    }
  }
  if (!url) return
  const before = index ? layers.slice(0, index).join(',') + ',' : ''
  const after = index < layers.length - 1 ? ',' + layers.slice(index + 1).join(',') : ''
  return { url, tail, layers: before || after ? { before, after } : undefined }
}

// The index only stores positions. Re-read URL tokens and re-parse any
// rule contributing responsive CSS from the exact current transform input.
// The full-sheet pass may have disallowed a height due to a later override.
type Position = [number, number] | [number, number, number, number, boolean]
function replayCss(code: string, blocks: Set<string> | undefined, positions: Position[]) {
  if (!Array.isArray(positions) || positions.length > 128) return
  const sites: Site[] = []
  const parse = load('postcss-value-parser') as typeof valueParser
  let cursor = 0,
    scanned = 0
  for (const pos of positions) {
    if (!Array.isArray(pos) || (pos.length !== 2 && pos.length !== 5)) return
    const [start, end] = pos
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < cursor ||
      end <= start ||
      end > code.length
    )
      return
    cursor = end
    if (pos.length === 5) {
      const [, , from, to, hasHeight] = pos
      if (
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from < 0 ||
        from >= start ||
        to < end ||
        to > code.length ||
        typeof hasHeight !== 'boolean'
      )
        return
      scanned += to - from + 1
      if (scanned > 32768) return
      const local = cssSites(code.slice(from, code[to - 1] === '}' ? to : to + 1), blocks).find(
        (s) => s.attrs[0].start === start - from && s.attrs[0].end === end - from,
      )
      if (!local?.background || local.background.end !== to - from) return
      local.background.end = to
      if (!hasHeight && local.background.height !== undefined) local.background.height = undefined
      local.attrs[0].start = start
      local.attrs[0].end = end
      sites.push(local)
    } else {
      const raw = code.slice(start, end)
      const token = imageLayers(raw, parse)?.url
      if (!token || token.sourceIndex !== 0 || parse.stringify(token) !== raw) return
      const src = token.nodes[0]
      if (!src || !['string', 'word'].includes(src.type) || src.value.includes('\\')) return
      sites.push({ syntax: 'css', protected: false, attrs: [{ name: 'src', start, end, value: src.value }] })
    }
  }
  return sites
}

export async function stylesheetSites(styles: Styles, id: string, code: string, blocks?: Set<string>) {
  const prior = styles.parsedCss?.get(id)
  if (prior) styles.parsedCss?.delete(id)
  const root = prior?.text === code ? prior.root : undefined
  const cache = styles.analysis
  if (
    !cache ||
    code.length < 32768 ||
    code.length > 1024 * 1024 ||
    !code.includes('url(') ||
    !/background(?:-image)?\s*:/i.test(code)
  )
    return cssSites(code, blocks, root)
  const key = fingerprint(JSON.stringify(['css-positions-v1', id]))
  let digest: string
  try {
    const env = [
      load('postcss/package.json').version,
      load('postcss-value-parser/package.json').version,
      blocks ? [...blocks] : null,
    ]
    digest = fingerprint(JSON.stringify(env) + '\0' + code)
  } catch {
    return cssSites(code, blocks, root)
  }
  const prev = await cache.get<{ digest: string; positions: Position[] }>(key)
  if (prev?.digest === digest) {
    try {
      const sites = replayCss(code, blocks, prev.positions)
      if (sites) {
        styles.backgroundHits = (styles.backgroundHits ?? 0) + 1
        return sites
      }
    } catch {
      /* invalid index or a rule that requires its surrounding context */
    }
  }
  const positions: Position[] = []
  const sites = cssSites(code, blocks, root, positions)
  if (positions.length <= 128) cache.put(key, { digest, positions })
  return sites
}

export function cssSites(
  code: string,
  blocks?: Set<string>,
  parsed?: import('postcss').Root,
  positions?: Position[],
) {
  const sites: Site[] = []
  if (!/background(?:-image)?\s*:/i.test(code) || !code.includes('url(')) return sites
  const postcss = load('postcss') as typeof import('postcss')
  const parseValue = load('postcss-value-parser') as typeof valueParser
  const root = parsed ?? postcss.parse(code)
  const conflicts = new Map<string, number>()
  const owners = new Map<string, unknown>()
  const imageConflicts = new Map<string, number>()
  // A later size or position change for the same selector invalidates the
  // mobile bound, even if it does not repeat the image declaration.
  root.walkDecls(
    /^(?:background(?:-.+)?|width|height|min-width|min-height|max-height|padding(?:-.+)?|box-sizing|inline-size|block-size|all)$/i,
    (d) => {
      if (d.parent?.type !== 'rule') return
      for (const s of d.parent.selectors) {
        if (owners.has(s) && owners.get(s) !== d.parent) conflicts.set(s, 2)
        owners.set(s, d.parent)
        if (/^(?:background(?:-image)?|all)$/i.test(d.prop)) {
          conflicts.set(s, (conflicts.get(s) ?? 0) + 1)
          imageConflicts.set(s, (imageConflicts.get(s) ?? 0) + 1)
        }
      }
    },
  )
  root.walkDecls(/^background(-image)?$/i, (d) => {
    const start = d.source?.start?.offset
    if (start == null || d.raws.value || d.raws.before?.includes('/*')) return
    if (
      d.parent?.nodes?.some(
        (n) =>
          n.type === 'decl' &&
          /^background-position/i.test(n.prop) &&
          !/^(?:center|top|bottom|left|right)(?:\s+(?:center|top|bottom|left|right))?$/i.test(n.value.trim()),
      )
    )
      return
    const value = d.value
    const at = start + d.prop.length + (d.raws.between ?? '').length
    if (code.slice(at, at + value.length) !== value) return
    if (!value.includes('url(')) return
    const parsed = imageLayers(value, parseValue)
    if (!parsed) return
    const { url, tail, layers } = parsed
    const begin = at + url.sourceIndex
    const end = begin + parseValue.stringify(url).length
    let background = backgroundRule(d, conflicts, blocks, tail)
    if (!background && d.parent?.type === 'rule' && blocks?.has(d.parent.selector)) {
      // Desktop padding or height overrides disallow resizing, but a
      // single cover image remains a valid HTML preload candidate.
      const hero = backgroundRule(d, imageConflicts, blocks, tail)
      if (hero?.fit === 'cover') background = { ...hero, height: undefined }
    }
    // A conflicting layout still permits a same-dimension substitution.
    if (
      tail &&
      (d.prop !== 'background' ||
        !/^(?:no-repeat\s+)?center(?:\s+center)?(?:\s*\/\s*(?:cover|contain|100% auto))?(?:\s+no-repeat)?$/i.test(
          tail,
        ))
    )
      return
    if (background && layers) background.layers = layers
    const src = url.nodes[0]
    if (!['word', 'string'].includes(src.type) || src.value.includes('\\')) return
    positions?.push(
      background
        ? [begin, end, d.parent?.source?.start?.offset ?? -1, background.end, background.height !== undefined]
        : [begin, end],
    )
    sites.push({
      syntax: 'css',
      protected: false,
      background,
      attrs: [{ name: 'src', start: begin, end, value: src.value }],
    })
  })
  return sites
}
