import { readFile, realpath, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { traverseFast } from './visitors.js'
import type {
  File,
  FunctionDeclaration,
  FunctionExpression,
  ArrowFunctionExpression,
  Node,
} from '@babel/types'
import { parseSfc as sfc, templateTree, vueDom } from './vue.js'
import type { TemplateChildNode } from '@vue/compiler-dom'
import {
  bindings,
  inlineObject,
  setupProgram,
  program,
  jsxAttr,
  namedAsset,
  marker,
  pascal,
  readMarker,
  type Site,
  type ComponentCall,
  type Attr,
} from './sources.js'
import { inside, slash, type Resolver, type Context } from './transform.js'
import type { Ignore } from './config.js'

// Each step must consume one value exactly once, either as the src of an
// ordinary img or as a prop of a statically bound local component.
export type Port = {
  source: string
  declare?: [number, string]
  read: string
  name: string
  offset: number
  attrs: Attr[]
  parent?: { tag: string; classes: string[]; attrs: Attr[] }
  root?: string
}
export type Hop = { file: string; port: Port; target?: string }
export const metaKey = (prop: string) => 'assetTallyMeta_' + prop
type Link = { port?: Port; preserve?: boolean; source?: string; symbol: string; prop: string }
type End = { target: Attr[]; port?: Port; preserve?: boolean; end: true; ignore?: Ignore }
type Step = Link | End | undefined
type Trace = (symbol: string, prop: string) => Step
function memoize(trace: Trace | undefined): Trace | undefined {
  if (!trace) return
  const cache = new Map<string, Step>()
  return (symbol, prop) => {
    const key = symbol + '#' + prop
    if (!cache.has(key)) cache.set(key, trace(symbol, prop))
    return cache.get(key)
  }
}
export type ComponentCache = Map<string, Promise<Trace | undefined>>
type Fn = FunctionDeclaration | FunctionExpression | ArrowFunctionExpression
const guarded = /^(srcset|sizes|data-src|data-srcset|usemap|integrity|crossorigin)$/i
const blocked = (name: string) => guarded.test(name) || marker.test(name)
const camel = (s: string) => s.replace(/-([a-z])/g, (_, char) => char.toUpperCase())
function next(
  tag: string,
  prop: string,
  attrs: Attr[],
  imports: ReturnType<typeof bindings>,
  jsx: boolean,
): Step {
  if (attrs.some((a) => guarded.test(a.name)) || attrs.filter((a) => a.name === prop).length !== 1) return
  if (tag === 'img') {
    if (prop !== 'src') return
    return {
      end: true,
      target: attrs,
      ignore: readMarker(
        attrs.filter((a) => marker.test(a.name)),
        () => {},
      ),
    }
  }
  if (attrs.some((a) => marker.test(a.name))) return
  const name = jsx ? tag : pascal(tag)
  if (!/^[A-Z]/.test(name)) return
  const ref = imports.get(name)
  if (!jsx && !ref?.value) return
  return { source: ref?.value, symbol: ref?.symbol ?? (ref ? 'default' : name), prop: camel(prop) }
}

// A reference to the complete props object, a computed property or another
// use of this value (e.g. href, analytics or modal data) prevents rewriting.
function reads(node: Node, owner: string, key?: string) {
  const unrelated = new Set<Node>()
  const uses = new Set<Node>()
  traverseFast(node, (n) => {
    if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier') {
      unrelated.add(n.property)
      if (key && n.object.type === 'Identifier' && n.object.name === owner && n.property.name !== key)
        unrelated.add(n.object)
    }
    if (n.type === 'Identifier' && n.name === owner && !unrelated.has(n)) uses.add(n)
  })
  return uses
}

function reactTrace(code: string, filename: string) {
  const file = program(code, filename.endsWith('.tsx'), true)
  const imports = bindings([file])
  // A one-argument React.memo wrapper forwards the same props. A custom
  // comparator could drop metadata changes and is deliberately excluded.
  function unwrapMemo(n: Node | null | undefined) {
    if (n?.type !== 'CallExpression' || n.arguments.length !== 1) return n
    const c = n.callee
    const imp =
      c.type === 'Identifier'
        ? imports.get(c.name)
        : c.type === 'MemberExpression' &&
            !c.computed &&
            c.object.type === 'Identifier' &&
            c.property.type === 'Identifier' &&
            c.property.name === 'memo'
          ? imports.get(c.object.name)
          : undefined
    if (imp?.value !== 'react' || (c.type === 'Identifier' ? imp.symbol !== 'memo' : !!imp.symbol)) return n
    return n.arguments[0]
  }
  const functions = new Map<string, Fn>()
  const exports = new Map<string, string>()
  for (const stmt of file.program.body) {
    const d = unwrapMemo(
      stmt.type === 'ExportDefaultDeclaration' || stmt.type === 'ExportNamedDeclaration'
        ? stmt.declaration
        : stmt,
    )
    if (stmt.type === 'ExportDefaultDeclaration') {
      if (d?.type === 'Identifier') exports.set('default', d.name)
      else if (
        d?.type === 'FunctionDeclaration' ||
        d?.type === 'ArrowFunctionExpression' ||
        d?.type === 'FunctionExpression'
      )
        functions.set('default', d)
    }
    if (stmt.type === 'ExportNamedDeclaration' && !stmt.source)
      for (const s of stmt.specifiers) {
        if (s.type === 'ExportSpecifier' && s.exported.type === 'Identifier')
          exports.set(s.exported.name, s.local.name)
      }
    if (d?.type === 'FunctionDeclaration' && d.id) functions.set(d.id.name, d)
    if (d?.type === 'VariableDeclaration' && d.kind === 'const')
      for (const v of d.declarations) {
        const fn = unwrapMemo(v.init)
        if (
          v.id.type === 'Identifier' &&
          (fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression')
        )
          functions.set(v.id.name, fn)
      }
  }
  // Local component names may also be shadowed by a nested declaration.
  const shadowed = new Set<string>()
  traverseFast(file, (n) => {
    if ('params' in n && Array.isArray(n.params))
      for (const p of n.params)
        traverseFast(p, (v: Node) => {
          if (v.type === 'Identifier') shadowed.add(v.name)
        })
    if (n.type === 'VariableDeclarator')
      traverseFast(n.id, (v) => {
        if (v.type === 'Identifier' && functions.get(v.name) !== unwrapMemo(n.init)) shadowed.add(v.name)
      })
    if (n.type === 'FunctionDeclaration' && n.id && functions.get(n.id.name) !== n) shadowed.add(n.id.name)
  })
  return (symbol: string, input: string): Step => {
    const [prop, field] = input.split('.')
    const name = exports.get(symbol) ?? symbol
    const fn = functions.get(name)
    if (!fn || shadowed.has(name) || fn.params.length !== 1) return
    const arg = fn.params[0]
    let owner: string, key: string | undefined
    if (arg.type === 'Identifier') {
      owner = arg.name
      key = prop
    } else if (arg.type === 'ObjectPattern') {
      const part = arg.properties.find(
        (a) =>
          a.type === 'ObjectProperty' && !a.computed && a.key.type === 'Identifier' && a.key.name === prop,
      )
      if (part?.type !== 'ObjectProperty' || part.value.type !== 'Identifier') return
      owner = part.value.name
    } else return
    const ids = reads(fn.body, owner, key ?? field)
    if (ids.size !== 1) return
    let result: Step
    let unsafe = false
    const channel = metaKey(input.replace('.', '_'))
    const canPass =
      !code.includes('assetTallyMeta_') &&
      /^\w+$/.test(prop) &&
      (arg.type !== 'ObjectPattern' ||
        arg.properties.every((a) => a.type === 'ObjectProperty' && !a.computed))
    const parents = new Map<number, NonNullable<Port['parent']>>()
    traverseFast(fn.body, (n) => {
      if (n.type === 'JSXElement') {
        const { name, attributes } = n.openingElement
        if (
          name.type === 'JSXIdentifier' &&
          /^(div|figure|section|span|article|aside)$/.test(name.name) &&
          !attributes.some((a) => a.type === 'JSXSpreadAttribute')
        ) {
          const attrs = attributes.flatMap((a) => (a.type === 'JSXAttribute' ? [jsxAttr(a, imports)] : []))
          const classes = attrs.find((a) => a.name === 'className')?.value?.split(/\s+/) ?? []
          for (const c of n.children)
            if (c.type === 'JSXElement')
              parents.set(c.openingElement.start!, { tag: name.name, attrs, classes })
        }
      }
      if (n.type !== 'JSXOpeningElement' || n.name.type !== 'JSXIdentifier') return
      if (n.name.name === 'picture') unsafe = true
      if (n.attributes.some((a) => a.type === 'JSXSpreadAttribute')) return
      const attrs = n.attributes.flatMap((a) => (a.type === 'JSXAttribute' ? [jsxAttr(a, imports)] : []))
      for (const a of n.attributes) {
        if (
          a.type !== 'JSXAttribute' ||
          a.name.type !== 'JSXIdentifier' ||
          a.value?.type !== 'JSXExpressionContainer'
        )
          continue
        let value: Node = a.value.expression
        if (field) {
          if (
            value.type !== 'MemberExpression' ||
            value.computed ||
            value.property.type !== 'Identifier' ||
            value.property.name !== field
          )
            continue
          value = value.object
        }
        const id = key
          ? value.type === 'MemberExpression' &&
            !value.computed &&
            value.property.type === 'Identifier' &&
            value.property.name === key
            ? value.object
            : undefined
          : value
        if (id && ids.has(id)) {
          result = next(n.name.name, a.name.name, attrs, imports, true)
          if (result && canPass && /^\w+$/.test(a.name.name))
            result.port = {
              name: channel,
              source: code,
              offset: a.start!,
              parent: parents.get(n.start!),
              attrs,
              read: key ? owner + '.' + channel : channel,
              declare: arg.type === 'ObjectPattern' ? [arg.start! + 1, channel + ','] : undefined,
            }
        }
      }
    })
    return unsafe ? undefined : result
  }
}

function vueProps(file: File) {
  const keys = new Set<string>()
  const records = new Set<string>()
  const booleans = new Set<string>()
  const local = new Map<string, Node>()
  let owner = ''
  let declaration: [number, string] | undefined
  for (const stmt of file.program.body) {
    const declarations =
      stmt.type === 'VariableDeclaration'
        ? stmt.declarations
        : stmt.type === 'ExpressionStatement'
          ? [{ init: stmt.expression, id: undefined }]
          : []
    for (const d of declarations) {
      const call = d.init
      if (
        call?.type !== 'CallExpression' ||
        call.callee.type !== 'Identifier' ||
        call.callee.name !== 'defineProps'
      )
        continue
      if (d.id?.type === 'ObjectPattern') {
        for (const item of d.id.properties) {
          if (item.type === 'ObjectProperty' && item.shorthand && item.value.type === 'Identifier')
            local.set(item.value.name, item.value)
        }
      } else if (d.id?.type === 'Identifier') owner = d.id.name
      else if (d.id) continue
      const arg = call.arguments[0]
      const type = call.typeParameters?.params[0]
      if (arg?.type === 'ObjectExpression') declaration = [arg.start! + 1, ': Object,']
      if (arg?.type === 'ArrayExpression') declaration = [arg.start! + 1, 'array']
      if (type?.type === 'TSTypeLiteral') declaration = [type.start! + 1, '?: Record<string, unknown>;']
      if (arg?.type === 'ObjectExpression')
        for (const p of arg.properties) {
          if (
            p.type === 'ObjectProperty' &&
            !p.computed &&
            p.key.type === 'Identifier' &&
            p.value.type === 'Identifier' &&
            p.value.name === 'Object'
          )
            records.add(p.key.name)
        }
      if (arg?.type === 'ObjectExpression')
        for (const p of arg.properties) {
          if (
            p.type === 'ObjectProperty' &&
            !p.computed &&
            p.key.type === 'Identifier' &&
            p.value.type === 'Identifier' &&
            p.value.name === 'Boolean'
          )
            booleans.add(p.key.name)
        }
      if (arg?.type === 'ObjectExpression')
        for (const p of arg.properties) {
          if (
            p.type === 'ObjectProperty' &&
            !p.computed &&
            p.key.type === 'Identifier' &&
            ((p.value.type === 'Identifier' && p.value.name === 'String') ||
              (p.value.type === 'ObjectExpression' &&
                p.value.properties.every(
                  (v) =>
                    v.type === 'ObjectProperty' &&
                    v.key.type === 'Identifier' &&
                    ['type', 'required', 'default'].includes(v.key.name),
                )))
          )
            keys.add(p.key.name)
        }
      if (arg?.type === 'ArrayExpression')
        for (const p of arg.elements) if (p?.type === 'StringLiteral') keys.add(p.value)
      const t = call.typeParameters?.params[0]
      if (t?.type === 'TSTypeLiteral')
        for (const p of t.members)
          if (p.type === 'TSPropertySignature' && p.key.type === 'Identifier') keys.add(p.key.name)
    }
  }
  return { keys, owner, local, declaration, booleans, records }
}

function vueTrace(code: string, filename: string) {
  const { NodeTypes } = vueDom()
  const { descriptor } = sfc(code, { filename, sourceMap: false })
  const { template: block, scriptSetup: script } = descriptor
  if (
    !block ||
    block.src ||
    (block.lang && block.lang !== 'html') ||
    !script ||
    script.src ||
    descriptor.script
  )
    return
  const file = setupProgram(script)
  const imports = bindings([file])
  const { keys, owner, local, declaration, booleans, records } = vueProps(file)
  const root = templateTree(block)
  return (_symbol: string, input: string): Step => {
    const [prop, field] = input.split('.')
    if (local.size && !local.has(prop)) return
    if (
      (!keys.has(prop) && !(field && records.has(prop))) ||
      !/^[a-zA-Z_]\w*$/.test(prop) ||
      imports.has(prop)
    )
      return
    const member = owner + '.' + prop
    let preserve = false
    for (const stmt of file.program.body) {
      if (stmt.type === 'ImportDeclaration') continue
      if (
        stmt.type === 'VariableDeclaration' &&
        stmt.declarations.some((d) => d.id.type === 'Identifier' && d.id.name === prop)
      )
        return
      if (local.has(prop)) {
        if (
          stmt.type === 'VariableDeclaration' &&
          stmt.declarations.length === 1 &&
          stmt.declarations[0].id.type === 'ObjectPattern' &&
          stmt.declarations[0].id.properties.some(
            (v) => v.type === 'ObjectProperty' && v.value === local.get(prop),
          )
        )
          continue
        const variables = reads(stmt, prop)
        for (const id of variables) if (id.start !== local.get(prop)?.start) return
      }
      if (!owner) continue
      const uses = reads(stmt, owner, prop)
      if (stmt.type === 'VariableDeclaration') for (const d of stmt.declarations) uses.delete(d.id)
      // A load-state reset when the URL changes is safe if neither the old
      // nor the new value is passed to the callback.
      if (stmt.type === 'ExpressionStatement' && stmt.expression.type === 'CallExpression') {
        const call = stmt.expression
        const [from, callback] = call.arguments
        if (
          call.callee.type === 'Identifier' &&
          imports.get(call.callee.name)?.value === 'vue' &&
          imports.get(call.callee.name)?.symbol === 'watch' &&
          from?.type === 'ArrowFunctionExpression' &&
          from.params.length === 0 &&
          from.body.type === 'MemberExpression' &&
          script.content.slice(from.body.start!, from.body.end!) === member &&
          callback?.type === 'ArrowFunctionExpression' &&
          !callback.params.length
        )
          uses.delete(from.body.object)
      }
      // A detail view may receive a copy of the same field. In that case
      // only send responsive metadata. Never replace the string prop.
      if (uses.size)
        traverseFast(stmt, (n) => {
          if (
            n.type === 'ObjectProperty' &&
            !n.computed &&
            n.key.type === 'Identifier' &&
            n.key.name === prop &&
            n.value.type === 'MemberExpression' &&
            !n.value.computed &&
            n.value.object.type === 'Identifier' &&
            n.value.object.name === owner &&
            n.value.property.type === 'Identifier' &&
            n.value.property.name === prop &&
            uses.delete(n.value.object)
          )
            preserve = true
        })
      if (uses.size) return
    }
    let result: Step
    let unsafe = false,
      count = 0
    const mentions = (s: string) => {
      if (field) {
        const other = s.split('.')
        if (owner && other[0] === owner) other.shift()
        if (other.length === 2 && other[0] === prop && /^\w+$/.test(other[1]) && other[1] !== field)
          return false
      }
      if (!new RegExp('\\b' + prop + '\\b').test(s) && (!owner || !s.includes(owner))) return false
      try {
        const expression = program('(' + s + ')', true, false)
        return reads(expression, prop).size > 0 || (!!owner && reads(expression, owner, prop).size > 0)
      } catch {
        return true
      }
    }
    const channel = metaKey(input.replace('.', '_'))
    const offset = block.loc.start.offset
    function visit(n: TemplateChildNode, picture = false, scoped = false, parent?: Port['parent']) {
      if (n.type === NodeTypes.INTERPOLATION && mentions(n.content.loc.source)) unsafe = true
      if (n.type !== NodeTypes.ELEMENT) return
      const attrs: Attr[] = []
      let forwarded: string | undefined
      let ambiguous = picture || scoped
      for (const p of n.props) {
        if (p.type === NodeTypes.ATTRIBUTE) {
          attrs.push({ name: p.name, value: p.value?.content, start: 0, end: 0 })
          continue
        }
        if (p.name === 'for' || p.name === 'slot') {
          scoped = true
          ambiguous = true
        }
        const arg = p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.isStatic ? p.arg.content : undefined
        if (n.tag === 'img' && p.name === 'on' && arg)
          attrs.push({ name: 'on' + arg, value: p.exp?.loc.source, start: 0, end: 0 })
        const expr = p.exp?.loc.source.trim() ?? (p.name === 'bind' ? arg : '') ?? ''
        if (p.name === 'bind') {
          if (!arg || p.modifiers.length) ambiguous = true
          else {
            const range = { name: arg, start: offset + p.loc.start.offset, end: offset + p.loc.end.offset }
            let value: string | undefined
            if (arg === 'style' && expr.startsWith('{')) {
              const stmt = program('(' + expr + ')', true, false).program.body[0]
              if (stmt.type === 'ExpressionStatement') value = inlineObject(stmt.expression, false)
            }
            if (arg === 'class') {
              const conditional = /^(?:[\w$]+\.)?([\w$]+)\s*\?\s*(['"`])[\w -]+\2\s*:\s*(['"`])\3$/.exec(expr)
              if (
                conditional &&
                booleans.has(conditional[1]) &&
                (!expr.includes('.') || expr.startsWith(owner + '.'))
              )
                Object.assign(range, { when: conditional[1] })
              if (expr === 'class' || expr === owner + '.class')
                Object.assign(range, { inheritedClass: true })
            }
            attrs.push({ ...range, value, dynamic: value === undefined })
          }
        }
        if (expr === input || (owner && expr === owner + '.' + input)) {
          if (p.name === 'if' || p.name === 'show') continue
          if (p.name !== 'bind' || !arg) unsafe = true
          else {
            count++
            forwarded = arg
          }
        } else if (mentions(expr)) unsafe = true
      }
      if (forwarded && !ambiguous) {
        result = next(n.tag, forwarded, attrs, imports, false)
        if (result && preserve) result.preserve = true
        if (
          result &&
          declaration &&
          !code.includes('assetTallyMeta_') &&
          !code.includes('$attrs') &&
          !code.includes('useAttrs(')
        ) {
          const [start, suffix] = declaration
          result.port = {
            name: channel,
            read: channel,
            attrs,
            parent,
            source: code,
            offset: attrs.find((a) => a.name === forwarded)!.start,
            declare: [
              script!.loc.start.offset + start,
              suffix === 'array' ? JSON.stringify(channel) + ',' : channel + suffix,
            ],
            root:
              parent &&
              root.children.filter((x) => x.type === NodeTypes.ELEMENT).length === 1 &&
              root.children.some((x) => x.type === NodeTypes.ELEMENT && x.children.includes(n))
                ? parent.tag
                : undefined,
          }
        }
      }
      const classes = attrs.find((a) => a.name === 'class' && a.value)?.value?.split(/\s+/) ?? []
      for (const c of n.children)
        visit(c, picture || n.tag === 'picture', scoped, { tag: n.tag, classes, attrs })
    }
    for (const n of root.children) visit(n)
    return count === 1 && !unsafe ? result : undefined
  }
}

export async function forwardedSites(
  ctx: Context,
  id: string,
  code: string,
  calls: ComponentCall[],
  resolver: Resolver,
  plan?: (site: Site, call: ComponentCall, chain: Hop[]) => Promise<void>,
) {
  const sites: Site[] = []
  const root = ctx.config.root
  async function trace(
    link: Link,
    from: string,
    files: string[],
    chain: Hop[],
    depth = 0,
  ): Promise<End | undefined> {
    if (depth >= 3) return
    let path = link.source ? await resolver(link.source, from) : from
    if (path && /\.[jt]s$/.test(path) && link.symbol !== 'default' && inside(root, path)) {
      const barrel = await realpath(path)
      if (
        !inside(root, barrel) ||
        /\/(?:node_modules|\.git)\//.test(slash(barrel)) ||
        (await stat(barrel)).size > 262144
      )
        return
      const target = namedAsset(await readFile(barrel, 'utf8'), barrel, link.symbol)
      if (!target?.startsWith('.')) return
      path = await resolver(target, barrel)
      link = { ...link, symbol: 'default' }
    }
    if (!path || !/\.(?:vue|[jt]sx)$/.test(path) || !inside(root, path)) return
    const file = await realpath(path)
    if (!inside(root, file) || slash(file).includes('/node_modules/')) return
    files.push(slash(relative(root, file)))
    if (!ctx.components.has(file))
      ctx.components.set(
        file,
        (async () => {
          if ((await stat(file)).size > 512 * 1024) return
          const source = file === id ? code : await readFile(file, 'utf8')
          return memoize(file.endsWith('.vue') ? vueTrace(source, file) : reactTrace(source, file))
        })(),
      )
    const step = (await ctx.components.get(file))?.(link.symbol, link.prop)
    if (step?.port)
      chain.push({ file, port: step.port, target: 'end' in step ? undefined : metaKey(step.prop) })
    if (!step || 'end' in step) return step
    const end = await trace(step, file, files, chain, depth + 1)
    return end && step.preserve ? { ...end, preserve: true } : end
  }
  for (const call of calls) {
    if (
      call.attrs.some((a) => blocked(a.name)) ||
      new Set(call.attrs.map((a) => camel(a.name))).size !== call.attrs.length
    )
      continue
    for (const a of call.attrs) {
      if (
        ['key', 'ref', 'children', 'is'].includes(a.name) ||
        !a.value ||
        (!a.symbol && !/\.(?:png|jpe?g)$/i.test(a.value)) ||
        !/^[A-Za-z][\w-]*$/.test(a.name)
      )
        continue
      const files: string[] = []
      const chain: Hop[] = []
      const prop = call.scriptEnd === undefined ? a.name : camel(a.name)
      try {
        const end = await trace(
          {
            source: call.source,
            symbol: call.symbol ?? (call.source ? 'default' : call.tag),
            prop: a.data?.member ? prop + '.' + a.data.member : prop,
          },
          id,
          files,
          chain,
        )
        if (!end || (end.preserve && !ctx.options.dataSources)) continue
        let value = a.value
        if (!a.imported && !value.startsWith('/')) {
          // A bare path on a component is a browser URL, not a module import.
          if (ctx.config.build.rollupOptions.input || !/^(?:[\w-]+\/)+[\w.-]+$/.test(value)) continue
          value = '/' + value
        }
        if (
          !a.imported &&
          (!ctx.config.publicDir ||
            !/^\/(?!\/)/.test(value) ||
            /[\\?#\0]/.test(value) ||
            value.includes('..') ||
            !(await stat(resolve(ctx.config.publicDir, '.' + value))).isFile())
        )
          continue
        const site: Site = {
          syntax: call.scriptEnd === undefined ? 'jsx' : 'vue',
          protected: false,
          attrs: [{ ...a, name: 'src', value }],
          forward: {
            target: end.target,
            preserve: end.preserve || !!a.data?.member,
            original: a.value,
            prop: a.name,
            files,
            scriptEnd: call.scriptEnd,
            ignore: end.ignore,
          },
        }
        sites.push(site)
        if (plan && chain.length === files.length && !ctx.interactions?.image(end.target, value))
          await plan(site, call, chain)
      } catch {
        /* unresolved, ambiguous or unsupported component syntax */
      }
    }
  }
  return sites
}
