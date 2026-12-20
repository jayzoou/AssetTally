import { program, jsxFrames } from './sources.js'
import { parseSfc, vueDom } from './vue.js'
import { blocked, unsafe, deferred } from './schedule.js'
const primary = /^(?:Hero|Masthead|Banner)(?:Section|Widget)?$/
const intervening = /^(?:Features|Benefits|Services|Overview)(?:Section|Widget)?$/

// Follow a static, adjacent sequence of component siblings. A filename
// alone doesn't tell us where an image will be mounted.
export function lateImports(code: string, id: string) {
  if (code.length > 262144) return []
  try {
    const groups: string[][] = []
    const vue = id.endsWith('.vue')
    if (vue) {
      const { descriptor: d, errors } = parseSfc(code, { filename: id })
      if (errors.length || !d.template || d.template.lang || !d.scriptSetup) return []
      const { NodeTypes, parse } = vueDom()
      const walk = (node: import('@vue/compiler-dom').TemplateChildNode) => {
        if (
          node.type !== NodeTypes.ELEMENT ||
          !['main', 'div', 'section'].includes(node.tag) ||
          node.props.some(
            (a) =>
              a.type !== NodeTypes.ATTRIBUTE || a.name === 'style' || unsafe.test(a.value?.content ?? ''),
          )
        )
          return
        const items: string[] = []
        for (const child of node.children) {
          if (child.type === NodeTypes.COMMENT || (child.type === NodeTypes.TEXT && !child.content.trim()))
            continue
          items.push(
            child.type === NodeTypes.ELEMENT && !child.props.length && !child.children.length
              ? child.tag
              : '',
          )
          walk(child)
        }
        groups.push(items)
      }
      for (const root of parse(d.template.content).children) walk(root)
      code = d.scriptSetup.content
    }
    const ast = program(code, true, !vue)
    if (!vue)
      for (const f of jsxFrames(ast).values()) {
        if (f.variable || blocked(f.item) || !['main', 'div', 'section'].includes(f.item.tag)) continue
        groups.push(f.children.map((x) => (x.attrs.length || x.unsafe ? '' : x.tag)))
      }
    const counts = new Map<string, number>()
    for (const g of groups) for (const child of g) counts.set(child, (counts.get(child) ?? 0) + 1)
    const names = new Set<string>()
    for (const g of groups)
      for (let i = 2; i < g.length; i++) {
        if (
          primary.test(g[i - 2]) &&
          intervening.test(g[i - 1]) &&
          deferred.test(g[i]) &&
          counts.get(g[i]) === 1
        )
          names.add(g[i])
      }
    return ast.program.body.flatMap((n) =>
      n.type === 'ImportDeclaration' &&
      n.specifiers.length === 1 &&
      n.specifiers[0].type === 'ImportDefaultSpecifier' &&
      names.has(n.specifiers[0].local.name)
        ? [n.source.value]
        : [],
    )
  } catch {
    return []
  }
}
