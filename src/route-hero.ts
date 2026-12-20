import type { File, Node } from '@babel/types'
import { relative } from 'node:path'
import { program, setupProgram, type ComponentCall, type Site } from './sources.js'
import { parseSfc, templateTree } from './vue.js'
import { inside, slash, type Context, type Resolver } from './transform.js'
import type { Hop } from './components.js'
import type { Result } from './images.js'

// A router's eager imports alone say nothing about which view gets mounted.
// Follow only a literal root record in a single history router.
function fields(node?: Node | null) {
  if (node?.type !== 'ObjectExpression') return
  const values = new Map<string, Node>()
  for (const p of node.properties) {
    if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier' || values.has(p.key.name))
      return
    values.set(p.key.name, p.value)
  }
  return values
}
function imported(file: File, name: string) {
  for (const stmt of file.program.body)
    if (
      stmt.type === 'ImportDeclaration' &&
      stmt.importKind !== 'type' &&
      stmt.specifiers.some((s) => s.type === 'ImportDefaultSpecifier' && s.local.name === name)
    )
      return stmt.source.value
}
export async function rootView(code: string, id: string, resolver: Resolver) {
  const file = program(code, id.endsWith('.ts'), false)
  const names = new Set<string>()
  const calls = []
  for (const stmt of file.program.body) {
    if (stmt.type === 'ImportDeclaration' && stmt.source.value === 'vue-router') {
      for (const n of stmt.specifiers)
        if (
          n.type === 'ImportSpecifier' &&
          n.imported.type === 'Identifier' &&
          n.local.name === n.imported.name
        )
          names.add(n.local.name)
    }
    if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const')
      for (const { init } of stmt.declarations)
        if (
          init?.type === 'CallExpression' &&
          init.callee.type === 'Identifier' &&
          init.callee.name === 'createRouter'
        )
          calls.push(init)
  }
  if (
    calls.length !== 1 ||
    !names.has('createRouter') ||
    !names.has('createWebHistory') ||
    /\b(?:beforeEach|addRoute|removeRoute|beforeResolve)\b/.test(code)
  )
    return
  const opts = fields(calls[0].arguments[0])
  const history = opts?.get('history'),
    routes = opts?.get('routes')
  if (
    history?.type !== 'CallExpression' ||
    history.callee.type !== 'Identifier' ||
    history.callee.name !== 'createWebHistory' ||
    !/^createWebHistory\(\s*import\.meta\.env\.BASE_URL\s*\)$/.test(
      code.slice(history.start!, history.end!),
    ) ||
    routes?.type !== 'ArrayExpression'
  )
    return
  let view: string | undefined
  for (const node of routes.elements) {
    const r = fields(node),
      path = r?.get('path')
    if (!r || path?.type !== 'StringLiteral' || r.has('alias') || r.has('children')) return
    if (path.value !== '/') continue
    const component = r.get('component')
    if (view || component?.type !== 'Identifier' || r.has('redirect') || r.has('beforeEnter')) return
    view = component.name
  }
  const spec = view && imported(file, view)
  if (spec?.endsWith('.vue')) return resolver(spec, id)
}

// Accept the first, unconditional hero or a static ordered section list
// whose first item directly references an imported hero component.
export async function firstHero(code: string, id: string, resolver: Resolver) {
  const { scriptSetup, template } = parseSfc(code, { filename: id, sourceMap: false }).descriptor
  if (!scriptSetup || !template) return
  const file = setupProgram(scriptSetup)
  const root = templateTree(template).children.find((n) => n.type === 1)
  if (!root || root.props.some((p) => p.type === 7 && p.name !== 'bind')) return
  const hero = /^(?:Hero|Masthead)(?:Section|Banner|Header)?$/
  let name = root.tag
  if (!hero.test(name)) {
    const binding = root.props.find(
      (p) =>
        p.type === 7 &&
        p.name === 'bind' &&
        p.arg?.type === 4 &&
        p.arg.isStatic &&
        p.arg.content === 'sections',
    )
    if (binding?.type !== 7 || binding.exp?.type !== 4) return
    const variable = binding.exp.content.trim()
    for (const stmt of file.program.body) {
      if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') continue
      for (const { id: key, init } of stmt.declarations) {
        if (key.type !== 'Identifier' || key.name !== variable || init?.type !== 'ArrayExpression') continue
        const first = init.elements[0]
        if (first?.type !== 'NewExpression') return
        const [label, component] = first.arguments
        if (label?.type === 'StringLiteral' && label.value === 'hero' && component?.type === 'Identifier')
          name = component.name
      }
    }
  }
  const spec = hero.test(name) && imported(file, name)
  if (spec && spec.endsWith('.vue')) return resolver(spec, id)
}

export function gatedImage(code: string, call: ComponentCall, chain: Hop[]) {
  if (!chain.length || !call.scriptEnd) return false
  const { template } = parseSfc(code, { sourceMap: false }).descriptor
  if (!template) return false
  const roots = templateTree(template).children.filter((n) => n.type === 1)
  if (roots.length !== 1 || roots[0].tag !== call.tag) return false
  const managed =
    /\b(?:no-assetta(?:ll|ii)y|fetchpriority|decoding|loading|crossorigin|referrerpolicy|srcset|v-if|v-for|hidden|invisible)\b/i
  if (managed.test(template.content) || /\bv-show\b|<(?:img|picture)\b/i.test(template.content)) return false
  // A shared leaf can have a conditional spinner. The actual img must
  // be a single load gate, not a lazy list, source set or picture.
  if (chain.slice(0, -1).some(({ port }) => /\bv-(?:if|show|for)\b/.test(port.source.slice(0, port.offset))))
    return false
  for (const { port } of chain) {
    if (
      port.attrs.some((a) =>
        /^(?:loading|decoding|fetchpriority|referrerpolicy|crossorigin|hidden)$/i.test(a.name),
      )
    )
      return false
  }
  const leaf = chain.at(-1)!.port.source
  const tags = leaf.match(/<img\b[^>]*>/gi)
  return (
    tags?.length === 1 &&
    /\bv-show=/.test(tags[0]) &&
    /@load=/.test(tags[0]) &&
    !managed.test(tags[0]) &&
    !/<picture\b|\bv-for=/.test(leaf)
  )
}

export function smallHero(result: Result) {
  return (
    result.full &&
    result.full.bytes <= 32768 &&
    !result.variants?.length &&
    result.width &&
    result.height &&
    result.width >= 256 &&
    result.height >= 200 &&
    result.width * result.height <= 262144
  )
}

export function decodeModule(ctx: Context, id: string, site: Site, result: Result, source: string) {
  const c = ctx.critical
  const image = result.full
  if (
    !ctx.runtime ||
    c.rootHero !== id ||
    c.gated?.source !== source ||
    c.gated.offset !== site.attrs[0].start ||
    !image ||
    !smallHero(result) ||
    !inside(ctx.config.root, image.path)
  )
    return
  const url = '/' + slash(relative(ctx.config.root, image.path))
  if (/[\s,?#"'<>]/.test(url)) return
  const key = 'virtual:assettally/urls/root-hero'
  const base = JSON.stringify(ctx.config.base)
  // A detached Image can fetch twice in WebKit when caching is disabled.
  // Preload once after entry transfer, then decode on the mounted img.
  ctx.runtime.modules.set(
    key,
    `import url from ${JSON.stringify(url + '?no-inline')};
if(typeof window!=="undefined"&&window.location.pathname===${base}&&!window.location.hash&&!window.navigator?.connection?.saveData){
 try{const l=document.createElement("link");l.rel="preload";l.as="image";l.fetchPriority="high";l.href=url;document.head.append(l)}catch{}
}
export default url;`,
  )
  return key
}
