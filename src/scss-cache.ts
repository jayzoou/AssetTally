import { createRequire } from 'node:module'
import { readSmall as readFile } from './cache-files.js'
import { realpath, readdir, stat, lstat } from 'node:fs/promises'
import { resolve, dirname, basename, join, sep } from 'node:path'
import { fingerprint } from './analysis-cache.js'
import { inside, type Context } from './transform.js'

// Only cache the private layout probe. Vite always compiles the real CSS.
// Reconstruct a bounded tree of literal Sass partials from current sources,
// never follow a filename from the persistent index.
type Partial = { file: string; facts: ReturnType<typeof sassFacts>; digest: string }

// Inspect each partial once per build even if several Vue style blocks
// import the same theme. Keep only its graph facts and digest.
function sassFacts(text: string) {
  if (/@(?:use|forward|at-root)\b|\b(?:random|unique[-_]id)\b/i.test(text)) throw Error('Dynamic Sass')
  const imports = Array.from(
    text.matchAll(/@import\s+["']((?:\/|\.\/)?[\w/-]+(?:\.scss)?)["']\s*;/g),
    (m) => m[1],
  )
  if (imports.length !== (text.match(/@import\b/gi)?.length ?? 0) || imports.length > 48)
    throw Error('Nonliteral Sass')
  return { length: text.length, extendsSelectors: /@extend\b|!\s*(?:global|\/)|\\/i.test(text), imports }
}
// A root-absolute import resolves independently of the Vue caller. Share
// its entire ordered dependency walk, but only inside this build.
type Closure = { inputs: Map<string, string>; bytes: number; extendsSelectors: boolean }
const closures = new WeakMap<Context, Map<string, Promise<Closure>>>()
const compilers = new WeakMap<
  Context,
  Promise<{ compiler: string; embedded?: boolean; version: string } | undefined>
>()
const resolved = new WeakMap<Context, Map<string, Promise<Partial>>>()
const files = new WeakMap<Context, Map<string, Promise<Partial>>>()
const dirs = new WeakMap<Context, Map<string, Promise<string[]>>>()
function shared<T>(
  ctx: Context,
  store: WeakMap<Context, Map<string, Promise<T>>>,
  key: string,
  read: () => Promise<T>,
) {
  const map = store.get(ctx) ?? new Map<string, Promise<T>>()
  store.set(ctx, map)
  if (!map.has(key)) {
    if (map.size >= 160) throw Error('Sass dependency budget')
    map.set(key, read())
  }
  return map.get(key)!
}
async function partial(ctx: Context, path: string) {
  const root = ctx.config.root
  if (!inside(root, path)) throw Error('Non-local Sass')
  const dir = dirname(path)
  const stem = basename(path, '.scss').replace(/^_/, '')
  const entries = await shared(ctx, dirs, dir, () => readdir(dir))
  const choices = entries.filter(
    (x) => x.replace(/^_/, '').replace(/(?:\.import)?\.(?:css|sass|scss)$/, '') === stem,
  )
  const matches = choices.filter((x) => x.endsWith('.scss') && !x.endsWith('.import.scss'))
  // Explicit files win over directory indexes. Leave ambiguous Sass
  // extensions and import-only alternatives to the native resolver.
  if (matches.length !== 1 || choices.some((x) => x !== matches[0] && x !== stem))
    throw Error('Ambiguous import')
  const input = join(dir, matches[0])
  return shared(ctx, files, input, async () => {
    const file = await realpath(input)
    if (!inside(root, file)) {
      const pkg = input.slice(join(root, 'node_modules').length + 1).split(/[\\/]/)[0]
      if (
        !input.startsWith(join(root, 'node_modules') + sep) ||
        !pkg ||
        !inside(await realpath(join(root, 'node_modules', pkg)), file)
      )
        throw Error('Unexpected Sass link')
    }
    const info = await stat(file)
    if (!info.isFile() || info.size > 256 * 1024) throw Error('Large Sass file')
    const text = await readFile(file, 'utf8')
    return { file, facts: sassFacts(text), digest: fingerprint(text) }
  })
}
async function compilerInfo(root: string, runtime = false) {
  const req = createRequire(join(root, 'package.json'))
  let embedded: string | undefined
  try {
    embedded = req.resolve('sass-embedded')
  } catch {
    /* classic Sass only */
  }
  if (embedded) {
    if (!runtime) return
    const manifest = resolve(dirname(embedded), '../../package.json')
    const pkg = JSON.parse(await readFile(manifest, 'utf8'))
    if (pkg.name === 'sass-embedded' && typeof pkg.version === 'string')
      return { compiler: embedded, embedded: true, version: pkg.version }
    return
  }
  const compiler = req.resolve('sass')
  const pkg = JSON.parse(await readFile(join(dirname(compiler), 'package.json'), 'utf8'))
  if (pkg.name === 'sass' && typeof pkg.version === 'string') return { compiler, version: pkg.version }
}
// Check live package roots even when the previous resolution was local.
// Node's module resolution cache can outlive a package addition or removal.
const packageRoots = new WeakMap<Context, Map<string, Promise<boolean>>>()
async function runtimePath(ctx: Context, from: string, url: string) {
  const root = ctx.config.root
  if (url.startsWith('/')) return resolve(root, '.' + url)
  const local = resolve(dirname(from), url)
  if (url.startsWith('./')) return local
  const name = url.split('/')[0]
  const expected = join(root, 'node_modules', name)
  const dirsToCheck = createRequire(from).resolve.paths(name)
  if (!dirsToCheck || dirsToCheck.length > 32) throw Error('Unexpected package resolution')
  // Group independent existence checks without changing resolution
  // precedence. Only an error before the first matching root is relevant.
  for (let i = 0; i < dirsToCheck.length; i += 4) {
    const batch = dirsToCheck.slice(i, i + 4)
    const found = await Promise.allSettled(
      batch.map(async (dir) => {
        const path = join(dir, name)
        return shared(ctx, packageRoots, path, async () => {
          try {
            await lstat(path)
            return true
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
            throw e
          }
        })
      }),
    )
    const first = found.findIndex((item) => item.status === 'rejected' || item.value)
    if (first < 0) continue
    const hit = found[first]
    if (hit.status === 'rejected') throw hit.reason
    const dir = batch[first]
    const path = join(dir, name)
    if (
      path !== expected ||
      !/^[a-zA-Z0-9_-]+\/(?:[\w-]+\/)*_[\w-]+\.scss$/.test(url) ||
      (await shared(ctx, dirs, dirname(from), () => readdir(dirname(from)))).some(
        (entry) => entry.toLowerCase() === name.toLowerCase(),
      )
    )
      throw Error('Ambiguous package partial')
    const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
    if (pkg.exports || pkg.name !== name) throw Error('Custom package resolution')
    return join(dir, url)
  }
  return local
}
const slotCompilers: typeof compilers = new WeakMap()
const slotClosures: typeof closures = new WeakMap()
async function identity(ctx: Context, source: string, filename: string, version: string, runtime = false) {
  const { root, css, resolve: config } = ctx.config
  const opts = css.preprocessorOptions?.scss ?? {}
  if (
    !ctx.options.cache ||
    process.env.SASS_PATH ||
    source.length > 65536 ||
    Object.keys(opts).some((k) => k !== 'silenceDeprecations' && k !== 'quietDeps') ||
    config.alias.some((a) => !['/^\\/?@vite\\/env/', '/^\\/?@vite\\/client/'].includes(String(a.find)))
  )
    return
  const cache = runtime ? slotCompilers : compilers
  let info = cache.get(ctx)
  if (!info) {
    info = compilerInfo(root, runtime)
    cache.set(ctx, info)
  }
  const pkg = await info
  if (!pkg) return
  const { compiler } = pkg
  const facts = sassFacts(source)
  const walk = async () => {
    const inputs = new Map<string, string>()
    let bytes = 0
    let extendsSelectors = false
    async function visit(facts: ReturnType<typeof sassFacts>, from: string, depth: number): Promise<void> {
      if (depth > 10 || inputs.size > 64 || (bytes += facts.length) > 1024 * 1024)
        throw Error('Sass dependency budget')
      if (facts.extendsSelectors) extendsSelectors = true
      // Read siblings in small batches, but fold in the original DFS order
      // to retain the existing index keys and transitive invalidation.
      for (let i = 0; i < facts.imports.length; i += 6) {
        const deps = await Promise.all(
          facts.imports.slice(i, i + 6).map(async (url) => {
            const path = runtime
              ? await runtimePath(ctx, from, url)
              : url.startsWith('/')
                ? resolve(root, '.' + url)
                : resolve(dirname(from), url)
            const dep = await shared(ctx, resolved, path, () => partial(ctx, path))
            return { path, dep }
          }),
        )
        for (const { path, dep } of deps) {
          if (inputs.has(dep.file)) continue
          inputs.set(dep.file, dep.digest)
          await visit(dep.facts, path, depth + 1)
        }
      }
    }
    await visit({ ...facts, length: 0, extendsSelectors: false }, filename, 0)
    return { inputs, bytes, extendsSelectors }
  }
  const [first] = facts.imports
  const deps =
    facts.imports.length === 1 && first.startsWith('/')
      ? await shared(ctx, runtime ? slotClosures : closures, first, walk)
      : await walk()
  if (deps.bytes + facts.length > 1024 * 1024) return
  const { inputs } = deps
  const extendsSelectors = facts.extendsSelectors || deps.extendsSelectors
  const key = fingerprint(
    JSON.stringify(['scss-layout-v1', version, compiler, pkg.version, opts, filename, source, [...inputs]]),
  )
  return { key, inputs, extendsSelectors, embedded: pkg.embedded }
}
export async function probeScss(ctx: Context, source: string, filename: string) {
  const { preprocessCSS, version } = await import('vite')
  const plan = await identity(ctx, source, filename, version).catch(() => undefined)
  if (plan) {
    const hit = await ctx.encoder.analysis.get<string>(plan.key)
    if (typeof hit === 'string') {
      ctx.bridges.scssHits++
      return hit
    }
  }
  const { code, deps } = await preprocessCSS(source, filename + '.scss', ctx.config)
  if (
    plan &&
    deps &&
    deps.size === plan.inputs.size &&
    [...deps].every((d) => plan.inputs.has(d)) &&
    // Pseudo-elements often use an empty string for decoration. Only
    // whitespace-only literals are safe here. Never persist page copy.
    !/(?:url\s*\(|@import\b|(?:^|[;{\s])content\s*:(?!\s*(?:"[ \t]*"|'[ \t]*')\s*[;}])|data:|https?:)/i.test(
      code,
    )
  )
    ctx.encoder.analysis.put(plan.key, code)
  return code
}

// Import-only Vue blocks often load the same variable and mixin library
// dozens of times. A previous hit can move verification to the first block.
// Share only a fresh, independently checked empty/comment-only result.
// Never feed text from the persistent analysis cache back into a module.
type Theme = {
  code: string
  deps: string[]
  extendsSelectors: boolean
  verified?: boolean
  batched?: boolean
}
const themes = new WeakMap<Context, Map<string, Promise<Theme | undefined> | null>>()

async function noPostcss(ctx: Context, searchForWorkspaceRoot: typeof import('vite').searchForWorkspaceRoot) {
  const stop = resolve(searchForWorkspaceRoot(ctx.config.root))
  for (let dir = resolve(ctx.config.root); ; dir = dirname(dir)) {
    const names = await readdir(dir)
    if (names.some((name) => /^(?:\.postcssrc|postcss\.config)(?:\.|$)/i.test(name))) return
    if (
      names.includes('package.json') &&
      'postcss' in JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    )
      return
    if (dir === stop) break
    if (dir === dirname(dir)) return
  }
  return true
}
const plainCss = new WeakMap<Context, Promise<boolean | undefined>>()

// Only the private thumbnail measurement is reusable. Vite still compiles
// the real stylesheet. Require agreement with its actual dependency set.
export async function slotProof(ctx: Context, source: string, filename: string, selector: string) {
  const css = ctx.config.css
  if (
    !ctx.options.cache ||
    css.postcss ||
    css.transformer === 'lightningcss' ||
    ctx.config.resolve.preserveSymlinks ||
    /\.module\.scss$/.test(filename)
  )
    return
  const { version, searchForWorkspaceRoot } = await import('vite')
  if (!plainCss.has(ctx)) plainCss.set(ctx, noPostcss(ctx, searchForWorkspaceRoot))
  if (!(await plainCss.get(ctx))) return
  const plan = await identity(ctx, source, filename, version, true)
  if (!plan) return
  return {
    embedded: plan.embedded,
    key: fingerprint(JSON.stringify(['slot-v1', plan.key, selector, ctx.options.highDpr])),
    matches: (deps?: Set<string>) =>
      (deps?.size ?? 0) === plan.inputs.size && (!deps || [...deps].every((d) => plan.inputs.has(d))),
  }
}

async function checkTheme(ctx: Context, source: string, id: string): Promise<Theme | undefined> {
  const { preprocessCSS, version, searchForWorkspaceRoot } = await import('vite')
  const standalone = !id.includes('?') && !!ctx.runtime?.schedule
  const plan = await identity(ctx, source, id.split('?')[0], version, standalone)
  if (!plan?.inputs.size || (standalone && (!plan.embedded || plan.extendsSelectors))) return
  // Vite keys its Sass resolver by the resolved config. A cloned config
  // can use a fallback compiler tied to a previous project in this process.
  // Don't run an application's PostCSS transforms twice.
  if (!(await noPostcss(ctx, searchForWorkspaceRoot))) return
  const { code, deps } = await preprocessCSS(source, id, ctx.config)
  if (!deps || deps.size !== plan.inputs.size || [...deps].some((d) => !plan.inputs.has(d))) return
  // A standalone import may emit real rules. Replay all of them for
  // every consumer, after verifying a stable second Sass pass. Only the
  // minified build path accepts whitespace between adjacent rules.
  if (standalone) {
    if (code.length > 65536 || !plainRules(code)) return
    const second = await preprocessCSS(code, id, ctx.config)
    if (second.deps?.size || normalizeRules(code) !== normalizeRules(second.code)) return
    return { code, deps: [...deps], extendsSelectors: false }
  }
  if (code.length > 8192 || /[#$\\{}@]/.test(code) || code.replace(/\/\*[\s\S]*?\*\//g, '').trim()) return
  return { code, deps: [...deps], extendsSelectors: plan.extendsSelectors }
}

function plainRules(css: string) {
  return !/[\\$]|#\{|\/\/|@(?!(?:media|supports)\s)|(?:url|v-bind)\s*\(/i.test(
    css.replace(/\/\*[\s\S]*?\*\//g, ''),
  )
}
function normalizeRules(css: string) {
  return css.trim().replace(/}\n{2,}/g, '}\n')
}

// Group only live requests from this build. A batch has one verified
// theme and independent blocks reading its symbols.
// Neither compiler input nor emitted CSS is stored in the project index.
type Rule = { body: string; done: (value?: Theme) => void }
const groups = new WeakMap<Theme, Rule[]>()
function independent(body: string) {
  if (
    /[^\x20-\x7e\t\n\r]/.test(body) ||
    !body.endsWith('}') ||
    !/[$@]/.test(body) ||
    /["'`\\]|\/[*/]|#\{|!\s*global|@(?!(?:include|media)\s)|\$[\w-]+\s*:|(?:url|v-bind|random|unique[-_]id)\s*\(/i.test(
      body,
    )
  )
    return false
  const stack: string[] = []
  for (const c of body) {
    if (c === '{' || c === '(' || c === '[') stack.push(c)
    if (c === '}' && stack.pop() !== '{') return false
    if (c === ')' && stack.pop() !== '(') return false
    if (c === ']' && stack.pop() !== '[') return false
  }
  return !stack.length
}

async function compileGroup(ctx: Context, id: string, source: string, theme: Theme, rows: Rule[]) {
  if (rows.length < 3) return
  const { preprocessCSS } = await import('vite')
  const marker = '/*! assettally-split */'
  const joined = rows.map((r) => r.body).join('\n' + marker + '\n')
  const { code, deps } = await preprocessCSS(source + '\n' + marker + '\n' + joined, id, ctx.config)
  if (
    !deps ||
    deps.size !== theme.deps.length ||
    !theme.deps.every((d) => deps.has(d)) ||
    code.length > 512 * 1024
  )
    return
  const pieces = code.split(marker)
  if (pieces.length !== rows.length + 1 || pieces.shift()!.trim() !== theme.code.trim()) return
  // Vite still runs its own Sass and scoped CSS transforms. Admit only
  // plain CSS which survives a second Sass pass unchanged.
  if (
    id.includes('?')
      ? /[\\$]|#\{|\/\/|@(?!(?:media|supports)\s)|(?:url|v-bind)\s*\(/i.test(code)
      : !plainRules(code)
  )
    return
  // Expanded Sass can add a blank line between adjacent rules on a
  // second pass. Only ignore that boundary in minified builds.
  const normalize = (css: string) =>
    ctx.config.build.cssMinify ? css.trim().replace(/}\n{2,}/g, '}\n') : css.trim()
  const second = await preprocessCSS(code, id, ctx.config)
  const checked = second.code.split(marker)
  if (
    second.deps?.size ||
    checked.length !== rows.length + 1 ||
    normalize(checked.shift()!) !== normalize(theme.code)
  )
    return
  return pieces.map((css, i) =>
    normalize(css) !== normalize(checked[i])
      ? undefined
      : {
          code: theme.code + '\n' + css.trim(),
          deps: theme.deps,
          extendsSelectors: false,
          batched: true,
        },
  )
}

function group(ctx: Context, id: string, source: string, theme: Theme, body: string) {
  return new Promise<Theme | undefined>((done) => {
    let rows = groups.get(theme)
    if (!rows) {
      const batch: Rule[] = []
      rows = batch
      groups.set(theme, batch)
      setImmediate(async () => {
        groups.delete(theme)
        const result = await compileGroup(ctx, id, source, theme, batch).catch(() => undefined)
        if (result?.some(Boolean)) ctx.themeBatches = (ctx.themeBatches ?? 0) + 1
        batch.forEach((row, i) => row.done(result?.[i]))
      })
    }
    if (rows.length >= 64) return done(undefined)
    rows.push({ body, done })
  })
}

// Allow a literal rule suffix that cannot reference a Sass variable,
// function or mixin. Always leave that suffix to the normal Vite pipeline.
export async function sharedTheme(ctx: Context, code: string, id: string): Promise<Theme | undefined> {
  const end = code.indexOf(';') + 1
  const source = code.slice(0, end)
  const suffix = code.slice(end)
  if (!end) return
  if (!/^[\s\w.%{}:;!-]*$/.test(suffix)) {
    if (
      !(ctx.batchThemes || (!id.includes('?') && ctx.runtime?.schedule)) ||
      /position\s*:\s*fixed/.test(suffix) ||
      !independent(suffix.trim())
    )
      return
    const theme = await lookup(ctx, source, id, false)
    if (!theme || theme.extendsSelectors) return
    return group(ctx, id, source, theme, suffix.trim())
  }
  const theme = await lookup(ctx, source, id, !suffix.trim())
  if (!theme || (suffix.trim() && theme.extendsSelectors)) return
  return { ...theme, code: theme.code + suffix }
}
async function lookup(ctx: Context, source: string, id: string, importOnly: boolean) {
  const table = themes.get(ctx) ?? new Map<string, Promise<Theme | undefined> | null>()
  themes.set(ctx, table)
  const known = table.get(source)
  if (known) return known
  const key = fingerprint((id.includes('?') ? 'theme-repeat-v1:' : 'sheet-repeat-v1:') + source)
  const first = known === undefined
  if (first) {
    if (table.size >= 16) return
    table.set(source, null)
    // This hint only schedules a fresh compile. Never use cached Sass
    // output or dependency paths in Vite, even on an exact source match.
    if (!importOnly || (await ctx.encoder.analysis.get(key)) !== true || table.get(source)) return
  }
  const pending = checkTheme(ctx, source, id).catch(() => undefined)
  table.set(source, pending)
  const theme = await pending
  if (!theme) return
  if (!first) ctx.encoder.analysis.put(key, true)
  return first ? { ...theme, verified: true } : theme
}
