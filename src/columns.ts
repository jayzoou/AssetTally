import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Node, JSXElement, File } from '@babel/types'
import { bindings, jsxElements, program } from './sources.js'
import { inside, slash, type Resolver } from './transform.js'

function field(obj: Node | undefined, key: string) {
  if (
    obj?.type !== 'ObjectExpression' ||
    obj.properties.some((p) => p.type !== 'ObjectProperty' || p.computed)
  )
    return
  const matches = obj.properties.filter(
    (p) =>
      p.type === 'ObjectProperty' &&
      (p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : '') === key,
  )
  const p = matches[0]
  return matches.length === 1 && p.type === 'ObjectProperty' ? p.value : undefined
}

// Read literal Tailwind v3 breakpoints only. Never import a user's config.
export async function screens(root: string) {
  const map = new Map<string, string>()
  for (const ext of ['js', 'cjs', 'mjs', 'ts']) {
    let path
    try {
      path = await realpath(join(root, 'tailwind.config.' + ext))
    } catch {
      continue
    }
    if (!inside(root, path) || (await stat(path)).size > 131072) return map
    try {
      const file = program(await readFile(path, 'utf8'), ext === 'ts', false)
      for (const stmt of file.program.body) {
        const node = stmt.type === 'ExpressionStatement' ? stmt.expression : undefined
        const config =
          stmt.type === 'ExportDefaultDeclaration'
            ? stmt.declaration
            : node?.type === 'AssignmentExpression' &&
                node.left.type === 'MemberExpression' &&
                node.left.object.type === 'Identifier' &&
                node.left.object.name === 'module' &&
                node.left.property.type === 'Identifier' &&
                node.left.property.name === 'exports'
              ? node.right
              : undefined
        const list = field(field(config, 'theme'), 'screens')
        if (list?.type !== 'ObjectExpression') continue
        for (const p of list.properties) {
          if (p.type !== 'ObjectProperty' || p.computed) return new Map<string, string>()
          const key =
            p.key.type === 'Identifier'
              ? p.key.name
              : p.key.type === 'StringLiteral'
                ? p.key.value
                : undefined
          if (key && p.value.type === 'StringLiteral' && /^\d+px$/.test(p.value.value))
            map.set(key, p.value.value)
        }
      }
    } catch {
      /* unsupported syntax leaves the viewport bound intact */
    }
    break
  }
  return map
}

function literals(file: File) {
  const constants = new Map<string, Node>()
  const exported = new Map<string, string>()
  for (const stmt of file.program.body) {
    if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration.type === 'Identifier')
      exported.set('default', stmt.declaration.name)
    if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration.type === 'ObjectExpression') {
      constants.set('default', stmt.declaration)
      exported.set('default', 'default')
    }
    const d = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (d?.type !== 'VariableDeclaration' || d.kind !== 'const') continue
    for (const v of d.declarations)
      if (v.id.type === 'Identifier' && v.init) {
        constants.set(v.id.name, v.init)
        if (stmt.type === 'ExportNamedDeclaration') exported.set(v.id.name, v.id.name)
      }
  }
  const members = (node: Node, depth = 0): string | undefined => {
    if (depth > 4) return
    if (node.type === 'StringLiteral') return node.value
    if (node.type === 'TemplateLiteral') {
      let value = node.quasis[0].value.cooked ?? ''
      for (const [i, expr] of node.expressions.entries()) {
        const part = members(expr, depth + 1)
        if (part === undefined) return
        value += part + (node.quasis[i + 1].value.cooked ?? '')
        if (value.length > 4096) return
      }
      return value
    }
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.object.type === 'Identifier' &&
      node.property.type === 'Identifier'
    ) {
      const value = field(constants.get(node.object.name), node.property.name)
      if (value) return members(value, depth + 1)
    }
  }
  return (name: string, key: string) => {
    const value = field(constants.get(exported.get(name) ?? ''), key)
    if (value) return members(value)
  }
}

function elements(n: JSXElement) {
  const children: JSXElement[] = []
  for (const c of n.children) {
    if (
      (c.type === 'JSXText' && !c.value.trim()) ||
      (c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression')
    )
      continue
    if (
      c.type !== 'JSXElement' ||
      c.openingElement.name.type !== 'JSXIdentifier' ||
      !/^(div|aside|section|article|figure)$/.test(c.openingElement.name.name)
    )
      return
    children.push(c)
  }
  if (children.length >= 2 && children.length <= 5) return children
}
function classNode(n: JSXElement) {
  const attrs = n.openingElement.attributes
  if (attrs.some((a) => a.type === 'JSXSpreadAttribute' || a.name.name === 'style')) return
  const names = attrs.filter((a) => a.type === 'JSXAttribute' && a.name.name === 'className')
  const a = names[0]
  if (names.length === 1 && a.type === 'JSXAttribute')
    return a.value?.type === 'JSXExpressionContainer' ? a.value.expression : a.value
}

// Only two explicit flex-1 siblings, with a known column -> row breakpoint.
// This is a sizing estimate, not an attempt to interpret arbitrary JSX.
export async function columnBreakpoints(
  file: File,
  root: string,
  id: string,
  resolver: Resolver,
  points: Map<string, string>,
) {
  const result = new Map<number, number>()
  const classes = classReader(file, root, id, resolver)
  return findColumns(file, points, result, classes)
}
function classReader(file: File, root: string, id: string, resolver: Resolver) {
  const imports = bindings([file])
  const modules = new Map<string, ReturnType<typeof literals>>()
  const classes = async (n: Node): Promise<string | undefined> => {
    if (n.type === 'StringLiteral') return n.value
    if (n.type === 'TemplateLiteral') {
      let text = n.quasis[0].value.cooked ?? ''
      for (const [i, expr] of n.expressions.entries()) {
        const part = await classes(expr)
        if (!part) return
        text += part + (n.quasis[i + 1].value.cooked ?? '')
      }
      return text
    }
    if (
      n.type !== 'MemberExpression' ||
      n.computed ||
      n.object.type !== 'Identifier' ||
      n.property.type !== 'Identifier'
    )
      return
    const imp = imports.get(n.object.name)
    if (!imp?.value?.startsWith('.')) return
    if (!modules.has(imp.value)) {
      const path = await resolver(imp.value, id)
      if (!path || !/\.[jt]s$/.test(path)) return
      const real = await realpath(path)
      if (!inside(root, real) || slash(real).includes('/node_modules/') || (await stat(real)).size > 131072)
        return
      modules.set(imp.value, literals(program(await readFile(real, 'utf8'), real.endsWith('.ts'), false)))
    }
    return modules.get(imp.value)?.(imp.symbol ?? 'default', n.property.name)
  }
  return classes
}

// Only connect one unambiguous JSX root to the caller's containing block.
export function defaultRoot(file: File) {
  const body = file.program.body
  const exp = body.find((n) => n.type === 'ExportDefaultDeclaration')
  if (!exp || exp.type !== 'ExportDefaultDeclaration') return
  let node: Node = exp.declaration
  if (node.type === 'Identifier') {
    const name = node.name
    const decl = body
      .flatMap((n) => (n.type === 'VariableDeclaration' && n.kind === 'const' ? n.declarations : []))
      .find((d) => d.id.type === 'Identifier' && d.id.name === name)
    if (!decl?.init) return
    node = decl.init
  }
  if (node.type !== 'ArrowFunctionExpression' && node.type !== 'FunctionDeclaration') return
  const result = node.body
  if (result.type === 'JSXElement') return result.start
  if (result.type === 'BlockStatement' && result.body.length === 1) {
    const stmt = result.body[0]
    if (stmt.type === 'ReturnStatement' && stmt.argument?.type === 'JSXElement') return stmt.argument.start
  }
}

export async function resolveClasses(
  file: File,
  root: string,
  id: string,
  resolver: Resolver,
  frames: Map<number, import('./sources.js').Frame>,
) {
  // Most layouts contain literal classes only. Avoid building a second
  // import table or walking the JSX tree when no binding needs resolution.
  let dynamic = false
  for (const frame of frames.values())
    if (frame.item.attrs.some((a) => a.name === 'className' && a.dynamic)) {
      dynamic = true
      break
    }
  if (!dynamic) return
  const classes = classReader(file, root, id, resolver)
  for (const n of jsxElements(file)) {
    const attr = frames.get(n.start!)?.item.attrs.find((a) => a.name === 'className' && a.dynamic)
    if (!attr) continue
    const value = classNode(n)
    if (!value) continue
    const text = await classes(value).catch(() => undefined)
    if (text) Object.assign(attr, { dynamic: false, value: text })
  }
}

async function findColumns(
  file: File,
  points: Map<string, string>,
  result: Map<number, number>,
  classes: ReturnType<typeof classReader>,
) {
  for (const n of jsxElements(file)) {
    const pair = elements(n)
    if (!pair) continue
    const images = pair.flatMap((c) =>
      c.children.filter(
        (i) =>
          i.type === 'JSXElement' &&
          i.openingElement.name.type === 'JSXIdentifier' &&
          i.openingElement.name.name === 'img',
      ),
    )
    if (!images.length) continue
    try {
      const groups = await Promise.all(
        [n, ...pair].map(async (e) => {
          const attr = classNode(e)
          return attr ? ((await classes(attr))?.split(/\s+/) ?? []) : []
        }),
      )
      const [container, ...children] = groups
      if (!container.includes('flex') || !container.some((c) => /^flex-col(-reverse)?$/.test(c))) continue
      if (container.some((c) => /flex-wrap|:flex-col|hidden/.test(c))) continue
      const rows = container.filter((c) => /^\w+:flex-row(?:-reverse)?$/.test(c))
      if (rows.length !== 1) continue
      const px = points.get(rows[0].split(':')[0])
      if (!px?.endsWith('px') || parseInt(px) < 640) continue
      // A mobile-only CTA sometimes follows the two columns.
      const active = pair.filter(
        (_, i) =>
          !children[i].some((c) => {
            const hidden = /^(\w+):hidden$/.exec(c)
            const at = hidden && points.get(hidden[1])
            return (
              at?.endsWith('px') &&
              parseInt(at) <= parseInt(px) &&
              !children[i].some((s) => /:(?:flex|block|inline|grid)/.test(s))
            )
          }),
      )
      if (
        active.length !== 2 ||
        active.some((e) => {
          const g = children[pair.indexOf(e)]
          return (
            !g.includes('flex-1') ||
            g.some((c) =>
              /(?:^|:)(?:hidden|absolute|fixed|(?:min-|max-)?w-|basis-|grow|shrink|flex-(?:none|auto|initial))/.test(
                c,
              ),
            )
          )
        })
      )
        continue
      for (const image of images)
        if (active.some((e) => e.children.includes(image))) result.set(image.start!, parseInt(px))
    } catch {
      /* dynamic class composition is deliberately not executed */
    }
  }
  return result
}
