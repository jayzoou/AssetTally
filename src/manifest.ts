import { readSmall as readFile } from './cache-files.js'
import { join } from 'node:path'
import { traverseFast } from './visitors.js'
import type { Node, File, Statement, ForOfStatement } from '@babel/types'
import type { Context } from './transform.js'
import { smallPublic } from './blocking.js'

function name(n: Node | null | undefined) {
  return n?.type === 'Identifier' ? n.name : undefined
}
function field(n: Node | null | undefined) {
  if (n?.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier')
    return n.property.name
}
function decl(s: Node | undefined, kind = 'const') {
  if (s?.type === 'VariableDeclaration' && s.kind === kind && s.declarations.length === 1) {
    const d = s.declarations[0]
    if (d.id.type === 'Identifier' && d.init) return { key: d.id.name, value: d.init }
  }
}
function assignment(s?: Node) {
  if (
    s?.type === 'ExpressionStatement' &&
    s.expression.type === 'AssignmentExpression' &&
    s.expression.operator === '='
  )
    return s.expression
}
function empty(n?: Node) {
  return n?.type === 'ObjectExpression' && !n.properties.length
}
// Only decoded JSON, never a bare response, custom fetch options or arbitrary callbacks.
function read(n: Node, code: string) {
  if (n.type !== 'AwaitExpression' || n.argument.type !== 'CallExpression') return
  let call = n.argument
  if (field(call.callee) === 'json' && call.callee.type === 'MemberExpression') {
    const inner = call.callee.object
    if (
      call.arguments.length ||
      inner.type !== 'AwaitExpression' ||
      inner.argument.type !== 'CallExpression' ||
      name(inner.argument.callee) !== 'fetch'
    )
      return
    call = inner.argument
  } else if (field(call.callee) !== 'loadJSON') return
  const method = code.slice(call.callee.start!, call.callee.end!)
  if (call.arguments.length !== 1 || !/^(?:fetch|[a-zA-Z_$][\w$]*\.[a-zA-Z_$][\w$]*\.loadJSON)$/.test(method))
    return
  return { method, arg: call.arguments[0], expr: code.slice(n.start!, n.end!) }
}

// Recognize a single write per item. Reject even small additional effects
// (logging, retries, counters, conditional writes or custom catch blocks).
function decode(loop: ForOfStatement, code: string) {
  const left = loop.left
  if (
    loop.await ||
    left.type !== 'VariableDeclaration' ||
    left.kind !== 'const' ||
    left.declarations.length !== 1
  )
    return
  const row = name(left.declarations[0].id)
  if (!row) return
  let body = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body]
  const alias = decl(body[0])
  if (alias) body = body.slice(1)
  const test = body[0]
  if (
    body.length === 1 &&
    test.type === 'IfStatement' &&
    !test.alternate &&
    alias &&
    name(test.test) === alias.key &&
    test.consequent.type === 'BlockStatement'
  )
    body = test.consequent.body
  const write = assignment(body.at(-1))
  if (!write || write.left.type !== 'MemberExpression' || name(write.left.object) !== row) return
  const dest = field(write.left)
  if (!dest || !/^(?:data|content|details|payload)$/.test(dest)) return
  let expr = write.right
  const fallback = body.length === 3
  if (fallback) {
    const tmp = decl(body[0], 'let'),
      block = body[1]
    if (
      !tmp ||
      !empty(tmp.value) ||
      name(write.right) !== tmp.key ||
      block.type !== 'TryStatement' ||
      block.finalizer ||
      !block.handler ||
      block.block.body.length !== 1 ||
      block.handler.body.body.length !== 1
    )
      return
    const load = assignment(block.block.body[0]),
      recover = assignment(block.handler.body.body[0])
    if (
      !load ||
      !recover ||
      name(load.left) !== tmp.key ||
      name(recover.left) !== tmp.key ||
      !empty(recover.right) ||
      (block.handler.param && (!name(block.handler.param) || name(block.handler.param) === tmp.key))
    )
      return
    expr = load.right
  } else if (body.length !== 1) return
  const item = read(expr, code)
  if (!item || (alias && (name(item.arg) !== alias.key || alias.key === row))) return
  const property = alias?.value ?? item.arg
  if (property.type !== 'MemberExpression' || name(property.object) !== row) return
  const key = field(property)
  if (!key || !/^(?:jsonPath|jsonUrl|url|path)$/.test(key)) return
  return { row, key, dest, alias: alias?.key, fallback, ...item }
}

function findLoop(ast: File, s: Statement) {
  if (s.type === 'ForOfStatement') return { loop: s, list: s.right }
  if (s.type !== 'ExpressionStatement' || s.expression.type !== 'AwaitExpression') return
  const call = s.expression.argument
  if (call.type !== 'CallExpression' || call.arguments.length !== 1 || call.callee.type !== 'Identifier')
    return
  const key = call.callee.name
  let count = 0,
    loop: ForOfStatement | undefined
  traverseFast(ast, (n) => {
    if (name(n) === key) count++
    if (
      n.type !== 'VariableDeclarator' ||
      name(n.id) !== key ||
      n.init?.type !== 'ArrowFunctionExpression' ||
      !n.init.async ||
      n.init.params.length !== 1 ||
      n.init.body.type !== 'BlockStatement'
    )
      return
    const [first] = n.init.body.body
    if (
      n.init.body.body.length === 1 &&
      first?.type === 'ForOfStatement' &&
      name(first.right) &&
      name(first.right) === name(n.init.params[0])
    )
      loop = first
  })
  if (loop && count === 2) return { loop, list: call.arguments[0] }
}

const localPath = /^\/[\w-]+(?:\/[\w-]+)*\.json$/
export async function manifestPlan(
  ctx: Context,
  ast: File,
  code: string,
  startup: Set<Node>,
  valid: (method: string) => Promise<boolean>,
) {
  const limit = ctx.options.manifestConcurrency,
    base = ctx.config.base
  if (limit === 1 || code.includes('__atJson') || !ctx.config.publicDir) return
  for (const block of startup) {
    if (block.type !== 'Program' && block.type !== 'BlockStatement') continue
    const statements = block.body
    for (const [i, s] of statements.entries()) {
      const source = decl(s)
      if (!source) continue
      const manifest = read(source.value, code)
      if (!manifest || manifest.arg.type !== 'StringLiteral') continue
      const path = (value: string) =>
        manifest.method !== 'fetch' ? value : value.startsWith(base) ? '/' + value.slice(base.length) : ''
      const file = path(manifest.arg.value)
      if (!localPath.test(file) || file.length > 180) continue
      for (let j = i + 1; j < Math.min(i + 9, statements.length); j++) {
        const match = findLoop(ast, statements[j])
        if (!match) continue
        const { loop } = match
        let list: Node = match.list
        for (const prev of statements.slice(i + 1, j)) {
          const alias = decl(prev)
          if (alias && alias.key === name(list)) list = alias.value
        }
        const prop = field(list)
        if (
          name(list) !== source.key &&
          !(prop && list.type === 'MemberExpression' && name(list.object) === source.key)
        )
          continue
        const item = decode(loop, code)
        if (
          !item ||
          item.method !== manifest.method ||
          ast.comments?.some((c) => c.start! >= loop.start! && c.end! <= loop.end!)
        )
          continue
        if (!(await valid(item.method)) || !(await smallPublic(ctx, file, 32768))) continue
        const json = JSON.parse(await readFile(join(ctx.config.publicDir, file), 'utf8'))
        const rows = prop ? json?.[prop] : json
        if (!Array.isArray(rows) || rows.length < 2 || rows.length > 16) continue
        const urls = rows.map((r) => r?.[item.key])
        if (
          urls.some((u) => typeof u !== 'string' || u.length > 180 || !localPath.test(path(u))) ||
          new Set(urls.map(path)).size !== urls.length ||
          urls.some((u) => path(u) === file)
        )
          continue
        const sizes = await Promise.all(urls.map((u) => smallPublic(ctx, path(u), 49152)))
        const bytes = sizes.reduce<number>((sum, n) => sum + (n ?? 0), 0)
        if (sizes.some((n) => !n) || bytes > 262144) continue
        const { row, key, dest, alias, fallback, expr } = item
        const original = code.slice(loop.start!, loop.end!)
        const target = code.slice(loop.right.start!, loop.right.end!)
        // Guard against stale CDN data and runtime filtering. Start each batch
        // together, but commit in order and rethrow the first uncaught error.
        const replacement = `{
          const __atJsonRows=${target},__atJsonPaths=${JSON.stringify(urls)};
          if(Array.isArray(__atJsonRows)&&__atJsonRows.length===__atJsonPaths.length&&__atJsonPaths.every((p,i)=>__atJsonRows[i]?.${key}===p)){
            for(let __atJsonI=0;__atJsonI<__atJsonRows.length;__atJsonI+=${limit}){
              const __atJsonBatch=__atJsonRows.slice(__atJsonI,__atJsonI+${limit});
              const __atJsonResults=__atJsonBatch.map(async (${row})=>{
                ${alias ? 'const ' + alias + '=' + row + '.' + key + ';' : ''}
                try{return [${expr}]}catch(__atJsonError){return ${fallback ? '[{}]' : '[null,__atJsonError]'}}
              });
              for(const [__atJsonJ,__atJsonPending] of __atJsonResults.entries()){
                const __atJsonResult=await __atJsonPending;
                ${fallback ? '' : 'if(__atJsonResult.length>1)throw __atJsonResult[1];'}
                __atJsonBatch[__atJsonJ].${dest}=__atJsonResult[0];
              }
            }
          }else{${original}}
        }`
        return {
          start: loop.start!,
          end: loop.end!,
          replacement,
          report: {
            manifest: base + file.slice(1),
            files: urls.map((u) => base + path(u).slice(1)),
            bytes,
            concurrency: Math.min(limit, urls.length),
          },
        }
      }
    }
  }
}
