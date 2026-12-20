import { dirname, resolve } from 'node:path'
import { getBindingIdentifiers, isFunction, traverseFast } from './visitors.js'
import type { Node, File } from '@babel/types'
import postcss, { type Rule } from 'postcss'
import MagicString from 'magic-string'
import { program } from './sources.js'
import { parseSfc } from './vue.js'

function literal(n: Node | undefined) {
  if (n?.type === 'StringLiteral') return n.value
  if (n?.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked
}
function member(n: Node | null | undefined, property: string) {
  if (
    n?.type === 'MemberExpression' &&
    !n.computed &&
    n.property.type === 'Identifier' &&
    n.property.name === property &&
    n.object.type === 'Identifier'
  )
    return n.object.name
}

// A pair of synchronous viewport writes establishes the intended backing
// ratio. Do not infer it from an id, a CSS class or a getContext call.
export function viewportCanvas(ast: File) {
  const names = new Map<string, string | null>(),
    writes = new Map<string, number>()
  const pairs = new Set<string>()
  function write(n: Node | undefined, axis: string) {
    if (
      n?.type !== 'ExpressionStatement' ||
      n.expression.type !== 'AssignmentExpression' ||
      n.expression.operator !== '='
    )
      return
    const a = n.expression
    if (member(a.right, axis === 'width' ? 'innerWidth' : 'innerHeight') !== 'window') return
    return member(a.left, axis)
  }
  traverseFast(ast, (n) => {
    // Binding names are only accepted when unique in the entire script.
    if (isFunction(n))
      for (const param of n.params)
        for (const key of Object.keys(getBindingIdentifiers(param))) names.set(key, null)
    if (n.type === 'VariableDeclarator' && n.id.type !== 'Identifier')
      for (const key of Object.keys(getBindingIdentifiers(n.id))) names.set(key, null)
    if (n.type === 'ImportDeclaration') for (const spec of n.specifiers) names.set(spec.local.name, null)
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
      const init = n.init
      const id =
        init?.type === 'CallExpression' &&
        member(init.callee, 'getElementById') === 'document' &&
        init.arguments.length === 1
          ? literal(init.arguments[0])
          : undefined
      const key = n.id.name
      names.set(key, names.has(key) || !id || !/^[a-zA-Z_][\w-]{0,95}$/.test(id) ? null : id)
    }
    if (n.type === 'AssignmentExpression') {
      if (n.left.type === 'Identifier') names.set(n.left.name, null)
      for (const axis of ['width', 'height']) {
        const obj = member(n.left, axis)
        if (obj) writes.set(obj, (writes.get(obj) ?? 0) + 1)
      }
    }
    if (n.type === 'BlockStatement' || n.type === 'Program')
      for (let i = 1; i < n.body.length; i++) {
        const obj = write(n.body[i - 1], 'width')
        if (obj && obj === write(n.body[i], 'height')) pairs.add(obj)
      }
  })
  const ids: string[] = []
  for (const obj of pairs) {
    const id = names.get(obj)
    if (id && writes.get(obj) === 2 && !names.has('window') && !names.has('document')) ids.push(id)
  }
  return ids
}

export function canvasStyles(
  paths: Map<string, Set<string>>,
  file: string,
  code: string,
  htmlSheets?: string[],
) {
  if (
    code.length > 512 * 1024 ||
    !code.includes('innerWidth') ||
    !code.includes('innerHeight') ||
    !code.includes('getElementById')
  )
    return
  try {
    const vue = file.endsWith('.vue')
    if (vue) {
      const { descriptor, errors } = parseSfc(code, { filename: file })
      if (
        errors.length ||
        descriptor.styles.length !== 1 ||
        descriptor.styles[0].module ||
        descriptor.styles[0].src
      )
        return
      code = (descriptor.scriptSetup ?? descriptor.script)?.content ?? ''
    }
    const ast = program(code, true, !vue && !htmlSheets)
    const ids = viewportCanvas(ast)
    if (!ids.length) return
    const sheets =
      htmlSheets ??
      ast.program.body.flatMap((n) =>
        n.type === 'ImportDeclaration' &&
        !n.specifiers.length &&
        /^\.\.?\/[^?#]+\.s?css$/.test(n.source.value)
          ? [n.source.value]
          : [],
      )
    for (const sheet of [
      file,
      ...sheets.filter((x) => !x.startsWith('/')).map((x) => resolve(dirname(file), x)),
    ]) {
      const set = paths.get(sheet) ?? new Set<string>()
      for (const id of ids) set.add(id)
      paths.set(sheet, set)
    }
  } catch {
    // Leave scripts using other syntax to their own compiler.
  }
}

// The extra rule matches only before JS sets the first bitmap dimension.
// It never alters the canvas buffer, the draw loop, or post-mount sizing.
export function reserveCanvas(css: string, ids: Set<string>, edits = new MagicString(css)) {
  if (css.length > 512 * 1024 || !ids.size) return
  let tree
  try {
    tree = postcss.parse(css, { from: undefined })
  } catch {
    return
  }
  const rules = tree.nodes.filter((x): x is Rule => x.type === 'rule')
  function fixed(r: Rule) {
    if (!/^(?:div|section|aside)?\.[\w-]+$/.test(r.selector)) return false
    const p = new Map<string, string>()
    for (const d of r.nodes) {
      if (d.type === 'comment') continue
      if (
        d.type !== 'decl' ||
        d.important ||
        (!(d.prop === 'inset' && d.value === '0') &&
          /^(?:padding|border|margin|inset|transform|animation|transition|aspect-ratio|all|gap|min-|max-)/.test(
            d.prop,
          ))
      )
        return false
      if (p.has(d.prop)) return false
      p.set(d.prop, d.value)
    }
    return (
      p.get('position') === 'fixed' &&
      p.get('width') === '100%' &&
      p.get('height') === '100%' &&
      p.get('overflow') === 'hidden' &&
      p.get('pointer-events') === 'none' &&
      p.get('display') === 'flex' &&
      p.get('align-items') === 'center' &&
      p.get('justify-content') === 'center'
    )
  }
  const wrappers = rules.filter(fixed)
  if (wrappers.length !== 1) return
  const parent = wrappers[0]
  const applied: string[] = []
  for (const id of ids) {
    const selector = '#' + id
    const matches = rules.filter((r) => r.selector === selector || r.selector === 'canvas' + selector)
    if (matches.length !== 1) continue
    const target = matches[0]
    const declarations = target.nodes.filter((d) => d.type !== 'comment')
    if (
      declarations.length !== 1 ||
      declarations[0].type !== 'decl' ||
      declarations[0].prop !== 'height' ||
      declarations[0].value !== '100%' ||
      declarations[0].important
    )
      continue
    let conflict = false
    tree.walkRules((r) => {
      if (r === target || r === parent) return
      if (
        r.selector.includes(selector) ||
        r.selector.includes(parent.selector.slice(parent.selector.indexOf('.'))) ||
        /\bcanvas\b/.test(r.selector)
      )
        conflict = true
    })
    if (conflict) continue
    const scope =
      parent.selector + ' > canvas' + selector + ':only-child:not([width]):not([height]):not([style])'
    edits.append('\n' + scope + '{width:100%}\n')
    applied.push(selector)
  }
  if (applied.length) return { edits, applied }
}
