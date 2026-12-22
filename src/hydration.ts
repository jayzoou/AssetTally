import type { Interactions } from './interactions.js'
import { relative } from 'node:path'
import { readSmall } from './cache-files.js'
import { inside, slash, type Resolver } from './transform.js'
import { program } from './sources.js'
import { traverseFast } from './visitors.js'
import { parseSfc } from './vue.js'

const api = /^(?:hydrateRoot|createSSRApp|hydrate)$/
const script = /\.(?:[cm]?[jt]sx?|vue)$/i
const possibleHydration = /\b(?:hydrateRoot|createSSRApp|hydrate)\b/

// Inspect syntax before generating any candidate URLs. In particular, an import
// alone (and text in a tutorial) is not a hydration call.
type Link = { source: string; name: string }
export function inspectScript(source: string, file: string, interactions?: Interactions) {
  const exports = new Map<string, Link>()
  const stars: string[] = []
  const invoked: (Link & { document: number })[] = []
  interactions?.events(source)
  const imports = new Set<string>()
  const calls = new Set<string>()
  const scripts = [source]
  if (file.endsWith('.vue')) {
    const { descriptor } = parseSfc(source, { filename: file })
    for (const style of descriptor.styles) {
      if (style.src) imports.add(style.src)
      else interactions?.styles(style.content)
    }
    scripts.length = 0
    for (const block of [descriptor.script, descriptor.scriptSetup])
      if (block) {
        if (block.src) imports.add(block.src)
        scripts.push(block.content)
      }
  }
  for (const code of scripts) {
    interactions?.swaps?.inspect(file, code)
    const watch =
      interactions &&
      /(?:\bsrc\b|setAttribute|querySelector|getElementById|addEventListener|getComputedStyle|offsetTop)/.test(
        code,
      )
        ? interactions.visitor(file, code)
        : undefined
    if (!watch && !/\b(?:import|export|require|hydrateRoot|hydrate|createSSRApp)\b/.test(code)) continue
    try {
      const tree = program(code, /\.(?:[cm]?tsx?|vue)$/.test(file), !file.endsWith('.ts'))
      const bindings = new Map<string, Link>()
      const aliases = new Map<string, string>()
      const namespaces = new Set(['ReactDOM', 'Vue'])
      for (const node of tree.program.body) {
        if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
          imports.add(node.source.value)
          for (const spec of node.specifiers) {
            if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier')
              bindings.set(spec.local.name, {
                source: node.source.value,
                name: spec.type === 'ImportDefaultSpecifier' ? 'default' : '*',
              })
            if (
              (spec.type === 'ImportNamespaceSpecifier' || spec.type === 'ImportDefaultSpecifier') &&
              /^(react-dom|vue)$/.test(node.source.value)
            )
              namespaces.add(spec.local.name)
            if (spec.type === 'ImportSpecifier' && spec.importKind !== 'type') {
              const name = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
              bindings.set(spec.local.name, { source: node.source.value, name })
              if (api.test(name) && (name !== 'hydrate' || /^(react-dom|vue)$/.test(node.source.value)))
                aliases.set(spec.local.name, name)
            }
          }
        } else if (
          (node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') &&
          node.source &&
          node.exportKind !== 'type'
        )
          imports.add(node.source.value)
      }
      for (const node of tree.program.body) {
        if (node.type === 'ExportAllDeclaration' && node.exportKind !== 'type') stars.push(node.source.value)
        if (node.type === 'ExportDefaultDeclaration' && node.declaration.type === 'Identifier') {
          const target = bindings.get(node.declaration.name)
          if (target) exports.set('default', target)
        }
        if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') continue
        for (const spec of node.specifiers) {
          if (spec.type !== 'ExportSpecifier' || spec.exportKind === 'type') continue
          const link = node.source
            ? { source: node.source.value, name: spec.local.name }
            : bindings.get(spec.local.name)
          if (link)
            exports.set(spec.exported.type === 'Identifier' ? spec.exported.name : spec.exported.value, link)
        }
      }
      if (!watch && !bindings.size && !possibleHydration.test(code) && !/(?:import|require)\s*\(/.test(code))
        continue
      traverseFast(tree, (node) => {
        watch?.visit(node)
        if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return
        const fn = node.callee
        if (
          (fn.type === 'Import' || (fn.type === 'Identifier' && fn.name === 'require')) &&
          node.arguments[0]?.type === 'StringLiteral'
        )
          imports.add(node.arguments[0].value)
        const key =
          fn.type === 'Identifier'
            ? (aliases.get(fn.name) ?? fn.name)
            : fn.type === 'MemberExpression' || fn.type === 'OptionalMemberExpression'
              ? !fn.computed && fn.property.type === 'Identifier'
                ? fn.property.name
                : fn.property.type === 'StringLiteral'
                  ? fn.property.value
                  : ''
              : ''
        const link =
          fn.type === 'Identifier'
            ? bindings.get(fn.name)
            : (fn.type === 'MemberExpression' || fn.type === 'OptionalMemberExpression') &&
                fn.object.type === 'Identifier' &&
                bindings.get(fn.object.name)?.name === '*'
              ? { source: bindings.get(fn.object.name)!.source, name: key }
              : undefined
        if (link)
          invoked.push({
            ...link,
            document: node.arguments.findIndex((a) => a.type === 'Identifier' && a.name === 'document'),
          })
        // A store's hydrate() method is not a framework API.
        if (
          key === 'hydrate' &&
          !(fn.type === 'Identifier'
            ? aliases.has(fn.name)
            : (fn.type === 'MemberExpression' || fn.type === 'OptionalMemberExpression') &&
              fn.object.type === 'Identifier' &&
              namespaces.has(fn.object.name))
        )
          return
        if (api.test(key)) {
          const root = node.arguments[key === 'hydrate' ? 1 : 0]
          calls.add(key + (root?.type === 'Identifier' && root.name === 'document' ? ':document' : ''))
        }
      })
      watch?.finish()
    } catch {
      if (watch) interactions?.swaps?.invalidate()
      // A custom parser/loader may be required. A later moduleParsed hook
      // checks code introduced by other plugins before any output is written.
      if (possibleHydration.test(code)) calls.add('unparsed-script')
    }
  }
  return { imports, calls, invoked, exports, stars }
}

export async function hydrationGraph(
  root: string,
  inputs: string[],
  resolve: Resolver,
  inlineScripts: Map<string, string>,
  interactions?: Interactions,
) {
  const graph = new Map<string, ReturnType<typeof inspectScript> & { edges: Map<string, string> }>()
  const pending = new Map<string, string | undefined>(inlineScripts)
  for (const path of inputs)
    if (inside(root, path) && (script.test(path) || /\.(?:s?css|less)$/.test(path)))
      pending.set(path, undefined)
  const evidence: string[] = []
  for (const [file, inline] of pending) {
    if (graph.size >= 2048 && script.test(file)) return [...evidence, 'unresolved-graph-limit']
    const code = inline ?? (await readSmall(file, 'utf8').catch(() => ''))
    if (!script.test(file)) {
      interactions?.styles(code)
      continue
    }
    const info = inspectScript(code, file, interactions)
    const edges = new Map<string, string>()
    graph.set(file, { ...info, edges })
    const { calls, imports } = info
    for (const call of calls) evidence.push(slash(relative(root, file)) + '#' + call)
    for (const spec of imports) {
      if (/^(?:react(?:-dom)?|vue)(?:\/|$)|\.(?:json|png|jpe?g|svg|webp)$|[?&](?:url|raw)\b/.test(spec))
        continue
      const child = await resolve(spec, file).catch(() => undefined)
      if (
        child &&
        (script.test(child) || /\.(?:s?css|less)$/.test(child)) &&
        inside(root, child) &&
        !slash(child).includes('/node_modules/')
      ) {
        edges.set(spec, child)
        pending.set(child, undefined)
      }
    }
  }
  // Follow only imported bindings that are actually invoked. A barrel
  // exporting both createRoot and hydrateRoot is common in client apps.
  function trace(file: string, link: Link, seen: Set<string>): string | undefined {
    const { source, name } = link
    if (/^(?:react-dom(?:\/client)?|vue)$/.test(source)) return api.test(name) ? name : undefined
    const child = graph.get(file)?.edges.get(source)
    if (!child) return
    const key = child + '#' + name
    if (seen.has(key)) return
    seen.add(key)
    const info = graph.get(child)
    if (!info) return
    const next = info.exports.get(name)
    if (next) return trace(child, next, seen)
    if (name !== 'default')
      for (const source of info.stars) {
        const result = trace(child, { source, name }, seen)
        if (result) return result
      }
  }
  for (const [file, info] of graph)
    for (const ref of info.invoked) {
      const method = trace(file, ref, new Set())
      if (method)
        evidence.push(
          slash(relative(root, file)) +
            '#' +
            method +
            (ref.document === (method === 'hydrate' ? 1 : 0) ? ':document' : ''),
        )
    }
  return [...new Set(evidence)]
}
