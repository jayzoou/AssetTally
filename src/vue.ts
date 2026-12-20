import type { SFCTemplateBlock } from '@vue/compiler-sfc'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { basename, dirname, join, isAbsolute } from 'node:path'

// Keep synchronous AST visitors synchronous. Only a Vue input should pay
// the cost of loading the SFC compiler and its transitive dependencies.
const load = createRequire(import.meta.url)
let compiler: typeof import('@vue/compiler-sfc') | undefined
let dom: typeof import('@vue/compiler-dom') | undefined
export const parseSfc: typeof import('@vue/compiler-sfc').parse = (source, options) =>
  (compiler ??= load('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')).parse(source, options)
export function vueDom(): typeof import('@vue/compiler-dom') {
  return (dom ??= load('@vue/compiler-dom') as typeof import('@vue/compiler-dom'))
}

const matchingDom = new WeakSet<object>()
// In a workspace the Vue plugin can have a second copy of both
// compilers. Reuse only an already-loaded, matching pair for this SFC.
// Never import a compiler from application code or cache it globally.
export function loadedVue(id: string) {
  if (dom || !isAbsolute(id)) return
  try {
    const local = createRequire(id)
    const entry = local.resolve('@vue/compiler-dom')
    const d = local.cache[entry]
    const s = local.cache[local.resolve('@vue/compiler-sfc')]
    if (!d?.loaded || !s?.loaded || basename(entry) !== 'index.js') return
    const api = d.exports as typeof import('@vue/compiler-dom')
    const sfc = s.exports as typeof import('@vue/compiler-sfc')
    if (
      typeof api.parse !== 'function' ||
      !api.NodeTypes ||
      !api.ElementTypes ||
      typeof sfc.parse !== 'function' ||
      sfc.version !== load('@vue/compiler-sfc/package.json').version
    )
      return
    if (!matchingDom.has(d)) {
      const pkg = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8'))
      if (pkg.name !== '@vue/compiler-dom' || pkg.version !== load('@vue/compiler-dom/package.json').version)
        return
      matchingDom.add(d)
    }
    return { dom: api, parse: sfc.parse }
  } catch {
    return
  }
}

// Read-only visitors share a tree only for the same parser descriptor.
// Weak keys let the SFC compiler evict its entries without pinning sources.
const templates = new WeakMap<SFCTemplateBlock, import('@vue/compiler-dom').RootNode>()
export function templateTree(block: SFCTemplateBlock, api = vueDom()) {
  let tree = templates.get(block)
  if (!tree) {
    tree = api.parse(block.content, { comments: true })
    templates.set(block, tree)
  }
  return tree
}
