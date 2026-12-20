import { createHash } from 'node:crypto'
import { readSmall as readFile } from './cache-files.js'
import { realpath, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { getBindingIdentifiers, isFunction, traverseFast } from './visitors.js'
import type { CallExpression, Node } from '@babel/types'
import { program, type Site } from './sources.js'
import { inside, nativeId, slash, type Context, type RecordLine } from './transform.js'
import type { Ignore } from './config.js'

import type { Layout } from './layout.js'
import type { Slots } from './runtime-layout.js'

type Asset = {
  owner?: string
  slot?: Layout
  key: string
  asset: string
  path: string
  file: string
  size: number
}
type Choice = {
  key: string
  path?: string
  width?: number
  sizes?: string
  variants?: { path: string; width: number }[]
}
export type Runtime = {
  schedule?: 'cached' | 'cold'
  concurrentSass?: boolean
  slots: Slots
  roots: Set<string>
  modules: Map<string, string>
  catalog?: Promise<Asset[]>
  layouts?: Promise<void>
  sassHits?: number
  sassProbes?: number
  plans: Map<string, Promise<Choice[]>>
  bindings: number
  files: number
}

// A local JSON request must be visible in the reachable source graph.
// Do not evaluate a loader, execute a module, or fetch remote resources.
export function collectJSON(state: Runtime, n: CallExpression, source: string) {
  if (state.roots.size >= 32) return
  const fn = n.callee
  const name =
    fn.type === 'Identifier'
      ? fn.name
      : fn.type === 'MemberExpression' && !fn.computed && fn.property.type === 'Identifier'
        ? fn.property.name
        : ''
  if (!/^(?:fetch|loadJSON|getJSON)$/i.test(name)) return
  const arg = n.arguments[0]
  if (!arg) return
  const isBase = (v: Node) => source.slice(v.start!, v.end!) === 'import.meta.env.BASE_URL'
  let value: string | undefined
  if (arg.type === 'StringLiteral') value = arg.value
  if (
    arg.type === 'BinaryExpression' &&
    arg.operator === '+' &&
    isBase(arg.left) &&
    arg.right.type === 'StringLiteral'
  )
    value = arg.right.value
  if (arg.type === 'TemplateLiteral') {
    if (!arg.expressions.length) value = arg.quasis[0].value.cooked ?? undefined
    if (arg.expressions.length === 1 && arg.quasis[0].value.raw === '' && isBase(arg.expressions[0]))
      value = arg.quasis[1].value.cooked ?? undefined
  }
  if (value && /\.json$/i.test(value)) state.roots.add(value)
}

const field =
  /^(?:img|image|images|imageUrl|imgSrc|src|avatar|photo|picture|cover|logo|thumbnail|poster|flag|profilePicture|imagesToCache)(?:Url|Path)?$/i
const nested = /^(?:jsonPath|jsonUrl|dataUrl|dataPath|json|file)$/i
const raster = /\.(?:png|jpe?g)$/i

async function catalog(ctx: Context, state: Runtime) {
  const c = ctx.config,
    pub = nativeId(c.publicDir)
  if (!pub || !inside(c.root, pub) || (await realpath(pub)) !== pub) return []
  const queue = new Set([...state.roots].sort())
  const found = new Map<string, Asset>()
  const local = (input: string) => {
    if (input.length > 256 || !/^\/?(?:\.\/)?[\w-][\w./-]*$/.test(input)) return
    const name = input.startsWith(c.base) ? input.slice(c.base.length) : input.replace(/^(?:\.\/|\/)/, '')
    if (!name || name.split('/').some((part) => !part || part.startsWith('.') || part === 'node_modules'))
      return
    return name
  }
  let bytes = 0,
    sourceBytes = 0,
    nodes = 0
  const seen = new Set<string>()
  const candidatesByPath = new Map<string, string>()
  const owners = new Map<string, string | null>()
  // Follow the live JSON graph in insertion order. Probe neighbours in
  // parallel, charge bytes before reading, and retain all original caps.
  const iterator = queue.values()
  let visited = 0
  while (visited < queue.size && seen.size < 32) {
    const paths: string[] = []
    while (paths.length < 8 && visited < queue.size && seen.size < 32) {
      visited++
      const input = iterator.next().value!
      const name = local(input)
      if (!name || seen.has(name) || !name.endsWith('.json')) continue
      seen.add(name)
      paths.push(resolve(pub, name))
    }
    const stats = await Promise.all(
      paths.map(async (file) => {
        try {
          if (!inside(pub, file) || (await realpath(file)) !== file) return
          const info = await stat(file)
          if (info.isFile() && info.size <= 262144) return { file, size: info.size }
        } catch {
          /* An unreadable list contributes no references. */
        }
      }),
    )
    const documents = await Promise.all(
      stats.map((item) => {
        if (!item || bytes + item.size > 1048576) return
        bytes += item.size
        return readFile(item.file, 'utf8').then(
          (text) => (Buffer.byteLength(text) === item.size ? { text, file: item.file } : undefined),
          () => undefined,
        )
      }),
    )
    for (const doc of documents) {
      if (!doc) continue
      const { file, text } = doc
      const refs = new Set<string>()
      function visit(value: unknown, key = '', depth = 0, owner = '') {
        if (depth > 16 || ++nodes > 25000) return
        if (typeof value === 'string') {
          if (nested.test(key) && value.endsWith('.json') && queue.size < 64) queue.add(value)
          if ((field.test(key) || (!key && depth === 1)) && raster.test(value) && refs.size < 96) {
            refs.add(value)
            const rel = local(value)
            if (rel) {
              const hint = state.slots.get(owner)?.field === key ? owner : null
              owners.set(rel, owners.has(rel) && owners.get(rel) !== hint ? null : hint)
            }
          }
        } else if (Array.isArray(value)) {
          for (const x of value) visit(x, key, depth + 1, owner)
        } else if (value && typeof value === 'object') {
          if ('component' in value) owner = typeof value.component === 'string' ? value.component : ''
          for (const [k, v] of Object.entries(value))
            visit(v, k, depth + 1, k === 'items' || typeof v === 'string' ? owner : '')
        }
      }
      try {
        visit(JSON.parse(text))
        state.files++
      } catch {
        continue
      }
      for (const url of refs) {
        const rel = local(url)
        if (rel && !candidatesByPath.has(rel)) candidatesByPath.set(rel, file)
      }
    }
  }
  // Validate independent files in bounded batches across documents.
  // First reference wins, regardless of I/O completion order.
  const urls = [...candidatesByPath.keys()]
  // On a large JSON-driven graph, avoid serial rounds of metadata I/O
  // behind framework compilation. No decoding or plan work is started here.
  const batch = state.schedule ? 24 : 8
  for (let i = 0; i < urls.length; i += batch) {
    const candidates = await Promise.all(
      urls.slice(i, i + batch).map(async (rel) => {
        const path = resolve(pub, rel)
        if (
          !inside(pub, path) ||
          inside(resolve(c.root, c.build.outDir), path) ||
          ctx.protectedFiles.has(path)
        )
          return
        try {
          if ((await realpath(path)) !== path) return
          const info = await stat(path)
          if (info.isFile()) return { rel, path, info }
        } catch {
          /* Missing public inputs stay untouched. */
        }
      }),
    )
    for (const candidate of candidates) {
      if (!candidate) continue
      const { rel, path, info } = candidate
      if (info.size + sourceBytes > 16 * 1024 * 1024) continue
      sourceBytes += info.size
      found.set(rel, {
        key: c.base + rel,
        path,
        asset: slash(relative(c.root, path)),
        file: slash(relative(c.root, candidatesByPath.get(rel)!)),
        size: info.size,
      })
      if (found.size >= 64) return [...found.values()]
    }
  }
  for (const [key, asset] of found) asset.owner = owners.get(key) ?? undefined
  return [...found.values()]
}

// Only consumers that share the visible thumbnail need Sass. Keep a
// single ordered pass per build. Ordinary URL rewrites can encode now.
async function layouts(ctx: Context, state: Runtime, assets: Asset[]) {
  const slots = new Map<string, Promise<Layout | undefined>>()
  for (const asset of assets) {
    if (asset.size < ctx.options.minBytes) continue
    const owner = asset.owner
    const slot = owner && state.slots.get(owner)
    if (!slot || (!slots.has(owner) && slots.size >= 8)) continue
    if (!slots.has(owner)) {
      // Validate up to three independent cache proofs concurrently, but
      // keep non-embedded and cache-invalidation misses single-file.
      const prior = [...slots.values()]
      const ready = state.schedule ? prior.at(-3) : prior.at(-1)
      const job = (async () => {
        await ready
        const { squareLayout } = await import('./runtime-layout.js')
        return squareLayout(ctx, slot, prior)
      })().catch(() => undefined)
      slots.set(owner, job)
    }
  }
  await Promise.all(slots.values())
  for (const asset of assets) {
    if (asset.owner && asset.size >= ctx.options.minBytes) asset.slot = await slots.get(asset.owner)
  }
}

// Only exact final, base-qualified strings match. Never normalize a value
// supplied by page code: it can be a signed URL, a Blob or a reactive object.
export function simpleSource(code: string) {
  return /^[a-zA-Z_$][\w$]*(?:\??\.[a-zA-Z_$][\w$]*|\[(?:\d+|[a-zA-Z_$][\w$]*)\])*(?:\(\s*[a-zA-Z_$][\w$]*(?:\??\.[a-zA-Z_$][\w$]*)*\s*\))?$/.test(
    code.trim(),
  )
}

export async function runtimePlan(
  ctx: Context,
  importer: string,
  line: number,
  column: number,
  ignore?: Ignore,
  layout?: Layout,
  shared = false,
) {
  const state = ctx.runtime!
  if (!state.catalog) {
    const end = ctx.clock?.enter('runtimeCatalog')
    state.catalog = catalog(ctx, state)
      .catch(() => [])
      .finally(end)
  }
  const assets = await state.catalog
  if (!assets.length) return []
  if (shared && !layout && state.slots.size) {
    if (!state.layouts) {
      const end = ctx.clock?.enter('runtimeLayouts')
      state.layouts = layouts(ctx, state, assets).finally(end)
    }
    await state.layouts
  }
  const plans = assets.map((source) => {
    const use = {
      kind: 'img' as const,
      importer,
      asset: source.asset,
      public: true,
      runtime: true,
      via: [source.file],
      ignore,
    }
    const d = ctx.options.decide(use, ctx.modern, true)
    const hint = d.p.responsive && !d.p.sizes ? (layout ?? (shared ? source.slot : undefined)) : undefined
    return { source, use, d, hint }
  })
  // Reuse a decision only when every effective rule agrees. Asset-level
  // work and reporting are shared, while each binding still has its opt-out.
  const key = JSON.stringify([ignore, plans.map(({ d, hint }) => [d.hits, hint])])
  const existing = state.plans.get(key)
  if (existing) return existing
  if (state.plans.size >= 8) return []
  const task = async () => {
    const choices: Choice[] = []
    let extra = 0
    // The encoder limits concurrency across the build. Fold pairs in
    // source order so completion timing cannot change the output budget.
    for (let i = 0; i < plans.length && extra < 512 * 1024; i += 2) {
      const pair = plans.slice(i, i + 2)
      const results = await Promise.all(
        pair.map(async ({ source, use, d, hint }) => {
          const row: RecordLine = {
            ...use,
            line,
            column,
            dataSource: 'runtime',
            runtimeKey: source.key,
            runtimeFile: source.file,
            status: 'disabled',
            originalBytes: source.size,
            rules: d.hits,
            methods: d.enabled,
            parameters: d.p,
          }
          ctx.rows.push(row)
          if (!d.enabled.length) {
            row.status = d.reasons[0] ?? 'disabled'
            return
          }
          if (source.size < ctx.options.minBytes) {
            row.status = 'small'
            return
          }
          try {
            let r = await ctx.encoder.optimize(source.path, d.p, hint, false, undefined, true, !!d.autoPhoto)
            // Small-image resizing skips full-size encoding. Reuse a
            // verified same-width fallback for high-DPR consumers as well.
            row.publicBudget = r.publicBudget
            if (hint && r.threshold?.reason === 'resize' && !r.full) {
              const fallback = await ctx.encoder.optimize(
                source.path,
                d.p,
                undefined,
                false,
                undefined,
                true,
                !!d.autoPhoto,
              )
              if (fallback.full) {
                const ceiling = fallback.full.bytes
                // A separately optimized fallback still shares the same
                // public allowance. Keep it for high DPR and charge it once.
                let available = (r.publicBudget ?? Infinity) - ceiling
                const variants = r.variants?.filter((v) => {
                  if (v.bytes > ceiling - Math.max(1024, ceiling * 0.1)) return false
                  if (v.bytes > available) {
                    ctx.encoder.stats.publicBudgetSkips++
                    return false
                  }
                  available -= v.bytes
                  return true
                })
                r = {
                  ...r,
                  full: fallback.full,
                  webpQuality: fallback.webpQuality,
                  variants,
                  status: 'optimized',
                  sizes: variants?.length ? r.sizes : undefined,
                }
              }
            }
            row.status = r.status
            row.threshold = r.threshold
            if (r.width && r.height) row.dimensions = [r.width, r.height]
            if (!r.full && !r.variants?.length) return
            row.layout = hint
            return { source, row, r }
          } catch {
            row.status = 'failed'
            row.reason = 'Runtime image could not be encoded. Original retained.'
          }
        }),
      )
      for (const item of results) {
        if (!item) continue
        const { source, row, r } = item
        const full = r.full
        const bytes = full?.bytes ?? 0
        if (extra + bytes > 512 * 1024) {
          row.status = 'limit'
          continue
        }
        extra += bytes
        const variants = r.variants?.filter((v) => {
          if (extra + v.bytes > 512 * 1024) return false
          extra += v.bytes
          return true
        })
        if (!variants?.length && !full) {
          row.status = 'limit'
          continue
        }
        if (variants?.length) {
          row.variants = variants.map(({ width, format, bytes }) => ({ width, format, bytes }))
          row.variantsBytes = variants.reduce((sum, f) => sum + f.bytes, 0)
          row.sizes = r.sizes
          row.widths = variants.map((f) => f.width)
        }
        row.webpQuality = r.webpQuality
        row.replacementBytes = full?.bytes
        choices.push({ key: source.key, path: full?.path, variants, width: r.width, sizes: row.sizes })
      }
    }
    return choices
  }
  const pending = task()
  state.plans.set(key, pending)
  return pending
}

// One tree-shakable ES module per effective URL table, including when
// preload and visible images are rendered by different components.
export function runtimeModule(ctx: Context, choices: Choice[]) {
  const imports: string[] = [],
    cases: string[] = []
  const props = choices.some((c) => c.variants?.length)
  const bindings = new Map<string, string>()
  const asset = (path: string) => {
    const ref = '/' + slash(relative(ctx.config.root, path))
    if (!inside(ctx.config.root, path) || /[\s,?#"'<>]/.test(ref)) return
    const existing = bindings.get(path)
    if (existing) return existing
    ctx.emitted.add(path)
    const name = 'url' + bindings.size
    bindings.set(path, name)
    imports.push('import ' + name + ' from ' + JSON.stringify(ref + '?no-inline') + ';')
    return name
  }
  for (const { key, path, variants, width, sizes } of choices) {
    const src = path ? asset(path) : 'value'
    if (!src) return
    let fields = ''
    if (variants?.length) {
      const entries: string[] = []
      for (const v of variants) {
        const id = asset(v.path)
        if (!id) return
        entries.push(id + '+" ' + v.width + 'w"')
      }
      entries.push(src + '+" ' + width + 'w"')
      fields = 'sizes:' + JSON.stringify(sizes) + ',[attr]:' + entries.join('+ ", " +') + ','
    }
    cases.push(
      'case ' + JSON.stringify(key) + ':return ' + (props ? '{' + fields + 'src:' + src + '}' : src) + ';',
    )
  }
  const fallback = props ? '{src:value}' : 'value'
  const base = JSON.stringify(ctx.config.base)
  const body =
    imports.join('\n') +
    `
    function pick(value,attr){
      if(typeof value!=="string")return ${fallback}
      let key=value
      if(!value.startsWith("/") && typeof document!=="undefined" &&
         document.baseURI===location.href && (location.pathname===${base}||location.pathname===${base}+"index.html"))
        key=${base}+(value.startsWith("./")?value.slice(2):value)
      switch(key){${cases.join('')}default:return ${fallback}}
    }
    export default pick;
    ${
      props
        ? `export function apply(img,value){
      const data=pick(value,'srcset')
      if(data.srcset){
        img.sizes=data.sizes
        img.srcset=data.srcset
      }else{
        img.removeAttribute('srcset')
        img.removeAttribute('sizes')
      }
      img.src=data.src
    }`
        : ''
    }`
  const id = 'virtual:assettally/urls/' + createHash('sha256').update(body).digest('hex')
  ctx.runtime!.modules.set(id, body)
  if (props) ctx.runtime!.modules.set(id + '?apply', 'export {apply as default} from ' + JSON.stringify(id))
  return { id, props }
}

// Vanilla ESM: restrict writes to an unambiguous, locally constructed image
// and a standalone assignment. Never modify arbitrary object.src properties.
export function domSites(code: string, id: string): Site[] {
  if (code.length > 262144 || /no-assetta|srcset|\bsizes\b|crossOrigin|setAttribute|\.useMap\b/i.test(code))
    return []
  const targets: Site[] = []
  try {
    const ast = program(code, id.endsWith('.ts'), false)
    // Require the constructor and assignment in the same statement list.
    // Don't trust a global name that the module has rebound.
    let shadowed = false
    traverseFast(ast, (n) => {
      if (
        n.type === 'VariableDeclarator' ||
        n.type === 'ImportDeclaration' ||
        isFunction(n) ||
        n.type === 'ClassDeclaration' ||
        n.type === 'CatchClause'
      ) {
        const bindings = getBindingIdentifiers(n)
        if (bindings.Image || bindings.document) shadowed = true
      }
      if (n.type !== 'Program' && n.type !== 'BlockStatement') return
      const created = new Map<string, string>()
      for (const stmt of n.body) {
        if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
          for (const d of stmt.declarations) {
            if (d.id.type !== 'Identifier' || !d.init) continue
            if (
              /^(?:new\s+Image\s*\(\s*\)|document\.createElement\(\s*['"]img['"]\s*\))$/.test(
                code.slice(d.init.start!, d.init.end!),
              )
            )
              created.set(d.id.name, '')
          }
        }
        if (stmt.type !== 'ExpressionStatement' || stmt.expression.type !== 'AssignmentExpression') continue
        const { left, operator, right } = stmt.expression
        if (
          operator !== '=' ||
          left.type !== 'MemberExpression' ||
          left.computed ||
          left.object.type !== 'Identifier' ||
          !created.has(left.object.name) ||
          left.property.type !== 'Identifier'
        )
          continue
        if (left.property.name === 'width') created.set(left.object.name, '')
        if (
          left.property.name === 'width' &&
          right.type === 'NumericLiteral' &&
          Number.isInteger(right.value) &&
          right.value >= 16 &&
          right.value <= 4096
        ) {
          created.set(left.object.name, right.value + 'px')
          continue
        }
        if (left.property.name !== 'src') continue
        const range = {
          start: right.start!,
          end: right.end!,
          dom: {
            node: left.object.name,
            start: stmt.expression.start!,
            end: stmt.expression.end!,
            width: created.get(left.object.name),
          },
        }
        targets.push({
          syntax: 'dom',
          protected: false,
          attrs: [{ name: 'src', ...range, runtime: range, dynamic: true }],
        })
      }
    })
    return shadowed ? [] : targets
  } catch {
    return []
  }
}
