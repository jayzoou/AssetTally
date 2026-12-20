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
export function inspectScript(source: string, file: string) {
  const imports = new Set<string>()
  const calls = new Set<string>()
  const scripts = [source]
  if (file.endsWith('.vue')) {
    const { descriptor } = parseSfc(source, { filename: file })
    scripts.length = 0
    for (const block of [descriptor.script, descriptor.scriptSetup])
      if (block) {
        if (block.src) imports.add(block.src)
        scripts.push(block.content)
      }
  }
  for (const code of scripts) {
    if (!/\b(?:import|export|require|hydrateRoot|hydrate|createSSRApp)\b/.test(code)) continue
    try {
      const tree = program(code, /\.(?:[cm]?tsx?|vue)$/.test(file), !file.endsWith('.ts'))
      const aliases = new Map<string, string>()
      const namespaces = new Set(['ReactDOM', 'Vue'])
      for (const node of tree.program.body) {
        if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
          imports.add(node.source.value)
          for (const spec of node.specifiers) {
            if (
              (spec.type === 'ImportNamespaceSpecifier' || spec.type === 'ImportDefaultSpecifier') &&
              /^(react-dom|vue)$/.test(node.source.value)
            )
              namespaces.add(spec.local.name)
            if (spec.type === 'ImportSpecifier' && spec.importKind !== 'type') {
              const name = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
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
      if (!possibleHydration.test(code) && !/(?:import|require)\s*\(/.test(code)) continue
      traverseFast(tree, (node) => {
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
    } catch {
      // A custom parser/loader may be required. A later moduleParsed hook
      // checks code introduced by other plugins before any output is written.
      if (possibleHydration.test(code)) calls.add('unparsed-script')
    }
  }
  return { imports, calls }
}

export async function hydrationGraph(
  root: string,
  inputs: string[],
  resolve: Resolver,
  inlineScripts: Map<string, string>,
) {
  const pending = new Map<string, string | undefined>(inlineScripts)
  for (const path of inputs) if (inside(root, path) && script.test(path)) pending.set(path, undefined)
  const evidence: string[] = []
  for (const [file, inline] of pending) {
    if (pending.size > 2048) return [...evidence, 'unresolved-graph-limit']
    const code = inline ?? (await readSmall(file, 'utf8').catch(() => ''))
    const { calls, imports } = inspectScript(code, file)
    for (const call of calls) evidence.push(slash(relative(root, file)) + '#' + call)
    for (const spec of imports) {
      if (
        /^(?:react(?:-dom)?|vue)(?:\/|$)|\.(?:s?css|less|json|png|jpe?g|svg|webp)$|[?&](?:url|raw)\b/.test(
          spec,
        )
      )
        continue
      const child = await resolve(spec, file).catch(() => undefined)
      if (child && script.test(child) && inside(root, child) && !slash(child).includes('/node_modules/'))
        pending.set(child, undefined)
    }
  }
  return evidence
}
