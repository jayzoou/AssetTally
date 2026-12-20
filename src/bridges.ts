import { schedule, warmHero } from './hero.js'
import { fingerprint } from './analysis-cache.js'
import { readSmall as readFile } from './cache-files.js'
import { realpath, stat } from 'node:fs/promises'
import { parseSfc as parse } from './vue.js'
import { traverseFast } from './visitors.js'
import type { Hop } from './components.js'
import { componentLayout, type StyleCache } from './component-layout.js'
import {
  planKey,
  setupProgram,
  bindings,
  jsxFrames,
  namedAsset,
  type Frame,
  vueSites,
  jsxSites,
  program,
  type ComponentCall,
  type Site,
} from './sources.js'
import { inside, slash, sourceAsset, type Context, type Resolver } from './transform.js'
import type { Layout } from './layout.js'
import { minimumBytes } from './threshold.js'
import type { Result } from './images.js'
import { relative } from 'node:path'

type Plan = { meta: string; hint?: Layout; result: Result }
type Patch = { source: string; edits: Map<number, Set<string>> }
export type Bridges = {
  emptyVue: Map<string, string>
  emptyJsx: Map<string, string>
  moduleSkips: number
  waiting: Map<string, Set<Promise<void>>>
  pending: Set<Promise<void>>
  earlyImages: number
  concurrentPlans: number
  earlyCovers?: number
  scheduledCollections: number
  galleryLane?: Promise<void>
  sharedLayouts: number
  routedSkips?: number
  bypassedModules: number
  reactLayouts?: WeakMap<Hop['port'], { sheets: number; result: Promise<Layout | undefined> }>
  vueHits: number
  scssHits: number
  parents: Map<string, Frame | null>
  coverParents: Map<string, Set<Frame['item'] | null>>
  patches: Map<string, Patch>
  calls: Map<string, { source: string; plans: Map<string, Plan> }>
  styles: StyleCache
}

// Selection data travels separately from the original string prop. Each
// component declares the extra prop so Vue won't fall through to a wrapper.
// A shared leaf can receive both static and fully dynamic callers.
function connect(bridges: Bridges, { port, file, target }: Hop) {
  const patch = bridges.patches.get(file) ?? { source: port.source, edits: new Map<number, Set<string>>() }
  const insert = (offset: number, text: string) => {
    const at = patch.edits.get(offset) ?? new Set<string>()
    at.add(text)
    patch.edits.set(offset, at)
  }
  if (port.declare) insert(...port.declare)
  if (file.endsWith('.vue'))
    insert(port.offset, target ? ':' + target + '="' + port.read + '" ' : 'v-bind="' + port.read + ' || {}" ')
  else insert(port.offset, target ? target + '={' + port.read + '} ' : '{...' + port.read + '} ')
  bridges.patches.set(file, patch)
}

async function plan(
  ctx: Context,
  id: string,
  code: string,
  resolver: Resolver,
  site: Site,
  call: ComponentCall,
  hops: Hop[],
  gallery: boolean,
) {
  const forward = site.forward!
  if (!hops.length || forward.ignore === true || call.attrs.some((a) => a.name.startsWith('assetTallyMeta_')))
    return
  const src = site.attrs[0]
  const asset = await sourceAsset(ctx.config, src, id, resolver)
  if (!asset || !/\.(png|jpe?g)$/i.test(asset.asset) || ctx.protectedFiles.has(asset.path)) return
  const use = {
    asset: asset.asset,
    public: asset.public,
    kind: 'img' as const,
    importer: slash(relative(ctx.config.root, id)),
    via: forward.files,
    ignore: forward.ignore,
  }
  const { p, enabled } = ctx.options.decide(use, ctx.modern, true)
  if (!enabled.includes('responsive')) return
  const bytes = (await stat(asset.path)).size
  if (bytes < minimumBytes(p)) return
  // A container can live outside the forwarding chain. Resolve it while
  // the prepass still owns its resolver, before handing off the CSS probe.
  if (!p.sizes && ctx.options.autoSizes && call.container && id.endsWith('.vue'))
    await resolver(call.container, id).catch(() => undefined)
  await schedule(ctx, [id, ...hops.map((h) => h.file)], async () => {
    const hint =
      !p.sizes && ctx.options.autoSizes ? await componentLayout(ctx, id, call, hops, resolver) : undefined
    if (!hint && !p.sizes) {
      // A fixed URL may warm a load-gated root image. Only patch the
      // forwarding chain after confirming the actual replacement is small.
      if (ctx.critical.rootHero !== id || forward.ignore || forward.preserve || src.data) return
      const { gatedImage, smallHero } = await import('./route-hero.js')
      const direct = ctx.options.decide(use, ctx.modern, false)
      if (!direct.enabled.length || !direct.p.priority || !gatedImage(code, call, hops)) return
      const image = await ctx.encoder.optimize(
        asset.path,
        direct.p,
        undefined,
        false,
        undefined,
        asset.public && ctx.config.build.copyPublicDir,
        direct.autoPhoto,
      )
      if (!smallHero(image)) return
      if (ctx.critical.gated) {
        ctx.critical.rootHero = undefined
        return
      }
      ctx.critical.gated = { source: code, offset: src.start, meta: hops[0].port.name }
      for (const hop of hops) connect(ctx.bridges, hop)
      return
    }
    // Only pay worker startup for a verified responsive collection
    // with a substantial image. coordinate also checks CPUs, cache and
    // queue ownership. All early plans wait for the same handoff.
    if (gallery && src.data?.kind === 'map' && bytes >= 256 * 1024)
      ctx.bridges.galleryLane ??= ctx.encoder.coordinate().catch(() => {})
    if (ctx.bridges.galleryLane) await ctx.bridges.galleryLane
    ctx.bridges.concurrentPlans++
    const result = await ctx.encoder.optimize(
      asset.path,
      p,
      hint,
      forward.preserve,
      undefined,
      asset.public && ctx.config.build.copyPublicDir,
    )
    // Reuse negative small-image decisions too. A second pass without the
    // component's layout could otherwise give the same URL a different policy.
    if (result.variants?.length) {
      for (const hop of hops) connect(ctx.bridges, hop)
    } else if (
      !result.threshold &&
      !(typeof p.maxPublicBytes === 'number' && result.publicBudget !== undefined && result.full)
    )
      return
    const owner = ctx.bridges.calls.get(id) ?? { source: code, plans: new Map<string, Plan>() }
    owner.plans.set(planKey(src), {
      meta: hops[0].port.name,
      hint,
      result: forward.preserve ? { ...result, full: undefined } : result,
    })
    ctx.bridges.calls.set(id, owner)
  })
}

// Discover reachable, literal ESM imports before any framework transform.
// Recording a connection while transforming the caller would be order
// dependent when a different entry already compiled the shared child.
async function collectParents(
  ctx: Context,
  id: string,
  ast: import('@babel/types').File,
  resolver: Resolver,
) {
  // Only named imports through .js/.ts barrels can contribute a parent
  // among named bindings. Re-check that condition on every cache hit.
  let guards: Set<string> | undefined = new Set()
  const imports = bindings([ast])
  if (
    !Array.from(imports).some(
      ([name, imp]) => /^[A-Z]/.test(name) && imp.value && /^(?:[./]|@\/|~\/)/.test(imp.value),
    )
  )
    return guards
  const { resolveClasses } = await import('./columns.js')
  const frames = jsxFrames(ast)
  const root = ctx.config.root
  const parents = ctx.bridges.parents
  await resolveClasses(ast, root, id, resolver, frames)
  for (const { item, parent } of frames.values()) {
    const imp = imports.get(item.tag)
    if (!imp?.value || !/^[A-Z]/.test(item.tag) || !/^([./]|@\/|~\/)/.test(imp.value)) continue
    try {
      if (!imp.symbol) guards = undefined
      else guards?.add(imp.value)
      let path = await resolver(imp.value, id)
      if (path && /\.[jt]s$/.test(path)) guards = undefined
      if (!path || !inside(root, path)) continue
      if (imp.symbol) {
        if (!/\.[jt]s$/.test(path)) continue
        const barrel = await realpath(path)
        if (
          !inside(root, barrel) ||
          /\/(?:node_modules|\.git)\//.test(slash(barrel)) ||
          (await stat(barrel)).size > 512 * 1024
        )
          continue
        const target = namedAsset(await readFile(barrel, 'utf8'), barrel, imp.symbol)
        if (!target?.startsWith('.')) continue
        path = await resolver(target, barrel)
      }
      if (!path || !inside(root, path) || !/\.[jt]sx$/.test(path)) continue
      if (ctx.options.highDpr) {
        const table = ctx.bridges.coverParents
        const seen = table.get(path) ?? new Set<Frame['item'] | null>()
        seen.add(
          !item.unsafe && !item.attrs.some((a) => /^(?:className|style|width|height)$/.test(a.name))
            ? (parent?.item ?? null)
            : null,
        )
        table.set(path, seen)
      }
      const unique = !parents.has(path) && parent && !item.unsafe && !item.attrs.length
      parents.set(path, unique ? parent : null)
    } catch {
      guards = undefined
      /* The component can still use its local layout. */
    }
  }
  return guards
}

export async function prepareBridges(ctx: Context, inputs: string[], resolver: Resolver) {
  const root = ctx.config.root
  // Resolve each importer/specifier pair once in this prepass. Framework
  // transforms and subsequent builds still resolve against the current graph.
  const original = resolver
  const hits = new Map<string, ReturnType<Resolver>>()
  resolver = (url, from) => {
    const key = from + '\0' + url
    const cached = hits.get(key)
    if (cached) return cached
    const result = original(url, from)
    if (hits.size < 2048) hits.set(key, result)
    return result
  }
  // Bound simultaneous resolver and layout probes separately from encoding.
  const active = new Set<Promise<void>>()
  const collections = new Set<Promise<unknown>>()
  const runtime = ctx.runtime
  const queue = new Set(inputs.filter((x) => /\.[jt]sx?$/.test(x)))
  // Read ahead within a bounded window. Preserve graph traversal and patch
  // order even when later siblings happen to finish their I/O first.
  const pendingFiles = new Map<string, ReturnType<typeof readModule>>()
  async function readModule(path: string) {
    if (!inside(root, path) || !/\.(?:[jt]sx?|vue)$/.test(path)) return
    const id = await realpath(path)
    if (!inside(root, id) || /\/(?:node_modules|\.git|\.assettally)\//.test(slash(id))) return
    const info = await stat(id)
    if (!info.isFile() || info.size > 512 * 1024) return
    return { id, code: await readFile(id, 'utf8') }
  }
  // The set iterator sees newly appended imports until it reaches the end.
  // Stop at the current size so the window can grow as edges are discovered.
  const ahead = queue.values()
  let scheduled = 0
  function fillWindow() {
    while (pendingFiles.size < 8 && scheduled < queue.size && scheduled < 1024) {
      const path = ahead.next().value!
      scheduled++
      pendingFiles.set(
        path,
        readModule(path).catch(() => undefined),
      )
    }
  }
  let scssBlocks = 0
  const seen = new Set<string>()
  const roots = new Set<string>()
  let remaining = 1024 * 1024
  fillWindow()
  for (const path of queue) {
    if (seen.size >= 1024) break
    try {
      const source = await (pendingFiles.get(path) ?? readModule(path))
      pendingFiles.delete(path)
      fillWindow()
      if (!source || seen.has(source.id)) continue
      const { id, code } = source
      seen.add(id)
      const vue = id.endsWith('.vue')
      if (vue && /<style\b[^>]*\blang=["']scss["']/.test(code)) scssBlocks++
      if (vue && id === ctx.critical.rootView) {
        const { firstHero } = await import('./route-hero.js')
        ctx.critical.rootHero = await firstHero(code, id, resolver).catch(() => undefined)
      }
      if (vue) await warmHero(ctx, id, code).catch(() => {})
      // A static application root can own the global Tailwind import.
      // Do not promote styles from lazy routes or scoped SFC blocks.
      if (roots.has(id) && !vue && ctx.options.autoSizes && /\.css['"]/.test(code)) {
        const { moduleSheets } = await import('./layout.js')
        const styles = await moduleSheets(root, id, code, ctx.styles, resolver)
        if (styles.some((s) => s.utilities && s.preflight))
          for (const sheet of styles) if (!ctx.styles.global.includes(sheet)) ctx.styles.global.push(sheet)
      }
      const props =
        ctx.options.componentResponsive &&
        /<[A-Z]|<[a-z]+-/.test(code) &&
        (code.includes('=') || code.includes('...')) &&
        (vue || /<[A-Z][\w.-]*\s+[^<>]*?(?:=|\{\s*\.\.\.|\/\*)/.test(code) || code.includes('/*'))
      const parents =
        id.endsWith('x') &&
        ctx.options.containerSizes &&
        /<[A-Z]/.test(code) &&
        ctx.styles.global.some((s) => s.utilities)
      const layout =
        runtime &&
        ctx.options.runtimeResponsive &&
        ctx.options.autoSizes &&
        id.endsWith('x') &&
        /<(?:Avatar|Thumb|Icon)/.test(code)
          ? await import('./runtime-layout.js')
          : undefined
      let fact: import('./runtime-layout.js').SlotFact | undefined
      const canSummarize = !roots.has(id) && id !== inputs[0] && !(runtime && code.includes('.json'))
      type GraphFacts = {
        edges: string[]
        empty: boolean
        guards?: string[]
        fact?: import('./runtime-layout.js').SlotFact
      }
      const slot =
        canSummarize && ctx.project
          ? await ctx.project.module<GraphFacts>(
              'graph',
              id,
              code,
              (parents ? 'parents-v1' : '') + (layout ? 'slot-v1' : ''),
            )
          : undefined
      const summary = slot?.facts
      const saved = summary?.edges
      let simple =
        typeof summary?.empty === 'boolean' &&
        Array.isArray(saved) &&
        saved.every((u) => typeof u === 'string')
      let guards: Set<string> | undefined = new Set()
      if (simple && layout) simple = layout.validSlot(summary?.fact)
      if (simple && parents) {
        const check = summary?.guards
        simple = Array.isArray(check) && check.every((u) => typeof u === 'string' && saved!.includes(u))
        if (simple)
          for (const url of check!) {
            const target = await resolver(url, id).catch(() => null)
            if (target === null || (target && /\.[jt]s$/.test(target))) {
              simple = false
              break
            }
          }
      }
      if (simple && ctx.project) {
        ctx.project.stats.graphHits++
        if (parents) ctx.project.stats.parentSkips++
        if (layout && runtime) {
          layout.rememberSlot(runtime.slots, id, summary!.fact!)
          ctx.project.stats.slotHits++
        }
      }
      const descriptor =
        vue && !simple ? parse(code, { filename: id, sourceMap: false }).descriptor : undefined
      const scripts = descriptor ? [descriptor.script?.content, descriptor.scriptSetup?.content] : [code]
      const imports = new Set<string>(simple ? saved : [])
      let parsed: import('./sources.js').ParsedJsx | undefined
      if (!simple)
        for (const script of scripts) {
          if (!script || (!/(?:import|export)\b/.test(script) && !(runtime && script.includes('.json'))))
            continue
          const collect = runtime && script.includes('.json')
          // A plain ESM dependency with no JSON loader needs only its
          // literal imports. Re-resolve them each build to honor aliases.
          const edgeKey =
            !slot && !collect && !vue && !id.endsWith('x')
              ? fingerprint('esm:' + id.slice(-3) + '\0' + script)
              : undefined
          if (edgeKey) {
            const edges = await ctx.encoder.analysis.get<string[]>(edgeKey)
            if (Array.isArray(edges) && edges.every((u) => typeof u === 'string')) {
              for (const value of edges) imports.add(value)
              continue
            }
          }
          // Share the exact SFC setup AST with the template/data visitors.
          // Unknown script dialects keep the permissive dependency parser.
          const setup = descriptor?.scriptSetup
          let ast: import('@babel/types').File | undefined
          if (setup && setup.content === script && /^(?:js|ts|tsx)?$/.test(setup.lang ?? '')) {
            try {
              ast = setupProgram(setup)
            } catch {
              // Keep following imports in SFCs with a custom script transform.
            }
          }
          const prior = !vue && id.endsWith('.tsx') ? ctx.parsed?.get(id) : undefined
          if (prior?.code === script) ast = prior.file
          ast ??= program(script, vue || /\.tsx?$/.test(id), vue || id.endsWith('x'))
          if (!vue && id.endsWith('x')) {
            parsed = { code, file: ast }
            if (layout && runtime) {
              fact = layout.slotFact(ast)
              layout.rememberSlot(runtime.slots, id, fact)
            }
            if (
              inputs.length === 1 &&
              id === inputs[0] &&
              /\bcreateRoot\s*\(/.test(code) &&
              /<App\b/.test(code)
            ) {
              const app = bindings([ast]).get('App')
              if (app?.value && !app.symbol && /^(?:[./]|@\/|~\/)/.test(app.value)) {
                const child = await resolver(app.value, id).catch(() => undefined)
                if (child) roots.add(child)
              }
            }
            // Bounded, build-local AST reuse. Match the complete source again
            // at transform time because earlier plugins may have rewritten it.
            if (
              code.length <= remaining &&
              ctx.parsed &&
              ctx.parsed.size < 48 &&
              /<(?:img\b|[A-Z])/.test(code)
            ) {
              ctx.parsed.set(id, parsed)
              remaining -= code.length
            }
          }
          if (parents) guards = await collectParents(ctx, id, ast, resolver)
          const json = collect ? await import('./runtime.js') : undefined
          traverseFast(ast, (n) => {
            if (json && n.type === 'CallExpression') json.collectJSON(ctx.runtime!, n, script)
            if (
              (n.type === 'ImportDeclaration' && n.importKind !== 'type') ||
              n.type === 'ExportNamedDeclaration' ||
              n.type === 'ExportAllDeclaration'
            ) {
              if (n.source) imports.add(n.source.value)
            } else if (
              n.type === 'CallExpression' &&
              n.callee.type === 'Import' &&
              n.arguments[0]?.type === 'StringLiteral'
            )
              imports.add(n.arguments[0].value)
          })
          if (edgeKey)
            ctx.encoder.analysis.put(
              edgeKey,
              [...imports].filter((u) => /^(?:[./]|@\/|~\/)/.test(u) && !/[?#\0]/.test(u)),
            )
        }
      const local: string[] = []
      for (const url of imports) {
        if (
          !/^(?:[./]|@\/|~\/)/.test(url) ||
          /[?#\0]/.test(url) ||
          (/\.\w+$/.test(url) && !/\.(vue|[jt]sx?)$/.test(url))
        )
          continue
        local.push(url)
      }
      // An import list alone cannot replace component analysis. Cache it
      // for JSX callers only once we prove there are no component jobs.
      const save = (empty: boolean) => {
        if (!slot) return
        if (!parents) slot.save({ edges: local, empty, fact })
        else if (guards && [...guards].every((u) => local.includes(u)))
          slot.save({ edges: local, empty, fact, guards: [...guards] })
      }
      if (!simple && (vue || !props)) save(false)
      if (simple && vue) ctx.bridges.vueHits++
      for (let i = 0; i < local.length; i += 8) {
        const deps = await Promise.all(
          local.slice(i, i + 8).map((u) => resolver(u, id).catch(() => undefined)),
        )
        for (const dep of deps) if (dep) queue.add(dep)
        fillWindow()
      }
      if (!props || (!vue && !id.endsWith('x'))) continue
      // A negative result applies only to this exact input and component
      // pass. Native images and framework rewrites are still visited.
      const markEmpty = () => (vue ? ctx.bridges.emptyVue : ctx.bridges.emptyJsx).set(id, fingerprint(code))
      if (simple && summary?.empty) {
        ctx.bridges.moduleSkips++
        markEmpty()
        continue
      }
      // Only an imported default component in <script setup> is eligible
      // for Vue prop forwarding. Native images still run at transform time.
      if (descriptor && !descriptor.scriptSetup?.content.includes('import')) {
        markEmpty()
        save(true)
        continue
      }
      const calls: ComponentCall[] = []
      let ast: import('@babel/types').File | undefined
      if (vue) vueSites(code, id, calls)
      else
        jsxSites(
          code,
          id.endsWith('.tsx'),
          calls,
          (file) => {
            ast = file
          },
          parsed,
        )
      let noJobs = !ctx.options.dataSources
      if (ast && !/(?:=\s*\{|\{\s*\.\.\.)/.test(code) && !code.includes('/*')) noJobs = true
      else if (ctx.options.dataSources) {
        const { dataSources } = await import('./data.js')
        noJobs = (await dataSources(ctx, id, code, [], calls, ast, resolver, true)) === 'no-jobs'
      }
      if (noJobs && !calls.length) {
        markEmpty()
        save(true)
      }
      if (calls.length) {
        const mapped = new Set<string>()
        if (!vue)
          for (const call of calls)
            for (const a of call.attrs)
              if (a.data?.kind === 'map' && a.value && /\.(?:png|jpe?g)$/i.test(a.value)) mapped.add(a.value)
        const { forwardedSites } = await import('./components.js')
        const trace = () =>
          forwardedSites(ctx, id, code, calls, resolver, async (site, call, hops) => {
            if (id === ctx.critical.rootHero && calls.length !== 1) ctx.critical.rootHero = undefined
            while (active.size >= 2) await Promise.race(active)
            const pending = plan(ctx, id, code, resolver, site, call, hops, mapped.size >= 4)
              .catch(() => {})
              .finally(() => {
                active.delete(pending)
              })
            active.add(pending)
          })
        // For a React collection, trace the child and queue its images
        // while discovering independent modules. Keep Vue's route order.
        if (mapped.size > 1) {
          if (collections.size >= 2) await Promise.race(collections)
          ctx.bridges.scheduledCollections++
          const task = trace()
            .catch(() => undefined)
            .finally(() => collections.delete(task))
          collections.add(task)
        } else await trace()
      }
    } catch {
      /* Unknown modules retain the same-width forwarding path. */
    }
  }
  await Promise.all(collections)
  await Promise.all(active)
  // A sizeable JSON-driven JSX graph with independently compiled Sass
  // thumbnails can overlap a cold encoder with framework compilation.
  // Do not load Sharp or encode speculatively. The first real plan owns it.
  if (
    !scssBlocks &&
    seen.size >= 48 &&
    runtime?.roots.size &&
    runtime.slots.size >= 2 &&
    [...runtime.slots.values()].some((slot) => slot?.sheet.endsWith('.scss')) &&
    !ctx.bridges.pending.size &&
    ctx.enabled &&
    ctx.options.cache
  ) {
    runtime.schedule = ctx.encoder.analysis.hits ? 'cached' : 'cold'
    if (runtime.schedule === 'cold') await ctx.encoder.coordinate(true).catch(() => undefined)
  }
  if (!scssBlocks && !ctx.bridges.pending.size && !ctx.bridges.scheduledCollections)
    await warmCovers(ctx, resolver).catch(() => {})
  // In-flight probes share one compilation per component until the
  // final subscriber has produced its layout.
  const { pending, styles } = ctx.bridges
  // Classic Sass can keep the JS thread busy between consecutive Sharp
  // calls. Avoid paying for another isolate in small or cached builds.
  ctx.batchThemes = scssBlocks >= 8
  if (scssBlocks >= 8 && pending.size >= 8 && ctx.enabled) await ctx.encoder.coordinate().catch(() => {})
  if (pending.size) void Promise.allSettled(pending).then(() => styles.clear())
  else styles.clear()
}

// The parent and data bindings of a native JSX loop are known only once
// every importer has been visited. Start a bounded group of covers while
// Vite compiles other modules. Never patch the template from this probe.
async function warmCovers(ctx: Context, resolver: Resolver) {
  const { options, config } = ctx
  if (
    !options.cache ||
    !ctx.encoder.canSpeculate() ||
    !options.dataSources ||
    !options.autoSizes ||
    !options.highDpr ||
    !options.containerSizes ||
    !config.publicDir ||
    !config.build.copyPublicDir ||
    !ctx.styles.global.some((s) => s.utilities && s.preflight) ||
    (await ctx.encoder.analysis.hasIndex())
  )
    return
  for (const [id, parsed] of ctx.parsed) {
    const { code, file } = parsed
    const parents = ctx.bridges.coverParents.get(id)
    if (
      !parents?.size ||
      parents.has(null) ||
      !code.includes('object-cover') ||
      !code.includes('<img') ||
      !code.includes('.map(') ||
      /no-assetta|\.s?css|<picture\b/i.test(code)
    )
      continue
    const sites = jsxSites(code, id.endsWith('.tsx'), undefined, undefined, parsed)
    if (
      sites.length !== 1 ||
      sites[0].protected ||
      sites[0].attrs.some((a) =>
        /^(?:srcset|sizes|data-src|data-srcset|usemap|integrity|crossorigin)$/i.test(a.name),
      ) ||
      sites[0].attrs.filter((a) => a.name === 'src').length !== 1
    )
      continue
    const { dataSources } = await import('./data.js')
    await dataSources(ctx, id, code, sites, undefined, file, resolver)
    if (sites.length < 4) continue
    const { coverGutter } = await import('./cover.js')
    const { inferLayout } = await import('./layout.js')
    const first = sites[0]
    first.coverGutter = coverGutter(file, first, parents)
    const hint = inferLayout(first, ctx.styles.global, true, ctx.styles.mount)
    if (!hint?.cappedCover || !hint.coverGutter) continue
    const run = new Map<string, () => Promise<void>>()
    let large = 0
    for (const site of sites.slice(0, 8)) {
      const src = site.attrs.find((a) => a.name === 'src')
      if (
        !src?.value ||
        src.data?.kind !== 'map' ||
        src.imported ||
        !/^\/[\w./-]+\.(?:png|jpe?g)$/i.test(src.value)
      )
        continue
      const asset = await sourceAsset(config, src, id, resolver)
      if (!asset?.public || run.has(asset.path) || ctx.protectedFiles.has(asset.path)) continue
      const d = options.decide(
        { asset: asset.asset, public: true, kind: 'img', importer: slash(relative(config.root, id)) },
        ctx.modern,
        false,
      )
      if (
        !d.enabled.includes('responsive') ||
        d.p.widths ||
        d.p.sizes ||
        d.p.strategy !== 'balanced' ||
        !d.p.highDpr ||
        !d.p.webp ||
        d.p.maxPublicBytes === 0 ||
        !d.p.maxVariants ||
        !d.p.maxVariantBytes
      )
        continue
      const bytes = (await stat(asset.path)).size
      if (bytes < Math.max(1024 * 1024, minimumBytes(d.p))) continue
      if (bytes >= 2 * 1024 * 1024 && /\.png$/i.test(asset.path)) large++
      run.set(asset.path, async () => {
        await ctx.encoder.optimize(asset.path, d.p, hint, false, undefined, true, d.autoPhoto)
      })
      if (run.size === 4) break
    }
    if (large >= 2 && run.size === 4) {
      await ctx.encoder.coordinate()
      ctx.bridges.earlyCovers = run.size
      for (const job of run.values()) await schedule(ctx, [], job)
    }
    return
  }
}
