import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, relative } from 'node:path'
import { getBindingIdentifiers, isFunction, traverseFast } from './visitors.js'
import type { File, Node } from '@babel/types'
import { parseSfc as sfc, templateTree, vueDom } from './vue.js'
import type { TemplateChildNode } from '@vue/compiler-dom'
import {
  bindings,
  jsxAttr,
  pascal,
  program,
  setupProgram,
  type Site,
  type Attr,
  type ComponentCall,
} from './sources.js'
import { inside, slash, resolveAsset, type Context, type Resolver } from './transform.js'

// Only read literals and bindings. Never import application code or assume
// that the order of a list at render time matches its declaration.
type Unit = {
  id: string
  intrinsicObject: boolean
  imports: ReturnType<typeof bindings>
  locals: Map<string, Node>
  exports: Map<string, Node>
}
type Ref = { unit: Unit; node: Node }
type Loop = { source: Node; pattern: Node; kind: 'map' | 'v-for' }
type Item = { key: string; imported: boolean }
const cache = new WeakMap<Context, Map<string, Promise<Unit | undefined>>>()
const raster = /\.(?:png|jpe?g)$/i
const local = /^(?:\.{1,2}\/|\/(?!\/)|[@~]\/)/
const imageField = /^(?:src|imgSrc|image|photo|img|avatar|logo|cover|thumbnail|picture|imageUrl|url)$/
const protectedKey =
  /^(?:__proto__|prototype|constructor|assetTallyMeta_.*|srcset|sizes|data-src|data-srcset|crossorigin|integrity|usemap|no-assetta(?:ll|ii)y)$/i
const units = new WeakMap<File, Unit>()
function unit(file: File, id: string): Unit {
  const hit = units.get(file)
  if (hit?.id === id) return hit
  const result = analyzeUnit(file, id)
  units.set(file, result)
  return result
}
function analyzeUnit(file: File, id: string): Unit {
  const imports = bindings([file]),
    locals = new Map<string, Node>(),
    exports = new Map<string, Node>()
  const shadow = new Set<string>()
  traverseFast(file, (n) => {
    if (n.type === 'VariableDeclarator') {
      // Recognize literal initial state only. Later updates are matched by
      // the current URL, never by the original array position.
      const init = n.init
      const hook =
        init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.arguments.length === 1
          ? imports.get(init.callee.name)
          : undefined
      const first = init?.type === 'CallExpression' ? init.arguments[0] : undefined
      const state =
        hook?.value === 'react' && hook.symbol === 'useState' && n.id.type === 'ArrayPattern'
          ? n.id.elements[0]
          : undefined
      const vue = hook?.value === 'vue' && ['ref', 'shallowRef', 'reactive'].includes(hook.symbol ?? '')
      for (const name of Object.keys(getBindingIdentifiers(n.id))) {
        const isState = state?.type === 'Identifier' && state.name === name
        if (locals.has(name) || (n.id.type !== 'Identifier' && !isState) || !init) shadow.add(name)
        else locals.set(name, first && (isState || vue) ? first : init)
      }
    }
    if (isFunction(n))
      for (const p of n.params) for (const name of Object.keys(getBindingIdentifiers(p))) shadow.add(name)
    if (n.type === 'CatchClause' && n.param)
      for (const name of Object.keys(getBindingIdentifiers(n.param))) shadow.add(name)
  })
  // Only const initializers can be a source.
  traverseFast(file, (n) => {
    if (n.type === 'VariableDeclaration' && n.kind !== 'const')
      for (const key of Object.keys(getBindingIdentifiers(n))) shadow.add(key)
  })
  for (const key of shadow) locals.delete(key)
  for (const s of file.program.body) {
    if (s.type === 'ExportDefaultDeclaration') exports.set('default', s.declaration)
    if (s.type !== 'ExportNamedDeclaration' || s.exportKind === 'type') continue
    if (s.declaration?.type === 'VariableDeclaration')
      for (const d of s.declaration.declarations)
        if (d.id.type === 'Identifier' && locals.has(d.id.name)) exports.set(d.id.name, d.id)
    for (const binding of s.specifiers) {
      if (binding.type !== 'ExportSpecifier' || binding.exported.type !== 'Identifier') continue
      const name = binding.exported.name
      if (!s.source) exports.set(name, binding.local)
      else {
        const key = '#' + name
        imports.set(key, {
          value: s.source.value,
          symbol: binding.local.name === 'default' ? undefined : binding.local.name,
        })
        exports.set(name, { type: 'Identifier', name: key })
      }
    }
  }
  // Object.entries/values must refer to the built-in, never a local helper.
  const intrinsicObject =
    !imports.has('Object') &&
    !locals.has('Object') &&
    !shadow.has('Object') &&
    !file.program.body.some(
      (n) => (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id?.name === 'Object',
    )
  return { id, imports, locals, exports, intrinsicObject }
}

function unwrap(n: Node): Node {
  while (
    n.type === 'TSAsExpression' ||
    n.type === 'TSSatisfiesExpression' ||
    n.type === 'TSNonNullExpression'
  )
    n = n.expression
  return n
}
function properties(n: Node) {
  if (n.type !== 'ObjectExpression' && n.type !== 'ObjectPattern') return
  const fields = new Map<string, Node>()
  for (const p of n.properties) {
    if (p.type !== 'ObjectProperty' || p.computed) return
    const key =
      p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : undefined
    if (!key || fields.has(key) || /^(?:__proto__|constructor|prototype)$/.test(key)) return
    fields.set(key, p.value)
  }
  return fields
}
function pathOf(input: Node) {
  const keys: string[] = []
  let n = unwrap(input)
  while (n.type === 'MemberExpression' && keys.length < 6) {
    const key =
      !n.computed && n.property.type === 'Identifier'
        ? n.property.name
        : n.computed && (n.property.type === 'StringLiteral' || n.property.type === 'NumericLiteral')
          ? String(n.property.value)
          : undefined
    if (!key || !/^[\w$]+$/.test(key) || /^(?:constructor|prototype|__proto__)$/.test(key)) return
    keys.unshift(key)
    n = unwrap(n.object)
  }
  if (n.type === 'Identifier') return { name: n.name, keys }
}
function expression(text: string) {
  try {
    const s = program('(' + text + ')', true, false).program.body[0]
    if (s?.type === 'ExpressionStatement') return s.expression
  } catch {
    /* malformed or unsupported expressions belong to the framework */
  }
}
async function dependency(ctx: Context, path: string) {
  if (!inside(ctx.config.root, path) || !/\.[jt]sx?$/.test(path)) return
  const file = await realpath(path)
  if (!inside(ctx.config.root, file) || /\/(?:node_modules|\.git|\.assettally)\//.test(slash(file))) return
  let modules = cache.get(ctx)
  if (!modules) cache.set(ctx, (modules = new Map()))
  if (!modules.has(file)) {
    if (modules.size >= 256) return
    modules.set(
      file,
      (async () => {
        if ((await stat(file)).size > 512 * 1024) return
        return unit(program(await readFile(file, 'utf8'), /\.tsx?$/.test(file), file.endsWith('x')), file)
      })(),
    )
  }
  return modules.get(file)
}
function reader(ctx: Context, id: string, resolver: Resolver, dependencyRead: () => void) {
  let budget = 8192
  async function resolve(ref: Ref, keys: string[], depth = 0): Promise<Ref | Item | undefined> {
    if (depth > 16 || --budget < 0) return
    const { unit } = ref,
      n = unwrap(ref.node)
    const descend = (node: Node, rest = keys, module = unit) =>
      resolve({ unit: module, node }, rest, depth + 1)
    if (n.type === 'Identifier') {
      const value = unit.locals.get(n.name)
      if (value) return descend(value)
      const imp = unit.imports.get(n.name)
      if (!imp?.value || !local.test(imp.value) || /[?#\\\0]/.test(imp.value)) return
      dependencyRead()
      if (!imp.symbol && raster.test(imp.value) && !keys.length) {
        const asset = await resolveAsset(ctx.config, imp.value, unit.id, resolver)
        if (!asset || asset.public) return
        const url = slash(relative(dirname(id), asset.path))
        if (/[\s,?#"'<>]/.test(url)) return
        return { key: url.startsWith('../') ? url : './' + url, imported: true }
      }
      const path = await resolver(imp.value, unit.id)
      const target = path && (await dependency(ctx, path))
      if (!target) return
      const node = target.exports.get(imp.symbol ?? 'default')
      if (node) return descend(node, keys, target)
      return
    }
    if (n.type === 'MemberExpression') {
      const path = pathOf(n)
      if (path) return descend({ type: 'Identifier', name: path.name }, [...path.keys, ...keys])
      return
    }
    if (keys.length) {
      const [key, ...rest] = keys
      if (
        n.type === 'ArrayExpression' &&
        /^(?:0|[1-9]\d*)$/.test(key) &&
        !n.elements.some((e) => e?.type === 'SpreadElement')
      ) {
        const value = n.elements[Number(key)]
        if (value) return descend(value, rest)
      }
      const value = properties(n)?.get(key)
      if (value) return descend(value, rest)
      return
    }
    if (n.type === 'StringLiteral') {
      const url = n.value
      if (!raster.test(url) || !/^\/(?!\/)/.test(url) || /[?#\\\0"'<>]/.test(url) || url.includes('..'))
        return
      dependencyRead()
      const asset = await resolveAsset(ctx.config, url, id, resolver)
      if (asset?.public) return { key: url, imported: false }
      return
    }
    if (n.type === 'ArrayExpression' || n.type === 'ObjectExpression') return { unit, node: n }
  }
  return resolve
}

// A collection can be passed, unchanged, to a component that owns
// the loop. Keep the literal references (and their original module) in
// this build only. No application object or component signature is edited.
const collections = new WeakMap<Context, Map<string, Map<string, Ref[]>>>()
async function rememberCollection(
  ctx: Context,
  id: string,
  resolver: Resolver,
  call: ComponentCall,
  name: string,
  ref: Ref,
) {
  if (!call.source || call.symbol || !local.test(call.source) || !/^[$\w]+$/.test(name)) return
  const child = await resolver(call.source, id)
  if (
    !child ||
    !inside(ctx.config.root, child) ||
    !/\.(?:[jt]sx|vue)$/.test(child) ||
    /\/(?:node_modules|\.git)\//.test(slash(child))
  )
    return
  let table = collections.get(ctx)
  if (!table) collections.set(ctx, (table = new Map()))
  if (table.size >= 256 && !table.has(child)) return
  const slots = table.get(child) ?? new Map<string, Ref[]>()
  const refs = slots.get(name) ?? []
  if (refs.length < 32 && !refs.some((r) => r.node === ref.node)) refs.push(ref)
  slots.set(name, refs)
  table.set(child, slots)
}

// Return the path from a destructuring pattern to a single binding.
// Skip computed fields, rest and defaults rather than guessing their values.
function bindingPath(pattern: Node, name: string, depth = 0): string[] | undefined {
  if (depth > 5) return
  if (pattern.type === 'Identifier') return pattern.name === name ? [] : undefined
  if (pattern.type !== 'ObjectPattern') return
  for (const [key, value] of properties(pattern) ?? []) {
    const tail = bindingPath(value, name, depth + 1)
    if (tail) return [key, ...tail]
  }
}
function loopTarget(loop: Loop, current: Unit, name: string, keys: string[]) {
  let source = unwrap(loop.source)
  let pattern = loop.pattern
  let record = false
  if (source.type === 'CallExpression') {
    const callee = source.callee
    if (
      !current.intrinsicObject ||
      callee.type !== 'MemberExpression' ||
      callee.computed ||
      callee.object.type !== 'Identifier' ||
      callee.object.name !== 'Object' ||
      callee.property.type !== 'Identifier' ||
      !['values', 'entries'].includes(callee.property.name) ||
      source.arguments.length !== 1 ||
      source.arguments[0].type === 'SpreadElement'
    )
      return
    if (callee.property.name === 'entries') {
      if (pattern.type === 'Identifier') {
        if (pattern.name !== name || keys[0] !== '1') return
        return { source: unwrap(source.arguments[0]), keys: keys.slice(1), record: true }
      }
      if (pattern.type !== 'ArrayPattern' || !pattern.elements[1] || pattern.elements.length > 2) return
      pattern = pattern.elements[1]
    }
    record = true
    source = unwrap(source.arguments[0])
  }
  const path = bindingPath(pattern, name)
  if (path) return { source, keys: [...path, ...keys], record }
}

function collectionProp(file: File, vue: boolean, source: Node, site: Site) {
  const path = pathOf(source)
  if (!path) return
  for (const declaration of file.program.body) {
    if (vue && declaration.type === 'VariableDeclaration') {
      for (const item of declaration.declarations) {
        if (
          item.init?.type !== 'CallExpression' ||
          item.init.callee.type !== 'Identifier' ||
          item.init.callee.name !== 'defineProps'
        )
          continue
        const keys = bindingPath(item.id, path.name)
        if (keys) return [...keys, ...path.keys]
      }
    }
    if (
      vue &&
      declaration.type === 'ExpressionStatement' &&
      declaration.expression.type === 'CallExpression' &&
      declaration.expression.callee.type === 'Identifier' &&
      declaration.expression.callee.name === 'defineProps'
    )
      return [path.name, ...path.keys]
    if (!vue && declaration.type === 'ExportDefaultDeclaration') {
      let fn: Node = declaration.declaration
      if (fn.type === 'Identifier') {
        const key = fn.name
        const local = file.program.body.find(
          (n) =>
            n.type === 'VariableDeclaration' &&
            n.kind === 'const' &&
            n.declarations.some((d) => d.id.type === 'Identifier' && d.id.name === key),
        )
        const init =
          local?.type === 'VariableDeclaration' &&
          local.declarations.find((d) => d.id.type === 'Identifier' && d.id.name === key)?.init
        if (init) fn = init
      }
      if (
        !isFunction(fn) ||
        !fn.params[0] ||
        site.elementStart == null ||
        site.elementStart < fn.start! ||
        site.elementStart >= fn.end!
      )
        return
      const keys = bindingPath(fn.params[0], path.name)
      if (keys) return [...keys, ...path.keys]
    }
  }
}

function rowsOf(ref: Ref, record: boolean, vue: boolean, spread: boolean) {
  const { unit, node } = ref
  if (node.type === 'ArrayExpression') {
    if (node.elements.length > 128 || (spread && node.elements.some((n) => !n || n.type === 'SpreadElement')))
      return []
    return node.elements.flatMap((n) => (n && n.type !== 'SpreadElement' ? [{ unit, node: n }] : []))
  }
  if (!record && !vue) return []
  const fields = properties(node)
  if (!fields || fields.size > 128) return []
  return [...fields.values()].map((node) => ({ unit, node }))
}

type Target = { attrs: Attr[]; call?: ComponentCall; site?: Site; scriptEnd?: number }
type Job = { target: Target; attr: Attr; expr: Node; text: string; loop?: Loop; spread?: boolean }
function jsxJobs(file: File, code: string, sites: Site[], components: boolean) {
  const jobs: Job[] = [],
    imports = bindings([file])
  const parents = new Map<Node, Loop | null>(),
    guard = new Set<Node>()
  const native = new Map(sites.map((s) => [s.elementStart, s]))
  traverseFast(file, (n) => {
    if (
      n.type === 'JSXElement' &&
      n.openingElement.name.type === 'JSXIdentifier' &&
      n.openingElement.name.name === 'picture'
    )
      traverseFast(n, (c) => {
        if (c.type === 'JSXOpeningElement') guard.add(c)
      })
    if (
      n.type !== 'CallExpression' ||
      n.callee.type !== 'MemberExpression' ||
      n.callee.computed ||
      n.callee.property.type !== 'Identifier' ||
      n.callee.property.name !== 'map'
    )
      return
    const fn = n.arguments[0]
    if ((fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression') || !fn.params[0]) return
    const loop: Loop = { pattern: fn.params[0], source: n.callee.object, kind: 'map' }
    traverseFast(fn.body, (c) => {
      if (c.type === 'JSXOpeningElement') parents.set(c, parents.has(c) ? null : loop)
    })
  })
  traverseFast(file, (n) => {
    if (n.type !== 'JSXOpeningElement' || n.name.type !== 'JSXIdentifier' || guard.has(n)) return
    const tag = n.name.name,
      site = native.get(n.start!)
    const loop = parents.get(n)
    if (loop === null || site?.protected || (!site && (!components || !/^[A-Z]/.test(tag)))) return
    const ref = imports.get(tag)
    const attrs =
      site?.attrs ??
      n.attributes.flatMap((a) => (a.type === 'JSXAttribute' ? [jsxAttr(a, imports, true)] : []))
    const spread = n.attributes.filter((a) => a.type === 'JSXSpreadAttribute')
    if (spread.length && (!loop || site || spread.length !== 1 || attrs.some((a) => a.name !== 'key'))) return
    const target: Target = {
      attrs,
      site,
      call: site ? undefined : { tag, source: ref?.value, symbol: ref?.symbol, attrs },
    }
    for (const a of n.attributes) {
      if (a.type === 'JSXSpreadAttribute') {
        if (a.argument.type === 'Identifier')
          jobs.push({
            target,
            attr: { start: a.start!, end: a.end!, name: '' },
            expr: a.argument,
            text: a.argument.name,
            loop,
            spread: true,
          })
        continue
      }
      if (a.name.type !== 'JSXIdentifier' || a.value?.type !== 'JSXExpressionContainer') continue
      const attr = attrs.find((x) => x.start === a.start)
      const expr = a.value.expression
      if (
        !attr ||
        (!attr.dynamic && !(attr.imported && !site && !loop && attr.value && !raster.test(attr.value))) ||
        (site && attr.name !== 'src') ||
        (!site && ['key', 'ref', 'children', 'style', 'className'].includes(attr.name))
      )
        continue
      if (pathOf(expr)) jobs.push({ target, attr, expr, text: code.slice(expr.start!, expr.end!), loop })
    }
  })
  return jobs
}
function vueJobs(code: string, id: string, sites: Site[], components: boolean) {
  const { NodeTypes, ElementTypes } = vueDom()
  const { descriptor } = sfc(code, { filename: id, sourceMap: false })
  const script = descriptor.scriptSetup,
    block = descriptor.template
  if (
    !script ||
    script.src ||
    descriptor.script ||
    !block ||
    block.src ||
    (block.lang && block.lang !== 'html')
  )
    return
  const file = setupProgram(script)
  const imports = bindings([file]),
    jobs: Job[] = []
  const offset = block.loc.start.offset,
    scriptEnd = script.loc.end.offset
  const native = new Map(
    sites.flatMap((s) => s.attrs.filter((a) => a.name === 'src').map((a) => [a.start, s] as const)),
  )
  function visit(n: TemplateChildNode, loop?: Loop, container?: string) {
    if (n.type !== NodeTypes.ELEMENT || n.tag === 'picture') return
    for (const p of n.props)
      if (p.type === NodeTypes.DIRECTIVE) {
        if (p.name === 'slot') return
        if (p.name === 'for') {
          const parts = p.forParseResult
          if (loop || !parts?.value) return
          const fn = expression('(' + parts.value.loc.source + ')=>0')
          const source = expression(parts.source.loc.source)
          if (fn?.type !== 'ArrowFunctionExpression' || !fn.params[0] || !source) return
          loop = { source, pattern: fn.params[0], kind: 'v-for' }
        }
      }
    const component = n.tagType === ElementTypes.COMPONENT
    const ref = imports.get(n.tag) ?? imports.get(pascal(n.tag))
    if (n.tag === 'img' || (component && components && ref?.value && !ref.symbol)) {
      const attrs: Attr[] = []
      const found: Job[] = []
      const target: Target = {
        attrs,
        scriptEnd,
        call: component ? { tag: n.tag, source: ref?.value, attrs, scriptEnd, container } : undefined,
      }
      let unsafe = false
      for (const p of n.props) {
        const range = { start: offset + p.loc.start.offset, end: offset + p.loc.end.offset }
        if (p.type === NodeTypes.ATTRIBUTE) {
          attrs.push({ ...range, name: p.name, value: p.value?.content })
          continue
        }
        if (p.name !== 'bind') continue
        const name = p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.isStatic ? p.arg.content : ''
        const text = p.exp?.loc.source.trim() ?? name
        const attr = { ...range, name, dynamic: true }
        const spread = !p.arg
        if (p.modifiers.length || (!name && !(spread && component && loop))) {
          unsafe = true
          break
        }
        if (!spread) attrs.push(attr)
        if ((!component && name !== 'src') || (component && ['class', 'style', 'key', 'ref'].includes(name)))
          continue
        const expr = expression(text)
        if (!expr || !pathOf(expr)) continue
        if (!component) {
          const site = native.get(range.start)
          if (!site || site.protected || !site.attrs.find((a) => a.start === range.start)?.dynamic) continue
          target.site = site
          target.attrs = site.attrs
        }
        found.push({ target, attr, expr, text, loop, spread })
      }
      if (
        !unsafe &&
        (!found.some((j) => j.spread) || (found.length === 1 && attrs.every((a) => a.name === 'key')))
      )
        jobs.push(...found)
    }
    for (const child of n.children) visit(child, loop, component ? ref?.value : undefined)
  }
  for (const child of templateTree(block).children) visit(child)
  return { file, jobs }
}

// The template expression remains the source of truth at runtime. Static
// candidates only provide a URL-keyed set of optional replacements.
export async function dataSources(
  ctx: Context,
  id: string,
  code: string,
  sites: Site[],
  calls: ComponentCall[] | undefined,
  ast: File | undefined,
  resolver: Resolver,
  prepass = false,
) {
  if (code.length > 512 * 1024) return
  // JSX collection sources must be expression containers. Static strings
  // have already been collected by the normal image / component pass.
  if (ast && !/(?:=\s*\{|\{\s*\.\.\.)/.test(code) && !code.includes('/*')) return
  try {
    const parsed = ast
      ? { file: ast, jobs: jsxJobs(ast, code, sites, !!calls) }
      : vueJobs(code, id, sites, !!calls)
    if (!parsed?.jobs.length) return 'no-jobs'
    const current = unit(parsed.file, id)
    // Only the component prepass can reuse a negative result. An import,
    // public file or collection can change while this module stays identical.
    let localOnly = prepass
    const resolve = reader(ctx, id, resolver, () => {
      localOnly = false
    })
    const replaced = new Set<Site>()
    const expanded: Site[] = []
    for (const job of parsed.jobs) {
      const { target, attr, expr, loop, text, spread } = job
      const { site, call, scriptEnd } = target
      if (
        (site && prepass) ||
        (!site && (!call || !calls)) ||
        target.attrs.some((a) => protectedKey.test(a.name) && !(site && a.name.startsWith('no-assetta')))
      )
        continue
      const path = pathOf(expr)
      if (
        !path ||
        (!loop && !path.keys.length && !current.locals.has(path.name) && !current.imports.has(path.name))
      )
        continue
      let entries: Ref[] = []
      let keys = path.keys
      const scoped = loop && Object.hasOwn(getBindingIdentifiers(loop.pattern), path.name)
      if (scoped && loop) {
        const target = loopTarget(loop, current, path.name, keys)
        if (!target) continue
        keys = target.keys
        const direct = await resolve({ unit: current, node: target.source }, []).catch(() => undefined)
        if (direct && 'node' in direct) {
          entries = rowsOf(direct, target.record, !ast, !!spread)
        } else if (site && !prepass && ctx.options.componentResponsive) {
          const prop = collectionProp(parsed.file, !ast, target.source, site)
          if (!prop?.length) continue
          for (const source of collections.get(ctx)?.get(id)?.get(prop[0]) ?? []) {
            const result = await resolve(source, prop.slice(1)).catch(() => undefined)
            if (!result || !('node' in result)) continue
            entries.push(...rowsOf(result, target.record, !ast, false))
            if (entries.length > 128) break
          }
          if (entries.length > 128) continue
        }
        if (!entries.length) continue
      } else entries = [{ unit: current, node: { type: 'Identifier', name: path.name } }]
      let name = attr.name
      if (spread) {
        if (!scoped || !loop || keys.length || expr.type !== 'Identifier' || !entries.length) continue
        const objects = entries.map((e) => properties(unwrap(e.node)))
        if (
          objects.some(
            (o) =>
              !o || [...o.keys()].some((k) => protectedKey.test(k) || ['key', 'ref', 'children'].includes(k)),
          )
        )
          continue
        const imageKeys = [...objects[0]!.keys()].filter((k) => imageField.test(k))
        if (imageKeys.length !== 1 || objects.some((o) => !o!.has(imageKeys[0]))) continue
        name = imageKeys[0]
        keys = [name]
      }
      const unique = new Map<string, Item>()
      let member: string | undefined
      let conflict = false
      for (const entry of entries) {
        let value = await resolve(entry, keys).catch(() => undefined)
        if (!value) continue
        if ('node' in value && call && !spread) {
          if (prepass && !loop && ctx.options.componentResponsive) {
            localOnly = false
            await rememberCollection(ctx, id, resolver, call, attr.name, value).catch(() => undefined)
          }
          const fields = properties(value.node)
          if (!fields || [...fields.keys()].some((k) => protectedKey.test(k))) continue
          const images = [...fields.keys()].filter((k) => imageField.test(k))
          if (images.length !== 1) continue
          if (member ? member !== images[0] : !!unique.size) {
            conflict = true
            break
          }
          member = images[0]
          value = await resolve(value, [member]).catch(() => undefined)
        } else if (member) {
          conflict = true
          break
        }
        if (value && 'key' in value) unique.set(value.key, value)
      }
      if (conflict || (!scoped && !path.keys.length && current.imports.has(path.name) && !member)) continue
      if (!unique.size) continue
      for (const { key, imported } of unique.values()) {
        const candidate: Attr = {
          ...attr,
          name,
          value: key,
          imported,
          dynamic: false,
          data: {
            member,
            kind: scoped && loop ? loop.kind : 'object',
            expression: text,
            spread: spread ? name : undefined,
            scriptEnd,
            key,
          },
        }
        const attrs = spread
          ? [...target.attrs, candidate]
          : target.attrs.map((a) => (a.start === attr.start ? candidate : a))
        if (site) {
          replaced.add(site)
          expanded.push({ ...site, attrs })
        } else if (call && calls)
          calls.push({ ...call, attrs: attrs.map((a) => (a === candidate ? a : { ...a, value: undefined })) })
      }
    }
    if (localOnly && calls && !calls.length) return 'no-jobs'
    if (replaced.size) {
      const next = sites.filter((s) => !replaced.has(s))
      sites.length = 0
      sites.push(...next, ...expanded)
    }
  } catch {
    /* Unsupported templates and unresolved dependencies retain their original data. */
  }
}
