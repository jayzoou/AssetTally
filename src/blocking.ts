import { readFile, realpath, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import MagicString from 'magic-string'
import { getBindingIdentifiers, traverseFast } from './visitors.js'
import type { File, Statement, Node } from '@babel/types'
import { bindings, program } from './sources.js'
import { parseSfc } from './vue.js'
import { inside, slash, type Context, type Resolver } from './transform.js'

type Read = { start: number; end: number; name: string; url: string; callee: string; call: string }
const path = /^\/[\w-]+(?:\/[\w-]+)*\.json$/
function request(s: Statement, code: string, base: string): Read | undefined {
  if (s.type !== 'VariableDeclaration' || s.kind !== 'const' || s.declarations.length !== 1) return
  const { id, init } = s.declarations[0]
  if (id.type !== 'Identifier' || id.typeAnnotation || init?.type !== 'AwaitExpression') return
  const n = init.argument
  if (n.type !== 'CallExpression' || n.arguments.length !== 1 || n.typeParameters) return
  const arg = n.arguments[0]
  const callee = code.slice(n.callee.start!, n.callee.end!)
  if (callee !== 'fetch' && !/^[a-zA-Z_$][\w$]*\.[a-zA-Z_$][\w$]*\.loadJSON$/.test(callee)) return
  let url = ''
  if (arg.type === 'StringLiteral') {
    if (callee === 'fetch' && !arg.value.startsWith(base)) return
    url = callee === 'fetch' ? '/' + arg.value.slice(base.length) : arg.value
  } else if (
    callee === 'fetch' &&
    arg.type === 'BinaryExpression' &&
    arg.operator === '+' &&
    arg.right.type === 'StringLiteral' &&
    code.slice(arg.left.start!, arg.left.end!) === 'import.meta.env.BASE_URL'
  )
    url = '/' + arg.right.value
  if (!path.test(url) || url.length > 180) return
  return { name: id.name, start: s.start!, end: s.end!, url, callee, call: code.slice(n.start!, n.end!) }
}
async function local(ctx: Context, id: string, spec: string, resolver: Resolver) {
  if (!/^(?:\/(?!\/)|\.\.?\/)/.test(spec)) return
  const file = await resolver(spec, id)
  if (
    !file ||
    !inside(ctx.config.root, file) ||
    !/\.[jt]s$/.test(file) ||
    /\/(?:node_modules|\.git)\//.test(slash(file)) ||
    !ctx.options.allowBlocking(slash(relative(ctx.config.root, file))) ||
    (await realpath(file)) !== file ||
    (await stat(file)).size > 65536
  )
    return
  return { file, code: await readFile(file, 'utf8') }
}
function bindingCount(ast: File, name: string) {
  let count = 0
  traverseFast(ast, (n) => {
    if (
      /^(?:Import(?:Default|Namespace)?Specifier|VariableDeclarator|ClassDeclaration|FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|CatchClause|ObjectMethod|ClassMethod)$/.test(
        n.type,
      ) &&
      name in getBindingIdentifiers(n)
    )
      count++
    if (
      (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') &&
      name in getBindingIdentifiers(n.type === 'AssignmentExpression' ? n.left : n.argument)
    )
      count += 2
  })
  return count
}
function exported(ast: File, name: string) {
  for (const s of ast.program.body) {
    if (
      s.type !== 'ExportNamedDeclaration' ||
      s.declaration?.type !== 'VariableDeclaration' ||
      s.declaration.kind !== 'const'
    )
      continue
    for (const d of s.declaration.declarations)
      if (d.id.type === 'Identifier' && d.id.name === name) return d.init
  }
}
// Track a tiny expression language instead of evaluating application code.
// Both the base and the literal path must contribute to the result.
function localResolver(body: Node, param: string, owner: string) {
  type Value = 'base' | 'path' | 'joined' | 'normalized'
  const values = new Map<string, Value>([[param, 'path']])
  function value(n: Node): Value | undefined {
    if (n.type === 'Identifier') return values.get(n.name)
    if (
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.object.type === 'Identifier' &&
      n.object.name === owner &&
      n.property.type === 'Identifier' &&
      n.property.name === 'BASE_URL'
    )
      return 'base'
    if (
      n.type === 'LogicalExpression' &&
      n.operator === '||' &&
      n.right.type === 'StringLiteral' &&
      n.right.value === '' &&
      value(n.left) === 'base'
    )
      return 'base'
    if (
      n.type === 'BinaryExpression' &&
      n.operator === '+' &&
      value(n.left) === 'base' &&
      value(n.right) === 'path'
    )
      return 'joined'
    if (
      n.type === 'CallExpression' &&
      n.callee.type === 'MemberExpression' &&
      !n.callee.computed &&
      n.callee.property.type === 'Identifier' &&
      n.callee.property.name === 'replace' &&
      value(n.callee.object) === 'joined'
    ) {
      const [pattern, replacement] = n.arguments
      if (
        n.arguments.length === 2 &&
        pattern?.type === 'RegExpLiteral' &&
        pattern.pattern === '(^|[^:])\\/\\/' &&
        pattern.flags === 'g' &&
        replacement?.type === 'StringLiteral' &&
        replacement.value === '$1/'
      )
        return 'normalized'
    }
  }
  const valid = (n: Node) => ['joined', 'normalized'].includes(value(n) ?? '')
  if (body.type !== 'BlockStatement') return valid(body)
  for (const stmt of body.body) {
    if (stmt.type === 'ReturnStatement') return !!stmt.argument && valid(stmt.argument)
    if (
      stmt.type === 'IfStatement' &&
      !stmt.alternate &&
      stmt.consequent.type === 'ReturnStatement' &&
      stmt.consequent.argument?.type === 'Identifier' &&
      stmt.consequent.argument.name === param
    ) {
      const test = stmt.test
      if (
        test.type === 'UnaryExpression' &&
        test.operator === '!' &&
        test.argument.type === 'Identifier' &&
        test.argument.name === param
      )
        continue
      if (
        test.type === 'CallExpression' &&
        test.callee.type === 'MemberExpression' &&
        !test.callee.computed &&
        test.callee.object.type === 'Identifier' &&
        test.callee.object.name === param &&
        test.callee.property.type === 'Identifier' &&
        test.callee.property.name === 'startsWith' &&
        test.arguments.length === 1 &&
        test.arguments[0].type === 'StringLiteral' &&
        test.arguments[0].value === 'http'
      )
        continue
    }
    if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') return false
    for (const decl of stmt.declarations) {
      const v = decl.init && value(decl.init)
      if (!v || decl.id.type !== 'Identifier' || decl.id.name === owner) return false
      values.set(decl.id.name, v)
    }
  }
  return false
}
// Follow a small, static factory returning an imported file utility. A method
// name alone is not evidence that calls are idempotent HTTP reads.
async function loader(ctx: Context, id: string, ast: File, callee: string, resolver: Resolver) {
  const [owner, field] = callee.split('.')
  if (bindingCount(ast, owner) !== 1) return false
  let factory: string | undefined
  traverseFast(ast, (n) => {
    if (n.type === 'VariableDeclaration' && n.kind === 'const')
      for (const d of n.declarations)
        if (
          d.id.type === 'Identifier' &&
          d.id.name === owner &&
          d.init?.type === 'CallExpression' &&
          !d.init.arguments.length &&
          d.init.callee.type === 'Identifier'
        )
          factory = d.init.callee.name
  })
  if (!factory) return false
  const imp = bindings([ast]).get(factory)
  if (!imp?.value || !imp.symbol) return false
  const mod = await local(ctx, id, imp.value, resolver)
  if (!mod) return false
  const file = program(mod.code, true, false)
  const fn = exported(file, imp.symbol)
  if (fn?.type !== 'ArrowFunctionExpression' || fn.params.length || fn.body.type !== 'BlockStatement')
    return false
  const ret = fn.body.body.at(-1)
  if (
    ret?.type !== 'ReturnStatement' ||
    ret.argument?.type !== 'ObjectExpression' ||
    ret.argument.properties.some((p) => p.type !== 'ObjectProperty' || p.computed)
  )
    return false
  const prop = ret.argument.properties.filter(
    (p) => p.type === 'ObjectProperty' && p.key.type === 'Identifier' && p.key.name === field,
  )
  const p = prop[0]
  if (prop.length !== 1 || p.type !== 'ObjectProperty' || p.value.type !== 'Identifier') return false
  let key = p.value.name
  for (const s of fn.body.body.slice(0, -1)) {
    if (s.type !== 'VariableDeclaration' || s.kind !== 'const') return false
    for (const d of s.declarations)
      if (d.id.type === 'Identifier' && d.id.name === key && d.init?.type === 'Identifier') key = d.init.name
  }
  const source = bindings([file]).get(key)
  if (!source?.symbol || !source.value) return false
  const api = await local(ctx, mod.file, source.value, resolver)
  if (!api) return false
  const tree = program(api.code, true, false)
  const obj = exported(tree, source.symbol)
  if (obj?.type !== 'ObjectExpression' || bindingCount(tree, 'fetch') || bindingCount(tree, 'Promise'))
    return false
  const props = new Map<string, Node>()
  for (const q of obj.properties) {
    if (q.type !== 'ObjectProperty' || q.computed || q.key.type !== 'Identifier' || props.has(q.key.name))
      return false
    props.set(q.key.name, q.value)
  }
  const text = (n: Node | undefined) => (n ? api.code.slice(n.start!, n.end!).replace(/\s+/g, '') : '')
  const read = props.get('loadJSON')
  const resolvePath = props.get('resolvePath')
  if (
    read?.type !== 'ArrowFunctionExpression' ||
    !read.async ||
    resolvePath?.type !== 'ArrowFunctionExpression' ||
    text(props.get('BASE_URL')) !== 'import.meta.env.BASE_URL'
  )
    return false
  const param = read.params[0]
  if (read.params.length !== 1 || param.type !== 'Identifier' || read.body.type !== 'BlockStatement')
    return false
  const decl = read.body.body[0]
  if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const' || decl.declarations.length !== 1)
    return false
  const { id: arg, init } = decl.declarations[0]
  if (
    arg.type !== 'Identifier' ||
    text(init ?? undefined) !== source.symbol + '.resolvePath(' + param.name + ')'
  )
    return false
  // Accept the simple base-prefix helper and slash normalization only.
  // Never assume a method with side effects or a remote URL is a local read.
  const pathParam = resolvePath.params[0]
  if (resolvePath.async || resolvePath.params.length !== 1 || pathParam.type !== 'Identifier') return false
  if (!localResolver(resolvePath.body, pathParam.name, source.symbol)) return false
  // Require a default fetch, a path derived from the public base, and no
  // other effects in the read function apart from reporting a failure.
  let valid = true,
    fetches = 0
  traverseFast(read, (n) => {
    if (
      n.type === 'AssignmentExpression' ||
      n.type === 'UpdateExpression' ||
      n.type === 'NewExpression' ||
      n.type === 'ThrowStatement'
    )
      valid = false
    if (n.type === 'CallExpression') {
      const name = text(n.callee)
      if (name === 'fetch') {
        fetches++
        if (
          n.arguments.length !== 1 ||
          n.arguments[0].type !== 'Identifier' ||
          n.arguments[0].name !== arg.name
        )
          valid = false
      } else if (
        ![
          source.symbol + '.resolvePath',
          'response.headers.get',
          'contentType.includes',
          'response.json',
          'console.error',
        ].includes(name)
      )
        valid = false
    }
  })
  return (
    valid &&
    fetches === 1 &&
    text(resolvePath).includes(source.symbol + '.BASE_URL') &&
    text(read).includes(source.symbol + '.resolvePath(') &&
    text(read).includes('response.json()')
  )
}

export async function smallPublic(ctx: Context, name: string, limit: number) {
  const pub = ctx.config.publicDir
  if (!pub || !inside(ctx.config.root, pub) || !ctx.config.build.copyPublicDir) return
  const file = resolve(pub, name.replace(/^\//, ''))
  if (
    !inside(pub, file) ||
    (await realpath(file)) !== file ||
    !ctx.options.allowBlocking(slash(relative(ctx.config.root, file)))
  )
    return
  const info = await stat(file)
  if (info.isFile() && info.size > 0 && info.size <= limit) return info.size
}

export async function parallelReads(ctx: Context, id: string, code: string, resolver: Resolver) {
  const base = ctx.config.base
  if (!/^\/(?!\/)[\w/-]*$/.test(base) || code.length > 262144 || code.includes('no-assettally')) return
  let script = code,
    offset = 0
  if (id.endsWith('.vue')) {
    const { descriptor: d, errors } = parseSfc(code, { filename: id })
    const block = d.scriptSetup ?? d.script
    if (!block || block.src || errors.length || (d.scriptSetup && d.script)) return
    offset = block.loc.start.offset
    script = block.content
  }
  const parsed = ctx.parsed.get(id)
  const ast = parsed?.code === script ? parsed.file : program(script, true, id.endsWith('x'))
  if (
    bindingCount(ast, 'Promise') ||
    bindingCount(ast, 'fetch') ||
    /\b(?:window|globalThis)\.fetch\s*=/.test(script)
  )
    return
  // Only top-level code, immediate startup functions, or functions called
  // from a mount hook are eligible. Do not schedule event handlers or loops.
  const startup = new Set<Node>([ast.program])
  const calls = new Set<string>()
  const hooks = new Set<Node>()
  traverseFast(ast, (n) => {
    if (
      n.type !== 'CallExpression' ||
      n.callee.type !== 'Identifier' ||
      !['useEffect', 'onMounted'].includes(n.callee.name)
    )
      return
    const first = n.arguments[0]
    if (first?.type === 'Identifier' && n.callee.name === 'onMounted') calls.add(first.name)
    if (first?.type === 'ArrowFunctionExpression' || first?.type === 'FunctionExpression') {
      hooks.add(first.body)
      startup.add(first.body)
    }
  })
  for (const block of [ast.program, ...hooks]) {
    if (block.type !== 'Program' && block.type !== 'BlockStatement') continue
    for (const s of block.body) {
      if (s.type !== 'ExpressionStatement') continue
      let expr = s.expression
      if (
        expr.type === 'CallExpression' &&
        expr.callee.type === 'MemberExpression' &&
        expr.callee.object.type === 'CallExpression'
      )
        expr = expr.callee.object
      if (expr.type !== 'CallExpression') continue
      if (expr.callee.type === 'Identifier') calls.add(expr.callee.name)
      else if (expr.callee.type === 'ArrowFunctionExpression' || expr.callee.type === 'FunctionExpression')
        startup.add(expr.callee.body)
    }
  }
  traverseFast(ast, (n) => {
    if (n.type === 'FunctionDeclaration' && n.async && n.id && calls.has(n.id.name)) startup.add(n.body)
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      calls.has(n.id.name) &&
      n.init?.type === 'ArrowFunctionExpression' &&
      n.init.async
    )
      startup.add(n.init.body)
  })
  const out = new MagicString(code)
  const loaders = new Map<string, Promise<boolean>>()
  const valid = (key: string) => {
    if (key === 'fetch') return Promise.resolve(true)
    if (!loaders.has(key)) loaders.set(key, loader(ctx, id, ast, key, resolver))
    return loaders.get(key)!
  }
  if (
    ctx.options.manifestConcurrency > 1 &&
    /\bfor\s*\(\s*const\b/.test(script) &&
    !bindingCount(ast, 'Array')
  ) {
    const { manifestPlan } = await import('./manifest.js')
    const plan = await manifestPlan(ctx, ast, script, startup, valid).catch(() => undefined)
    if (plan) {
      out.overwrite(offset + plan.start, offset + plan.end, plan.replacement)
      ctx.critical.manifestGroups.push({ importer: slash(relative(ctx.config.root, id)), ...plan.report })
    }
  }
  await staticReads().catch(() => undefined)
  return out.hasChanged() ? out : undefined
  async function staticReads() {
    const groups: Read[][] = []
    traverseFast(ast, (n) => {
      if (!startup.has(n) || (n.type !== 'BlockStatement' && n.type !== 'Program')) return
      let group: Read[] = []
      for (const stmt of n.body) {
        const item = request(stmt, script, base)
        if (!item || item.callee !== group[0]?.callee) group = []
        if (!item) continue
        group.push(item)
        if (group.length === 2) groups.push(group)
      }
    })
    if (groups.length !== 1) return
    const group = groups[0],
      first = group[0],
      last = group.at(-1)!
    if (
      group.length > 6 ||
      script.includes('__atRead') ||
      new Set(group.map((x) => x.url)).size !== group.length ||
      group.some((x) => x.name === first.callee.split('.')[0]) ||
      ast.comments?.some((c) => c.start! >= first.start && c.end! <= last.end)
    )
      return
    if (!(await valid(first.callee))) return
    let bytes = 0
    for (const { url } of group) {
      const size = await smallPublic(ctx, url, 32768).catch(() => undefined)
      if (!size || (bytes += size) > 65536) return
    }
    // Observe all rejections immediately, but initialize each binding at
    // its own await. A click handler can read it while later requests stall.
    const expr =
      'const __atReads=[' +
      group.map((x) => x.call).join(',') +
      '].map(p=>p.then(v=>[v],e=>[null,e]));' +
      group
        .map(({ name }, i) => {
          const result = '__atRead' + i
          return `const ${result}=await __atReads[${i}];if(${result}.length>1)throw ${result}[1];const ${name}=${result}[0];`
        })
        .join('')
    out.overwrite(first.start + offset, last.end + offset, expr)
    ctx.critical.readGroups.push({
      importer: slash(relative(ctx.config.root, id)),
      files: group.map((x) => base + x.url.slice(1)),
      bytes,
    })
  }
}
