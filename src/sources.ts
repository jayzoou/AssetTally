import { createRequire } from 'node:module'
const load = createRequire(import.meta.url)
let parser: typeof import('@babel/parser') | undefined
let types: typeof import('./visitors.js') | undefined
const babelTypes = () => (types ??= load('./visitors.js') as typeof import('./visitors.js'))
import type { File, JSXAttribute } from '@babel/types'
import { loadedVue, parseSfc as sfc, templateTree, vueDom } from './vue.js'
import type { TemplateChildNode } from '@vue/compiler-dom'
export { htmlSites, cssSites, readMarker, marker, planKey } from './markup.js'
import type { Ignore } from './config.js'

export interface Attr {
  name: string
  start: number
  end: number
  value?: string
  dynamic?: boolean
  runtime?: {
    start: number
    end: number
    scriptEnd?: number
    dom?: { node: string; start: number; end: number; width?: string }
  }
  imported?: boolean
  binding?: string
  when?: string
  inheritedClass?: boolean
  symbol?: string
  data?: {
    kind: 'object' | 'map' | 'v-for'
    expression: string
    member?: string
    spread?: string
    scriptEnd?: number
    key: string
  }
}
export type Cell = { tag: string; attrs: Attr[]; unsafe?: boolean }
export type Frame = { item: Cell; parent?: Frame; children: Cell[]; variable?: boolean }
export interface Site {
  slot?: boolean
  inlineStyle?: boolean
  background?: import('./backgrounds.js').Background
  conditional?: boolean
  managedLoading?: boolean
  frame?: Frame
  syntax: 'jsx' | 'vue' | 'html' | 'css' | 'dom'
  attrs: Attr[]
  protected: boolean
  elementStart?: number
  columnAt?: number
  coverGutter?: { rem: number; tokens: Set<string> }
  forward?: {
    target?: Attr[]
    preserve?: boolean
    original?: string
    prop: string
    files: string[]
    scriptEnd?: number
    ignore?: Ignore
  }
}
export interface ComponentCall {
  tag: string
  source?: string
  symbol?: string
  attrs: Attr[]
  scriptEnd?: number
  container?: string
}
const imageCandidate = (a: Attr) => a.value && (a.symbol || /\.(png|jpe?g)$/i.test(a.value))
export const pascal = (tag: string) => tag.replace(/(^|-)(\w)/g, (_, prefix, letter) => letter.toUpperCase())

export function program(code: string, ts: boolean, jsx: boolean) {
  parser ??= load('@babel/parser') as typeof import('@babel/parser')
  return parser.parse(code, {
    sourceType: 'module',
    plugins: [
      'decorators-legacy',
      'importAttributes',
      ...(ts ? ['typescript' as const] : []),
      ...(jsx ? ['jsx' as const] : []),
    ],
  })
}

// The prepass and the JSX/layout visitors use the same immutable Babel
// file. A different transform input gets a fresh file and its own bindings.
const bindingCache = new WeakMap<File, Map<string, Pick<Attr, 'value' | 'symbol'>>>()
// A nested binding with the same name invalidates the shortcut throughout
// the module. Rejecting an ambiguous import is preferable to the wrong image.
const elementIndex = new WeakMap<File, import('@babel/types').JSXElement[]>()
// Layout, class resolution and column inference reuse the same immutable
// nodes. Frames and resolved values are still fresh for each caller.
export function jsxElements(file: File): readonly import('@babel/types').JSXElement[] {
  if (!elementIndex.has(file)) bindings([file])
  return elementIndex.get(file)!
}
export function bindings(files: File[]) {
  const cached = files.length === 1 && bindingCache.get(files[0])
  if (cached) return new Map(cached)
  const byName = new Map<string, Pick<Attr, 'value' | 'symbol'>>()
  const shadowed = new Set<string>()
  for (const file of files) {
    for (const stmt of file.program.body)
      if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type') {
        for (const binding of stmt.specifiers)
          if (
            binding.type === 'ImportDefaultSpecifier' ||
            (binding.type === 'ImportSpecifier' &&
              binding.importKind !== 'type' &&
              binding.imported.type === 'Identifier')
          ) {
            if (byName.has(binding.local.name)) shadowed.add(binding.local.name)
            byName.set(binding.local.name, {
              value: stmt.source.value,
              symbol:
                binding.type === 'ImportSpecifier' && binding.imported.type === 'Identifier'
                  ? binding.imported.name
                  : undefined,
            })
          }
      }
    const elements: import('@babel/types').JSXElement[] = []
    elementIndex.set(file, elements)
    babelTypes().traverseFast(file, (n) => {
      if (n.type === 'JSXElement') elements.push(n)
      if (n.type.startsWith('Import')) return
      if (/Function|Method|ClassDeclaration|ClassExpression|VariableDeclarator|CatchClause/.test(n.type)) {
        for (const name of Object.keys(babelTypes().getBindingIdentifiers(n))) shadowed.add(name)
      }
    })
  }
  for (const name of shadowed) byName.delete(name)
  if (files.length === 1) bindingCache.set(files[0], new Map(byName))
  return byName
}

// A single, explicit ESM re-export of a default image import. Never execute
// the module or assume that a JS data object contains a static URL.
export function namedAsset(code: string, filename: string, symbol: string) {
  const file = program(code, filename.endsWith('.ts'), false)
  const imports = bindings([file])
  for (const stmt of file.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.exportKind === 'type') continue
    for (const s of stmt.specifiers) {
      if (s.type !== 'ExportSpecifier' || s.exported.type !== 'Identifier' || s.exported.name !== symbol)
        continue
      if (stmt.source) return s.local.name === 'default' ? stmt.source.value : undefined
      const imp = imports.get(s.local.name)
      return imp && !imp.symbol ? imp.value : undefined
    }
  }
}

// Only literal style objects are considered. Dynamic styles and spreads
// could override a width, even if part of the object looks static.
export function inlineObject(
  node: import('@babel/types').Expression | import('@babel/types').JSXEmptyExpression,
  react = true,
) {
  if (node.type !== 'ObjectExpression') return
  const declarations: string[] = []
  for (const part of node.properties) {
    if (part.type !== 'ObjectProperty' || part.computed || part.key.type !== 'Identifier') return
    const name = part.key.name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
    if (part.value.type === 'StringLiteral' && !/[;{}]/.test(part.value.value))
      declarations.push(name + ':' + part.value.value)
    else if (react && part.value.type === 'NumericLiteral')
      declarations.push(
        name +
          ':' +
          part.value.value +
          (/^(?:flex|flex-grow|flex-shrink|opacity|z-index|order|line-height)$/.test(name) ? '' : 'px'),
      )
    else return
  }
  return declarations.join(';')
}

export function jsxAttr(a: JSXAttribute, imports: ReturnType<typeof bindings>, component = false): Attr {
  const name = a.name.type === 'JSXIdentifier' ? a.name.name : ''
  const item = { name, start: a.start!, end: a.end! }
  const v = a.value
  if (!v || v.type === 'StringLiteral') return { ...item, value: v?.value ?? '' }
  if (v.type === 'JSXExpressionContainer') {
    const e = v.expression
    if (e.type === 'StringLiteral') return { ...item, value: e.value }
    if (name === 'style') {
      const value = inlineObject(e)
      if (value !== undefined) return { ...item, value }
    }
    if ((component || name === 'src') && e.type === 'Identifier' && imports.has(e.name))
      return { ...item, ...imports.get(e.name), imported: true, binding: e.name }
    if (!component && name === 'src' && e.type !== 'JSXEmptyExpression')
      return { ...item, dynamic: true, runtime: { start: e.start!, end: e.end! } }
  }
  return { ...item, dynamic: true }
}

// Keep immediate siblings for Flex sizing. Only literal children count.
export function jsxFrames(file: File) {
  const imports = bindings([file])
  const frames = new Map<number, Frame>()
  const parents = new Map<number, Frame>()
  for (const n of jsxElements(file)) {
    const { name, attributes } = n.openingElement
    const tag = name.type === 'JSXIdentifier' ? name.name : ''
    const attrs = attributes.flatMap((a) => (a.type === 'JSXAttribute' ? [jsxAttr(a, imports)] : []))
    const item: Cell = { tag, attrs, unsafe: attrs.length !== attributes.length }
    const parent = parents.get(n.start!)
    parent?.children.push(item)
    const frame: Frame = { item, parent, children: [] }
    frames.set(n.start!, frame)
    for (const child of n.children) {
      if (child.type === 'JSXElement') parents.set(child.start!, frame)
      else if (
        (child.type === 'JSXText' && !child.value.trim()) ||
        (child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression')
      )
        continue
      else frame.variable = true
    }
  }
  return frames
}

export type ParsedJsx = { code: string; file: File }
// A literal remote image cannot participate in asset resolution. Inspect
// the real parser nodes (not comments, string literals or JSX lookalikes)
// before loading the binding and layout visitors. Any ambiguity returns
// the already parsed file to the regular visitor.
function remoteJsx(file: File): Site[] | undefined {
  const sites: Site[] = []
  const pending: unknown[] = [file.program]
  while (pending.length) {
    const item = pending.pop()
    if (!item || typeof item !== 'object') continue
    if (Array.isArray(item)) {
      for (const node of item) pending.push(node)
      continue
    }
    if (!('type' in item)) continue
    const node = item as import('@babel/types').Node
    if (node.type === 'JSXOpeningElement' && node.name.type === 'JSXIdentifier') {
      if (node.name.name === 'picture') return
      if (node.name.name === 'img') {
        const attrs: Attr[] = []
        for (const a of node.attributes) {
          if (
            a.type !== 'JSXAttribute' ||
            a.name.type !== 'JSXIdentifier' ||
            a.value?.type !== 'StringLiteral'
          )
            return
          attrs.push({ name: a.name.name, value: a.value.value, start: a.start!, end: a.end! })
        }
        const sources = attrs.filter((a) => a.name === 'src')
        if (sources.length !== 1 || !/^https?:\/\//i.test(sources[0].value ?? '')) return
        sites.push({ syntax: 'jsx', protected: false, elementStart: node.start!, attrs })
      }
    }
    for (const child of Object.values(node)) if (child && typeof child === 'object') pending.push(child)
  }
  return sites.sort((a, b) => a.elementStart! - b.elementStart!)
}

export function jsxSites(
  code: string,
  ts: boolean,
  calls?: ComponentCall[],
  capture?: (file: File) => void,
  parsed?: ParsedJsx,
  light = false,
) {
  const file = parsed?.code === code ? parsed.file : program(code, ts, true)
  if (light && !calls && !code.includes('no-assetta') && /\bsrc\s*=\s*["']https?:/i.test(code)) {
    const remote = remoteJsx(file)
    if (remote) return remote
  }
  capture?.(file)
  const imports = bindings([file])
  const sites: Site[] = []
  const protectedImages = new Set<number>()
  let conditionalEnd = -1
  babelTypes().traverseFast(file, (n) => {
    if (
      n.type === 'JSXElement' &&
      n.openingElement.name.type === 'JSXIdentifier' &&
      n.openingElement.name.name === 'picture'
    )
      babelTypes().traverseFast(n, (child) => {
        if (child.type === 'JSXOpeningElement') protectedImages.add(child.start!)
      })
    if (
      n.type === 'ConditionalExpression' ||
      n.type === 'LogicalExpression' ||
      n.type === 'IfStatement' ||
      (n.type === 'CallExpression' &&
        n.callee.type === 'MemberExpression' &&
        n.callee.property.type === 'Identifier' &&
        n.callee.property.name === 'map')
    )
      conditionalEnd = Math.max(conditionalEnd, n.end!)
    if (n.type !== 'JSXOpeningElement' || n.name.type !== 'JSXIdentifier') return
    const tag = n.name.name
    const component = tag !== 'img'
    if (component && (!calls || !/^[A-Z]/.test(tag) || protectedImages.has(n.start!))) return
    const attrs = n.attributes.flatMap((a) =>
      a.type === 'JSXAttribute' ? [jsxAttr(a, imports, component)] : [],
    )
    if (component) {
      if (n.attributes.length === attrs.length && attrs.some(imageCandidate)) {
        const ref = imports.get(tag)
        calls!.push({ tag, source: ref?.value, symbol: ref?.symbol, attrs })
      }
      return
    }
    sites.push({
      syntax: 'jsx',
      conditional: n.start! < conditionalEnd,
      elementStart: n.start!,
      attrs,
      protected: protectedImages.has(n.start!) || n.attributes.length !== attrs.length,
    })
  })
  return sites
}

type Script = import('@vue/compiler-sfc').SFCScriptBlock
const setupFiles = new WeakMap<Script, File>()
export function setupProgram(script: Script) {
  let file = setupFiles.get(script)
  if (!file) {
    file = program(script.content, /^tsx?$/.test(script.lang ?? ''), script.lang === 'tsx')
    setupFiles.set(script, file)
  }
  return file
}

// Plain SFC templates with no possible setup binding can be visited in
// place. SFC mode keeps raw blocks separate and reports absolute offsets.
function simpleTemplate(code: string, api: ReturnType<typeof vueDom>) {
  const { parse, NodeTypes } = api
  try {
    const doc = parse(code, { parseMode: 'sfc', comments: true })
    let template
    for (const block of doc.children) {
      if (block.type !== NodeTypes.ELEMENT) continue
      if (block.tag === 'template') {
        if (template || block.props.length) return
        template = block
      } else if (block.tag === 'script') {
        if (block.props.some((attr) => attr.name === 'setup') && /:src\b|v-bind\b/i.test(code)) return
      } else if (block.tag !== 'style') return
    }
    return template
  } catch {
    return
  }
}

export function vueSites(code: string, id: string, calls?: ComponentCall[], light = false) {
  const simple = light && !calls && !code.includes('no-assetta')
  const loaded = simple ? loadedVue(id) : undefined
  const api = loaded?.dom ?? vueDom()
  const { NodeTypes, ElementTypes } = api
  const root = simple ? simpleTemplate(code, api) : undefined
  let offset = 0
  let script: Script | null = null
  let tree: { children: TemplateChildNode[] }
  if (root) tree = root
  else {
    const { descriptor } = (loaded?.parse ?? sfc)(code, { filename: id, sourceMap: false })
    const block = descriptor.template
    if (!block || block.src || (block.lang && block.lang !== 'html')) return []
    tree = templateTree(block, api)
    offset = block.loc.start.offset
    script = descriptor.scriptSetup
  }
  // Static native images need no script bindings. Parse setup lazily on
  // the first possible binding, including shorthand directives.
  let table: ReturnType<typeof bindings> | undefined
  const lookup = (name: string) =>
    script && !script.src && !/[.()[\]]/.test(name)
      ? (table ??= bindings([setupProgram(script)])).get(name)
      : undefined
  const sites: Site[] = []
  function visit(
    n: TemplateChildNode,
    insidePicture: boolean,
    scoped: boolean,
    container?: string,
    parent?: Frame,
    conditional = false,
    slot = false,
  ) {
    if (n.type !== NodeTypes.ELEMENT) return
    conditional ||= n.props.some(
      (p) =>
        p.type === NodeTypes.DIRECTIVE && ['if', 'else-if', 'else', 'show', 'for', 'slot'].includes(p.name),
    )
    const attrs: Attr[] = []
    let unsafe = insidePicture
    const component = n.tagType === ElementTypes.COMPONENT && !!calls
    for (const prop of n.props) {
      const range = { start: offset + prop.loc.start.offset, end: offset + prop.loc.end.offset }
      if (prop.type === NodeTypes.ATTRIBUTE) {
        attrs.push({ ...range, name: prop.name, value: prop.value?.content ?? '' })
      } else if (
        prop.name === 'on' &&
        prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION &&
        prop.arg.isStatic &&
        n.tag === 'img'
      ) {
        attrs.push({ ...range, name: 'on' + prop.arg.content, value: prop.exp?.loc.source })
      } else if (prop.name === 'for' || prop.name === 'slot') {
        scoped = true
        if (prop.name === 'slot') slot = true
      } else if (prop.name === 'bind') {
        if (prop.arg?.type !== NodeTypes.SIMPLE_EXPRESSION || !prop.arg.isStatic) {
          unsafe = true
          continue
        }
        if (component && prop.modifiers.length) unsafe = true
        const name = prop.arg.content
        const value = prop.exp?.loc.source.trim() ?? name
        if (!component && name === 'style' && value.startsWith('{')) {
          try {
            const stmt = program('(' + value + ')', false, false).program.body[0]
            const style =
              stmt.type === 'ExpressionStatement' ? inlineObject(stmt.expression, false) : undefined
            if (style !== undefined) {
              attrs.push({ ...range, name, value: style })
              continue
            }
          } catch {
            /* let Vue validate its expression */
          }
        }
        const imported = (name === 'src' || component) && !scoped && lookup(value)
        if (imported) attrs.push({ ...range, name, ...imported, imported: true, binding: value })
        else if (component && /^(['"])[\w./-]+\1$/.test(value))
          attrs.push({ ...range, name, value: value.slice(1, -1) })
        else if (
          !component &&
          name === 'src' &&
          script &&
          !script.src &&
          !prop.modifiers.length &&
          prop.exp &&
          prop.loc.source.includes('=')
        )
          attrs.push({
            ...range,
            name,
            dynamic: true,
            runtime: {
              start: offset + prop.exp.loc.start.offset,
              end: offset + prop.exp.loc.end.offset,
              scriptEnd: script.loc.end.offset,
            },
          })
        else attrs.push({ ...range, name, dynamic: true })
      }
    }
    if (component && script && !unsafe && !scoped && attrs.some(imageCandidate)) {
      const ref = lookup(n.tag) ?? lookup(pascal(n.tag))
      if (ref?.value && !ref.symbol)
        calls!.push({ tag: n.tag, source: ref.value, attrs, scriptEnd: script.loc.end.offset, container })
    }
    const item: Cell = { tag: n.tag, attrs, unsafe: unsafe || n.tagType !== ElementTypes.ELEMENT }
    parent?.children.push(item)
    if (
      parent &&
      n.props.some(
        (p) =>
          p.type === NodeTypes.DIRECTIVE && ['if', 'else-if', 'else', 'for', 'show', 'slot'].includes(p.name),
      )
    )
      parent.variable = true
    const frame: Frame = {
      item,
      parent,
      children: [],
      variable: n.children.some(
        (c) =>
          c.type !== NodeTypes.ELEMENT &&
          c.type !== NodeTypes.COMMENT &&
          !(c.type === NodeTypes.TEXT && !c.content.trim()),
      ),
    }
    if (n.tag === 'img' && n.tagType === ElementTypes.ELEMENT)
      sites.push({
        syntax: 'vue',
        slot,
        managedLoading: n.props.some((p) => p.type === NodeTypes.DIRECTIVE && p.name !== 'bind'),
        conditional,
        frame,
        attrs,
        protected: unsafe || (scoped && attrs.some((a) => a.imported)),
      })
    const wrapper = component ? (lookup(n.tag) ?? lookup(pascal(n.tag)))?.value : undefined
    for (const child of n.children)
      visit(child, insidePicture || n.tag === 'picture', scoped, wrapper, frame, conditional, slot)
  }
  for (const child of tree.children) visit(child, false, false)
  return sites
}
