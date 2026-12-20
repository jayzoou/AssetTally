import type { File, Node } from '@babel/types'
import type { Cell, Site } from './sources.js'

// For a list renderer the ordinary JSX frame stops at .map() or &&.
// Cross only native wrappers with static, non-expanding Tailwind classes.
// Count padding, never borders (which might be disabled by preflight).
function padding(classes: string) {
  let result = 0
  for (const token of classes.trim().split(/\s+/)) {
    const pad = /^p([xlr]?)-(\d+(?:\.\d+)?)$/.exec(token)
    if (pad) {
      if (result || +pad[2] > 16 || !+pad[2]) return
      result = +pad[2] * (pad[1] && pad[1] !== 'x' ? 0.25 : 0.5)
    } else if (
      !/^(?:w-full|size-full|flex|flex-col|items-center|gap-\d+|w-|m[bt]-\d+|font-\w+|text-[\w-]+(?:\/\d+)?|overflow-hidden|rounded(?:-\w+)?|cursor-\w+|transition-\w+|duration-\d+|(?:(?:hover|dark):)*border(?:-(?:l|[\w-]+|\[#[\da-fA-F]+\]))?)$/.test(
        token,
      )
    )
      return
  }
  return result
}

function nested(node: Node, start: number, tokens: Set<string>, depth = 0): number | undefined {
  if (depth > 12 || node.start! > start || node.end! <= start) return
  const next = (n: Node) => nested(n, start, tokens, depth + 1)
  if (node.type === 'JSXExpressionContainer') return next(node.expression)
  if (node.type === 'LogicalExpression' && node.operator === '&&') return next(node.right)
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'map' &&
    node.arguments[0]?.type === 'ArrowFunctionExpression'
  )
    return next(node.arguments[0].body)
  if (node.type !== 'JSXElement') return
  const { name, attributes, start: offset } = node.openingElement
  if (offset === start) return 0
  if (name.type !== 'JSXIdentifier' || !/^(?:div|ul|li|section)$/.test(name.name)) return
  let own = 0
  for (const a of attributes) {
    if (a.type !== 'JSXAttribute' || a.name.type !== 'JSXIdentifier') return
    if (a.name.name === 'key' || a.name.name === 'id') continue
    if (a.name.name !== 'className' || a.value?.type !== 'StringLiteral') return
    for (const c of a.value.value.split(/\s+/)) tokens.add(c)
    const px = padding(a.value.value)
    if (px === undefined || own) return
    own = px
  }
  const child = node.children.find((c) => c.start! <= start && c.end! > start)
  const rest = child && next(child)
  if (rest !== undefined) return own + rest
}

export function coverGutter(file: File, site: Site, parents: Set<Cell | null>) {
  if (
    !parents.size ||
    site.elementStart == null ||
    !site.attrs.some((a) => a.name === 'className' && a.value?.includes('object-cover'))
  )
    return
  const tokens = new Set<string>()
  let outside = Infinity
  for (const cell of parents) {
    if (!cell || cell.unsafe || cell.tag !== 'div' || cell.attrs.length !== 1) return
    const [attr] = cell.attrs
    if (attr.name !== 'className' || !attr.value || !/\bflex-col\b/.test(attr.value)) return
    for (const c of attr.value.split(/\s+/)) tokens.add(c)
    const value = padding(attr.value)
    if (!value) return
    outside = Math.min(outside, value)
  }
  const exp = file.program.body.find((n) => n.type === 'ExportDefaultDeclaration')
  if (exp?.type !== 'ExportDefaultDeclaration' || exp.declaration.type !== 'FunctionDeclaration') return
  const last = exp.declaration.body.body.at(-1)
  if (last?.type !== 'ReturnStatement' || !last.argument) return
  const inset = nested(last.argument, site.elementStart, tokens)
  if (inset !== undefined && outside + inset <= 8) return { rem: outside + inset, tokens }
}
