import { Interactions } from './interactions.js'
import { ProjectCache } from './project-cache.js'
import { BuildClock } from './timing.js'
import { componentPreflight, literalHero } from './cost.js'
import { fingerprint } from './analysis-cache.js'
import { readSmall as readFile } from './cache-files.js'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Plugin, ResolvedConfig } from 'vite'
import { configure, type AssetTallyOptions } from './config.js'
import { preload } from './priority.js'
import { Encoder } from './images.js'
import { inside, nativeId, slash, resolveAsset, transformSites, type Context } from './transform.js'
import { inspectBundle, finish, reportDirectory } from './report.js'
import { validateVerify } from './verify-options.js'
export type { AssetTallyOptions, Rule, ImageOptions, Method, Ignore } from './config.js'
export type { VerifyOptions } from './verify.js'

export type { StaticOptions, StaticReport } from './static-pages.js'
export async function optimizeStaticPages(
  directory: string,
  options?: import('./static-pages.js').StaticOptions,
): Promise<import('./static-pages.js').StaticReport> {
  return (await import('./static-pages.js')).optimizeStaticPages(directory, options)
}

function inputFiles(c: ResolvedConfig) {
  const input = c.build.rollupOptions.input ?? 'index.html'
  return (typeof input === 'string' ? [input] : Object.values(input)).map((p) => resolve(c.root, p))
}

export function assetTally(settings: AssetTallyOptions = {}): Plugin {
  const options = configure(settings)
  if (settings.verify !== undefined && typeof settings.verify !== 'boolean') validateVerify(settings.verify)
  let c: ResolvedConfig
  let current: Context | undefined
  let clientChanged = false
  let start = 0
  let built: string | undefined
  let summary: import('./timing.js').BuildSummary | undefined
  let tmp: string | undefined
  let copies: Promise<import('./public-png.js').Copy[]> | undefined
  function timed<T, A extends unknown[], R>(
    stage: 'transform' | 'bundle' | 'html',
    fn: (this: T, ...args: A) => Promise<R>,
  ) {
    return async function (this: T, ...args: A) {
      const clock = current?.clock
      if (stage === 'bundle') clock?.next('bundle')
      const end = clock?.enter(stage)
      try {
        const result = await fn.apply(this, args)
        if (stage !== 'bundle' && result != null && settings.mode !== 'audit') clientChanged = true
        return result
      } finally {
        end?.()
        if (stage === 'bundle') clock?.next('output')
      }
    }
  }
  const isBuild = () => c.command === 'build' && !c.build.ssr && !c.build.lib && !c.build.watch && !c.isWorker
  return {
    name: 'assettally',
    enforce: 'pre',
    configResolved(config) {
      // Vite keys its Sass worker by this exact object. Normalize individual
      // filesystem keys only, never clone or modify the resolved config.
      c = config
    },
    async buildStart() {
      start = performance.now()
      summary = undefined
      built = undefined
      copies = undefined
      const plugins = c.plugins.map((p) => p.name).join(' ')
      // SidePages compiles the static HTML in a separate renderer. Its
      // client graph alone cannot safely change image URLs or attributes.
      const sidepages = c.plugins.some((p) => p.name === 'sidepages' || p.name.startsWith('sidepages:'))
      clientChanged = false
      const generator = sidepages
        ? 'sidepages'
        : c.plugins
            .map((p) => p.name)
            .find((n) =>
              /^(vite-react-static|vite-plugin-ssr|vite-ssg|astro|vitepress|nuxt|prerender)(:|$)/.test(n),
            )
            ?.split(':')[0]
      const hydration = !!(
        settings.ssg === 'external' ||
        generator ||
        c.build.ssr ||
        c.build.ssrManifest ||
        /(?:^|[ :_-])prerender(?:[ :_-]|$)/.test(plugins)
      )
      const supported =
        isBuild() &&
        !c.experimental.renderBuiltUrl &&
        !hydration &&
        !/vite-imagetools|vite-plugin-image-optimizer/.test(plugins)
      const targets = c.build.target
      const modern =
        !/legacy/.test(plugins) &&
        Array.isArray(targets) &&
        targets.every(
          (t) =>
            /^(?:es20(?:2\d|[3-9]\d)|chrome\d+|edge\d+|firefox\d+|(?:safari|ios)\d+(?:\.\d+)?)$/.test(t) &&
            (!/^(?:ios|safari)/.test(t) || parseFloat(t.replace(/^\D+/, '')) >= 15) &&
            (!/^(?:chrome|edge|firefox)/.test(t) || parseInt(t.replace(/^\D+/, '')) >= 80),
        )
      let cache = join(c.cacheDir, 'assettally')
      if (
        !inside(c.root, cache) ||
        /[\s,?#"'<>]/.test(relative(c.root, cache)) ||
        inside(resolve(c.root, c.build.outDir), cache) ||
        (c.publicDir && inside(c.publicDir, cache))
      )
        cache = join(c.root, '.assettally/cache')
      if (!options.cache && supported && settings.mode !== 'audit' && settings.images !== false) {
        try {
          cache = tmp = await mkdtemp(join(c.root, '.assettally-tmp-'))
        } catch {
          /* cannot stage files */
        }
      }
      const ctx: Context = {
        config: c,
        critical: {
          blocks: new Set(),
          heroes: new Set(),
          sheets: new Set(),
          routed: false,
          managed: false,
          candidates: [],
          texts: new Map(),
          readGroups: [],
          manifestGroups: [],
          logos: new Map(),
          loaders: new Map(),
          lateModules: new Set(),
          overlays: [],
          canvasStyles: new Map(),
          reservedCanvases: [],
          loaderProofs: new Map(),
          backgroundFiles: new Map(),
          lateImages: new Map(),
        },
        options,
        generator,
        signals: hydration
          ? [
              ...(generator ? ['plugin:' + generator] : []),
              ...(c.build.ssrManifest ? ['ssr-manifest'] : []),
              ...(settings.ssg === 'external' ? ['external'] : []),
            ]
          : [],
        hydration,
        hydrationSource: sidepages ? 'sidepages' : hydration ? 'ssr-or-prerender' : undefined,
        enabled: !!supported && !!(options.cache || tmp || settings.images === false),
        modern,
        encoder: new Encoder(cache, options.cache, options.report === 'detailed'),
        protectedFiles: new Set(),
        rows: [],
        emitted: new Set(),
        replacements: new Map(),
        pruned: [],
        components: new Map(),
        bridges: {
          emptyVue: new Map(),
          emptyJsx: new Map(),
          moduleSkips: 0,
          pending: new Set(),
          waiting: new Map(),
          earlyImages: 0,
          concurrentPlans: 0,
          scheduledCollections: 0,
          sharedLayouts: 0,
          bypassedModules: 0,
          vueHits: 0,
          scssHits: 0,
          coverParents: new Map(),
          parents: new Map(),
          patches: new Map(),
          calls: new Map(),
          styles: new Map(),
        },
        styles: { global: [], pages: new Map(), cache: new Map() },
        fastModules: 0,
        parsed: new Map(),
      }
      current = ctx
      if (ctx.enabled && options.cache) {
        ctx.styles.analysis = ctx.encoder.analysis
        ctx.project = new ProjectCache(
          ctx.encoder.analysis,
          c.root,
          JSON.stringify([c.mode, options.componentResponsive, options.dataSources, options.runtimeSources]),
        )
      }
      if (options.report === 'detailed' && isBuild()) {
        const clock = (ctx.clock = new BuildClock(start))
        ctx.encoder.optimize = clock.wrap('imageRequests', ctx.encoder.optimize)
      }
      if (!ctx.enabled) {
        ctx.clock?.next('modules')
        return
      }
      const interactions = (ctx.interactions = new Interactions())
      const sheetsToCheck: string[] = []
      const inputs = inputFiles(c)
      // Overlap HTML parser startup with the single entry read.
      const firstPage =
        inputs.length === 1 && inputs[0].endsWith('.html')
          ? readFile(inputs[0], 'utf8').catch(() => '')
          : undefined
      const { htmlSites } = await import('./markup.js')
      const single = inputs.length === 1
      if (
        single &&
        options.runtimeSources &&
        c.publicDir &&
        c.build.copyPublicDir &&
        /^\/(?!\/)[\w./-]*$/.test(c.base) &&
        !ctx.hydration
      )
        ctx.runtime = {
          slots: new Map(),
          roots: new Set(),
          plans: new Map(),
          modules: new Map(),
          files: 0,
          bindings: 0,
        }
      let mounts: ReturnType<typeof htmlSites>['mounts'] | undefined
      let entry: string | undefined
      const classic = new Set<string>()
      const inlineScripts = new Map<string, string>()
      const resolver: import('./transform.js').Resolver = async (url, from) => {
        const hit = await this.resolve(url, slash(from), { skipSelf: true })
        return hit && !hit.external ? nativeId(hit.id) : undefined
      }
      for (const id of inputs) {
        if (!id.endsWith('.html')) continue
        const code = await (firstPage ?? readFile(id, 'utf8').catch(() => ''))
        const doc = htmlSites(code, interactions)
        const { preloads, customBase, sheets, styles, blocks, heroes, sites, modules } = doc
        for (const style of styles) interactions.styles(style)
        for (const href of sheets) {
          if (!/^(?:\/\/|[\w-]+:)/.test(href))
            sheetsToCheck.push(
              resolve(href.startsWith('/') ? c.root : dirname(id), href.replace(/^\//, '').split(/[?#]/)[0]),
            )
        }
        if (single && sites.length) ctx.critical.document = { code, doc }
        if (single && !customBase) {
          if (
            modules.length === 1 &&
            !modules[0].managed &&
            /^[.\w/-]+\.[tj]sx?$/.test(modules[0].src) &&
            !modules[0].src.startsWith('//')
          ) {
            const src = modules[0].src
            mounts = doc.mounts
            entry = resolve(src.startsWith('/') ? c.root : dirname(id), src.replace(/^\//, ''))
            if (
              sites.some((s) => s.syntax === 'html') &&
              /\.[jt]s$/.test(entry) &&
              doc.scripts.length === 1 &&
              !doc.inlineScripts.length &&
              !/data-assettally-(?:swap|slide)|\son\w+\s*=/i.test(code) &&
              options.allowBlocking(slash(relative(c.root, entry))) &&
              inside(c.root, entry)
            ) {
              const { SwapPlan } = await import('./swap.js')
              interactions.swaps = new SwapPlan(entry)
            }
          }
          if (doc.canvasScripts.length && options.stabilize(slash(relative(c.root, id)))) {
            const { canvasStyles } = await import('./canvas.js')
            for (const script of doc.canvasScripts)
              canvasStyles(ctx.critical.canvasStyles, id, script, sheets)
          }
          ctx.critical.page = id
          ctx.critical.styleManaged =
            /<(?:link|style)\b[^>]*\b(?:media|integrity|nonce|disabled|onload|no-assetta(?:ll|ii)y)\b[^>]*>/i.test(
              code.replace(/<link\b[^>]*\bhref\s*=\s*["']https?:\/\/[^>]*>/gi, ''),
            ) || /content-security-policy/i.test(code)
          ctx.critical.blocks = blocks
          ctx.critical.heroes = heroes
          ctx.critical.managed =
            !!preloads.length ||
            sites.some((s) =>
              s.attrs.some((a) => a.name === 'fetchpriority' && a.value?.toLowerCase() === 'high'),
            )
          for (const href of sheets)
            ctx.critical.sheets.add(
              resolve(href.startsWith('/') ? c.root : dirname(id), href.replace(/^\//, '')),
            )
        }
        if (
          options.autoSizes &&
          !customBase &&
          (sheets.length || styles.length) &&
          (modules.length || sites.some((s) => s.syntax === 'html'))
        ) {
          const { loadSheets } = await import('./layout.js')
          const page = await loadSheets(c.root, id, ctx.styles, resolver, sheets, styles)
          ctx.styles.pages.set(resolve(id), page)
          if (single) ctx.styles.global.push(...page)
        }
        if (customBase) ctx.enabled = false
        for (const url of preloads) {
          const asset = await resolveAsset(c, url, id, async () => undefined)
          ctx.protectedFiles.add(asset?.path ?? '*')
        }
        if (doc.prerendered) ctx.signals?.push('prerendered-markup')
        for (const [i, script] of doc.inlineScripts.entries())
          inlineScripts.set(id + '.inline' + i + '.js', script)
        for (const src of doc.scripts) {
          if (/^(?:\/\/|[\w-]+:)/.test(src) || /[?&](?:raw|url)\b/.test(src)) continue
          const local = src.split(/[?#]/)[0]
          const path = resolve(local.startsWith('/') ? c.root : dirname(id), local.replace(/^\//, ''))
          if (inside(c.root, path) && /\.[cm]?[jt]sx?$/.test(path)) {
            inputs.push(path)
            if (!modules.some((m) => m.src === src)) {
              classic.add(path)
              if (c.publicDir && local.startsWith('/')) {
                const copy = resolve(c.publicDir, '.' + local)
                if (inside(c.publicDir, copy)) {
                  inputs.push(copy)
                  classic.add(copy)
                }
              }
            }
          }
        }
      }
      if (
        isBuild() &&
        (sheetsToCheck.length ||
          inlineScripts.size ||
          inputs.some((p) => !p.endsWith('.html')) ||
          ctx.signals?.length)
      ) {
        const { hydrationGraph } = await import('./hydration.js')
        const evidence = [
          ...(ctx.signals ?? []),
          ...(await hydrationGraph(
            c.root,
            [...inputs, ...sheetsToCheck],
            resolver,
            inlineScripts,
            interactions,
          )),
        ]
        if (evidence.length) {
          ctx.enabled = false
          ctx.hydration = true
          ctx.hydrationSource = 'hydration-entry'
          ctx.signals = evidence
          ctx.clock?.next('modules')
          return
        }
      }
      const modules = inputs.filter((p) => !classic.has(p) && /\.[jt]sx?$/.test(p))
      // Overlap the common single-entry read with the bounded preflight.
      // Keep multi-page input reads bounded and in declaration order.
      const entries = inputs.filter((p) => /\.[jt]sx?$/.test(p) && inside(c.root, p))
      const sole = entries.length === 1 ? readFile(entries[0], 'utf8').catch(() => '') : undefined
      if (ctx.enabled && (options.componentResponsive || ctx.runtime) && modules.length) {
        // Use the preflight I/O window to verify the index. This only
        // primes the current build, never trusts a previous file list.
        const readIndex = ctx.clock?.enter('cacheRead')
        const index = ctx.encoder.analysis.hasIndex()
        if (readIndex) void index.then(readIndex, readIndex)
        const end = ctx.clock?.enter('preflight')
        const proof = await componentPreflight(c, options.minBytes, ctx.project)
        end?.()
        if (typeof proof === 'object') {
          if (!proof.direct) ctx.skippedPrepass = 'no-consumer'
          ctx.checked = proof.checked
        } else ctx.skippedPrepass = proof
      }
      for (const path of entries) {
        const source = await (sole ?? readFile(path, 'utf8').catch(() => ''))
        if (/\b(?:router|createRouter|BrowserRouter|RouterProvider|createBrowserRouter)\b/.test(source))
          ctx.critical.routed = true
        if (
          single &&
          path === entry &&
          ctx.enabled &&
          ctx.runtime &&
          options.priority &&
          options.coordinateEntry &&
          options.componentResponsive &&
          !ctx.critical.managed &&
          !ctx.critical.styleManaged &&
          /^\/(?!\/)[\w/-]*$/.test(c.base) &&
          source.includes('createWebHistory') &&
          source.includes('vue-router')
        ) {
          const done = ctx.clock?.enter('route')
          const { rootView } = await import('./route-hero.js')
          ctx.critical.rootView = await rootView(source, path, resolver).catch(() => undefined)
          done?.()
        }
        if (single && path === entry && mounts && options.containerSizes && options.autoSizes) {
          const matches = [
            ...source.matchAll(
              /\bcreateRoot\s*\(\s*document\.getElementById\s*\(\s*['"]([\w-]+)['"]\s*\)\s*!?\s*\)/g,
            ),
          ]
          if (matches.length === 1) ctx.styles.mount = mounts.get(matches[0][1])
        }
        if (
          single &&
          !ctx.skippedPrepass &&
          options.autoSizes &&
          !classic.has(path) &&
          /\.s?css/.test(source)
        ) {
          const done = ctx.clock?.enter('entryStyles')
          const { moduleSheets } = await import('./layout.js')
          ctx.styles.global.push(
            ...(await moduleSheets(c.root, path, source, ctx.styles, resolver, options.containerSizes)),
          )
          done?.()
        }
      }
      if (
        ctx.enabled &&
        entry &&
        !ctx.skippedPrepass &&
        inputs.length === 2 &&
        inputs[1] === entry &&
        options.coordinateEntry &&
        options.autoSizes &&
        (c.base === './' || !c.base || /^\/(?!\/)/.test(c.base)) &&
        !ctx.critical.routed &&
        !ctx.critical.managed
      ) {
        const { planEntry } = await import('./entry.js')
        ctx.critical.plan = await planEntry(ctx, entry, resolver).catch(() => undefined)
      }
      if (
        ctx.enabled &&
        ctx.checked &&
        !ctx.skippedPrepass &&
        entry &&
        options.priority &&
        !ctx.protectedFiles.has('*')
      ) {
        const heroes = [...ctx.checked].filter(([id, code]) => literalHero(id, code))
        if (heroes.length === 1 && ctx.checked.has(entry)) {
          // This hint suppresses speculative work only. The live transform
          // still resolves the current image and verifies its bytes and policy.
          const [file, template] = heroes[0]
          const key = fingerprint('direct-hero-v1\0' + relative(c.root, file) + '\0' + template)
          if ((await ctx.encoder.analysis.get(key)) !== true) {
            const { warmDirectHero } = await import('./hero.js')
            await warmDirectHero(ctx, entry, ctx.checked, heroes[0], resolver).catch(() => {})
            if (ctx.bridges.earlyImages) ctx.encoder.analysis.put(key, true)
          } else ctx.bridges.moduleSkips++
        }
      }
      if (
        ctx.enabled &&
        !ctx.skippedPrepass &&
        !ctx.checked &&
        (options.componentResponsive || ctx.runtime) &&
        modules.length &&
        !ctx.protectedFiles.has('*')
      ) {
        ctx.buildTier = 'graph'
        const done = ctx.clock?.enter('graph')
        const { prepareBridges } = await import('./bridges.js')
        await prepareBridges(ctx, modules, resolver)
        done?.()
      }
      ctx.clock?.next('modules')
    },
    resolveId: {
      filter: { id: /^virtual:assettally\/urls\// },
      handler(id) {
        if (current?.runtime?.modules.has(id)) return '\0' + id
      },
    },
    load: {
      filter: { id: /^\0virtual:assettally\/urls\// },
      handler(id) {
        return current?.runtime?.modules.get(id.slice(1))
      },
    },
    transformIndexHtml: {
      order: 'pre',
      handler: timed('html', async function (code, info) {
        const ctx = current
        if (
          !ctx ||
          (ctx.hydration && !/no-assetta/i.test(code)) ||
          (!/<img\b/i.test(code) && !/\bstyle\s*=/i.test(code)) ||
          (!isBuild() && !code.includes('no-assetta'))
        )
          return
        const { htmlSites } = await import('./markup.js')
        const cached = ctx.critical.document
        ctx.critical.document = undefined
        const doc = cached?.code === code ? cached.doc : htmlSites(code)
        const edited = await transformSites(
          ctx,
          code,
          nativeId(info.filename),
          doc.sites,
          async () => undefined,
          isBuild() && !doc.customBase,
        )
        return edited?.code
      }),
    },
    transform: {
      // Vite 7/8 can discard dependencies and binary assets before crossing
      // into the JS hook. Keep the in-handler checks for plugin containers.
      filter: {
        // Keep Vite from scheduling transforms for plain scripts and
        // styles which cannot trigger any of the handlers below.
        code: /<(?:img\b|h1\b|p\b|[A-Z]|[a-z][\w-]*-)|url\(|position|innerWidth|\.json|\.src|\]\.(?:classList\.add|style\.display)|setAttribute|@import|no-assetta/,
        id: {
          include: /\.(?:[jt]sx?|mjs|vue|s?css)$|\.vue\?vue&type=style&|\.html\?html-proxy&/,
          exclude: /\/node_modules\//,
        },
      },
      handler: timed('transform', async function (code, id, env) {
        const viteId = id
        id = nativeId(id)
        const ctx = current
        if (!ctx) return
        if (ctx.hydration && !/no-assetta/i.test(code)) return
        const optimize = isBuild() && !env?.ssr && this.environment.name === 'client'
        // Routed entries do not collect text, loaders or blocking reads.
        // Leave markers, native images, canvas/overlay and section hints
        // to the full handler. Never bypass a rewritten direct module.
        if (
          optimize &&
          ctx.enabled &&
          ctx.critical.routed &&
          (ctx.skippedPrepass === 'no-raster' || ctx.checked?.get(id) === code) &&
          /\.(?:vue|[jt]sx)$/.test(id) &&
          !/[?\0]/.test(id) &&
          !/<img\b|no-assetta|innerWidth|position|<(?:Hero|Masthead|Banner)(?:Widget|Section)?\b/.test(code)
        ) {
          ctx.bridges.bypassedModules++
          ctx.bridges.routedSkips = (ctx.bridges.routedSkips ?? 0) + 1
          return
        }
        if (
          optimize &&
          ctx?.enabled &&
          ctx.buildTier === 'graph' &&
          options.componentResponsive &&
          options.cache &&
          !settings.include &&
          !settings.exclude &&
          !c.build.sourcemap &&
          !c.css.postcss &&
          c.css.transformer !== 'lightningcss' &&
          (/\.vue\?vue&type=style&.*&lang\.scss$/.test(id) ||
            (ctx.runtime?.schedule &&
              c.build.cssMinify &&
              !c.resolve.preserveSymlinks &&
              !/[?]|\.module\./.test(id) &&
              id.endsWith('.scss') &&
              !/position\s*:\s*fixed/.test(code))) &&
          !/[&?](?:module|src|inline)(?:[=&]|$)/.test(id) &&
          !id.includes('\0') &&
          !viteId.includes('/node_modules/') &&
          inside(c.root, id.split('?')[0]) &&
          code.length < (ctx.batchThemes || ctx.runtime?.schedule ? 4096 : 512) &&
          /^\s*@import\s+["']\/(?:[\w-]+\/)*[\w-]+\.scss["']\s*;/.test(code)
        ) {
          const { sharedTheme } = await import('./scss-cache.js')
          const end = ctx.clock?.enter('sass')
          const theme = await sharedTheme(ctx, code, id)
          end?.()
          if (theme) {
            for (const dep of theme.deps) this.addWatchFile(dep)
            if (theme.batched) ctx.batchedStyles = (ctx.batchedStyles ?? 0) + 1
            else if (theme.verified) ctx.verifiedThemes = (ctx.verifiedThemes ?? 0) + 1
            else ctx.sharedThemes = (ctx.sharedThemes ?? 0) + 1
            return { code: theme.code, map: null }
          }
        }
        const inlineStyle = /\.html\?html-proxy&inline-css&index=\d+\.css$/.test(id)
        if (
          optimize &&
          ctx?.enabled &&
          !id.includes('?') &&
          !id.includes('\0') &&
          /\.(?:vue|[jt]sx?)$/.test(id) &&
          !viteId.includes('/node_modules/') &&
          inside(c.root, id) &&
          code.includes('innerWidth') &&
          code.includes('innerHeight') &&
          code.includes('getElementById') &&
          options.stabilize(slash(relative(c.root, id)))
        ) {
          const { canvasStyles } = await import('./canvas.js')
          canvasStyles(ctx.critical.canvasStyles, id, code)
        }
        let styleEdits: import('magic-string').default | undefined
        if (
          ctx?.enabled &&
          optimize &&
          !id.includes('\0') &&
          !/\/node_modules\/|\.module\./.test(viteId) &&
          inside(c.root, id) &&
          (inlineStyle ||
            (/\.(?:s?css)$/.test(id) && !id.includes('?')) ||
            (/\.vue\?vue&type=style&/.test(id) &&
              /[&?]lang\.s?css(?:&|$)/.test(id) &&
              !/[&?](?:module|src)(?:[=&]|$)/.test(id))) &&
          /position\s*:\s*fixed/.test(code) &&
          (/\btransition\s*:/.test(code) || ctx.critical.canvasStyles.has(id.split('?')[0]))
        ) {
          const file = id.split('?')[0]
          const importer = slash(relative(c.root, file))
          const proof = ctx.critical.loaderProofs.get(file)
          if (options.stabilize(importer)) {
            if ((!file.endsWith('.vue') || proof) && /\btransition\s*:/.test(code)) {
              const { stabilizeOverlay } = await import('./stability.js')
              const fix = stabilizeOverlay(code, proof, (base, selector, fixedChild) => {
                const reason = fixedChild ? 'fixed-descendant' : ctx.interactions?.overlay(base)
                if (!reason) return false
                ctx.interactions?.overlays.push({ importer, selector, reason })
                return true
              })
              if (fix) {
                for (const selector of fix.selectors) ctx.critical.overlays.push({ importer, selector })
                styleEdits = fix.edits
              }
            }
            const ids = ctx.critical.canvasStyles.get(file)
            if (ids) {
              const { reserveCanvas } = await import('./canvas.js')
              const result = reserveCanvas(code, ids, styleEdits)
              if (result) {
                for (const selector of result.applied)
                  ctx.critical.reservedCanvases.push({ importer, selector })
                styleEdits = result.edits
              }
            }
            if (styleEdits) {
              if (!code.includes('url(') || /\.scss(?:&|$)/.test(id))
                return {
                  code: styleEdits.toString(),
                  map: styleEdits.generateMap({ source: slash(id), hires: true, includeContent: true }),
                }
            }
          }
        }
        const vueStyle =
          /\.vue\?vue&type=style&/.test(id) &&
          /[&?]lang\.css(?:&|$)/.test(id) &&
          !/[&?](?:module|src)(?:[=&]|$)/.test(id)
        const inlineModule = /\.html\?html-proxy&index=\d+\.js$/.test(id)
        if (vueStyle || inlineStyle || inlineModule) id = id.split('?')[0]
        if (
          !ctx ||
          id.includes('\0') ||
          id.includes('?') ||
          !inside(c.root, id) ||
          /\/node_modules\//.test(viteId)
        )
          return
        const pending = ctx.bridges.waiting.get(id)
        if (pending?.size) await Promise.all(pending)
        const css = inlineStyle || vueStyle || /\.css$/.test(id)
        const vue = id.endsWith('.vue')
        const jsx = /\.[jt]sx$/.test(id)
        if (
          (vue || jsx) &&
          optimize &&
          ctx.enabled &&
          !ctx.hydration &&
          options.deferSections &&
          ctx.critical.page &&
          /<(?:Hero|Masthead|Banner)(?:Widget|Section)?\b/.test(code) &&
          // lateImports requires a middle sibling. A negative check is
          // enough here. Preserve escaped JSX identifiers for the parser.
          (code.includes('\\') || /Features|Benefits|Services|Overview/.test(code)) &&
          /<(?:Highlights|Projects|Pricing|Team|Portfolio|Gallery)(?:Widget|Section)?\b/.test(code)
        ) {
          const { lateImports } = await import('./section-order.js')
          for (const spec of lateImports(code, id)) {
            const child = await this.resolve(spec, viteId, { skipSelf: true })
            if (child && !child.external && inside(c.root, child.id))
              ctx.critical.lateModules.add(nativeId(child.id))
          }
        }
        if (
          optimize &&
          ctx.enabled &&
          options.renderBlocking &&
          ctx.critical.page &&
          !ctx.critical.routed &&
          !ctx.hydration &&
          (vue || inlineModule || /\.(?:mjs|[jt]sx?)$/.test(id)) &&
          options.allowBlocking(slash(relative(c.root, id)))
        ) {
          if (options.priority && !ctx.critical.managed && !/no-assetta/.test(code)) {
            if (
              /(?:loader|splash)\.(?:[jt]sx|vue)$/i.test(id) &&
              /<Logo\b[^>]*(?:setDidLoad|onLoad|@load)\s*=/.test(code)
            ) {
              const spec = /^\s*import\s+Logo\s+from\s+["']([./][\w./-]+)["']/m.exec(code)?.[1]
              const hit =
                spec && (await this.resolve(spec, viteId, { skipSelf: true }).catch(() => undefined))
              if (hit && !hit.external) ctx.critical.loaders.set(id, nativeId(hit.id))
            }
            if (
              /\/Logo\.(?:[jt]sx|vue)$/i.test(viteId) &&
              !/(?:loading|fetchpriority|crossorigin|srcset|referrerpolicy)\s*=/i.test(code)
            ) {
              const src =
                /<img\b[^>]*\bsrc\s*=\s*(?:\{[\w.]+\.resolvePath\()?['"`](\/[\w/-]+\.svg)['"`][^>]*(?:onLoad|@load)\s*=/.exec(
                  code,
                )?.[1]
              if (src) ctx.critical.logos.set(id, src)
            }
          }
          if (
            code.includes('.json') &&
            /\bawait\s+(?:fetch|[\w$]+\.[\w$]+\.loadJSON)\s*\(/.test(code) &&
            !ctx.bridges.patches.has(id)
          ) {
            const { parallelReads } = await import('./blocking.js')
            styleEdits = await parallelReads(ctx, id, code, async (spec, from) => {
              const hit = await this.resolve(spec, slash(from), { skipSelf: true })
              return hit && !hit.external ? nativeId(hit.id) : undefined
            }).catch(() => undefined)
          }
        }
        if (optimize && ctx.enabled && ctx.interactions?.swaps?.entry === id)
          styleEdits = await ctx.interactions.swaps.patch(ctx, code, styleEdits)
        const dom =
          optimize &&
          ctx.enabled &&
          ctx.runtime?.roots.size &&
          /\.[jt]s$/.test(id) &&
          /(?:new\s+Image\s*\(|createElement\s*\(\s*['"]img['"])/.test(code) &&
          /\.src\s*=/.test(code)
        if (dom) {
          const { domSites } = await import('./runtime.js')
          const sites = domSites(code, id)
          if (sites.length || styleEdits)
            return transformSites(ctx, code, id, sites, async () => undefined, true, false, styleEdits)
          return
        }
        if (!css && !vue && !jsx) {
          if (styleEdits)
            return {
              code: styleEdits.toString(),
              map: styleEdits.generateMap({ source: slash(id), hires: true, includeContent: true }),
            }
          return
        }
        if (!optimize && !code.includes('no-assetta')) return
        if (
          vue &&
          !css &&
          optimize &&
          ctx.enabled &&
          options.stabilize(slash(relative(c.root, id))) &&
          /(?:loader|splash)/i.test(code) &&
          /position\s*:\s*fixed/.test(code) &&
          /\btransition\s*:/.test(code)
        ) {
          const { loaderProof } = await import('./stability.js')
          const proof = loaderProof(code, id)
          if (proof) ctx.critical.loaderProofs.set(id, proof)
        }
        const sample =
          optimize &&
          ctx.enabled &&
          ctx.critical.page &&
          !ctx.critical.routed &&
          options.fontBudget > 0 &&
          !css &&
          code.length < 262144 &&
          /(?:^|\/)(?:App|Hero(?:Section|Banner|Widget)?|Masthead|Home|index|main)\.(?:[jt]sx|vue)$/i.test(
            viteId,
          ) &&
          /<(?:p|h1)\b/.test(code)
        // Avoid the component pass for presentational JSX/SFC modules.
        // Prop-less tags can't carry an image, but may be a patched child.
        const checked = ctx.checked?.get(id) === code
        // When the preflight ruled out forwarding, skip work on
        // presentational modules. Compare live input first so an earlier
        // transform can still introduce a new component or image.
        if (
          !css &&
          !sample &&
          !styleEdits &&
          (checked || ctx.skippedPrepass === 'no-raster') &&
          !/<img\b|no-assetta/.test(code) &&
          !ctx.bridges.patches.has(id) &&
          !ctx.bridges.calls.has(id)
        ) {
          ctx.bridges.bypassedModules++
          return
        }
        const propCandidate =
          !css &&
          !checked &&
          /<(?:[A-Z][\w.-]*|[a-z][\w-]*-[\w-]+)\s+[^<>]*?(?:=|\{\s*\.\.\.|v-bind|:|\/\*)/.test(code)
        const empty = (vue ? ctx.bridges.emptyVue : ctx.bridges.emptyJsx).get(id)
        // Only script setup exposes imports to the template visitors. Bail
        // out on plain scripts, but keep the real SFC parser for ambiguous
        // attributes and any work already planned by the component graph.
        const setup = !vue || (/<script\b(?!\s*>)/i.test(code) && /\bsetup\b/i.test(code))
        if (
          !css &&
          optimize &&
          ctx.enabled &&
          !setup &&
          propCandidate &&
          options.components &&
          !ctx.bridges.calls.has(id) &&
          !ctx.bridges.patches.has(id)
        )
          ctx.fastModules++
        const calls: import('./sources.js').ComponentCall[] | undefined =
          !css &&
          optimize &&
          ctx.enabled &&
          options.components &&
          (ctx.bridges.calls.has(id) ||
            ctx.bridges.patches.has(id) ||
            (setup &&
              propCandidate &&
              (!empty || /<img\b|no-assetta/.test(code) || empty !== fingerprint(code)))) &&
          (ctx.skippedPrepass !== 'no-raster' || code.includes('no-assetta')) &&
          !checked
            ? []
            : undefined
        // Static class names require no Vite resolution. Defer font parsing
        // until a WOFF2 survives bundling. Even in light builds, an <img>
        // still needs its own transforms, opt-out checks and diagnostics.
        const hasImage = !css && /<img\b/.test(code)
        const deferredFont =
          sample &&
          !calls &&
          !styleEdits &&
          !ctx.bridges.patches.has(id) &&
          (!hasImage || !!ctx.skippedPrepass) &&
          (vue || !/className\s*=\s*(?!["'])/.test(code)) &&
          (ctx.critical.fontInputs?.size ?? 0) < 8
        if (deferredFont) {
          ;(ctx.critical.fontInputs ??= new Map()).set(id, code)
          if (!hasImage) return
        }
        if (
          !sample &&
          !styleEdits &&
          !ctx.bridges.patches.has(id) &&
          (css ? !code.includes('url(') : !hasImage && !(calls && /<[A-Z]|<[a-z]+-/.test(code)))
        )
          return
        let sites
        let ast: import('@babel/types').File | undefined
        const light =
          !!ctx.skippedPrepass && (!sample || !!deferredFont) && !styleEdits && !ctx.bridges.patches.has(id)
        const native =
          ctx.project &&
          optimize &&
          !css &&
          !calls &&
          !sample &&
          !styleEdits &&
          !ctx.bridges.calls.has(id) &&
          !ctx.bridges.patches.has(id) &&
          !ctx.runtime?.roots.size &&
          code.length <= 512 * 1024 &&
          !code.includes('no-assetta')
            ? await ctx.project.native(id, code, light)
            : undefined
        if (native?.replay(ctx.rows, slash(relative(c.root, id)))) {
          ctx.parsed.delete(id)
          ctx.bridges.moduleSkips++
          return
        }
        let cacheable = true
        try {
          sites = css
            ? await (
                await import('./markup.js')
              ).stylesheetSites(
                ctx.styles,
                id,
                code,
                ctx.critical.sheets.has(id) || inlineStyle ? ctx.critical.blocks : undefined,
              )
            : vue
              ? (await import('./sources.js')).vueSites(code, id, calls, light)
              : (await import('./sources.js')).jsxSites(
                  code,
                  id.endsWith('.tsx'),
                  calls,
                  (file) => {
                    ast = file
                  },
                  ctx.parsed.get(id),
                  light,
                )
          ctx.parsed.delete(id)
        } catch (error) {
          if (code.includes('no-assetta')) throw error
          this.warn('Could not analyze ' + id + ', keeping original')
          return
        }
        const resolver: import('./transform.js').Resolver = async (url, from) => {
          const result = await this.resolve(url, slash(from), { skipSelf: true })
          return result && !result.external ? nativeId(result.id) : undefined
        }
        if (sample && !deferredFont) {
          const { collect } = await import('./fonts.js')
          const runs = await collect(code, id, c.root, resolver, ast).catch(() => [])
          if (runs.length) ctx.critical.texts.set(id, runs)
        }
        const utilities = ctx.styles.global.find((s) => s.utilities)
        if (
          ast &&
          optimize &&
          options.autoSizes &&
          utilities?.screens.size &&
          sites.some((site) => site.syntax === 'jsx')
        ) {
          const { columnBreakpoints } = await import('./columns.js')
          const columns = await columnBreakpoints(ast, c.root, id, resolver, utilities.screens)
          for (const site of sites)
            if (site.elementStart != null) site.columnAt = columns.get(site.elementStart)
        }
        if (ast && optimize && options.containerSizes && sites.length) {
          const { jsxFrames } = await import('./sources.js')
          const frames = jsxFrames(ast)
          const { resolveClasses, defaultRoot } = await import('./columns.js')
          if (utilities) await resolveClasses(ast, c.root, id, resolver, frames)
          const parent = ctx.bridges.parents.get(id)
          const root = parent && frames.get(defaultRoot(ast) ?? -1)
          if (root && !root.parent) root.parent = parent
          for (const site of sites) if (site.elementStart != null) site.frame = frames.get(site.elementStart)
        }
        if (
          optimize &&
          ctx.enabled &&
          options.dataSources &&
          !css &&
          setup &&
          (ast ||
            calls ||
            sites.some(
              (s) =>
                // vueJobs stops at v-slot. A native slot binding cannot
                // refer to a local collection, but sibling v-for jobs can.
                !s.slot &&
                s.attrs.some((a) => {
                  // Native Vue jobs only accept dynamic paths, never imports
                  // already resolved by vueSites or a call such as :src="url()".
                  if (a.name !== 'src' || !a.dynamic) return false
                  const expr = a.runtime
                  // A string or template literal cannot be a binding path.
                  return !expr || !/^\s*(?:['"`]|[\w$]+\s*\(\s*\)\s*$)/.test(code.slice(expr.start, expr.end))
                }),
            ))
        ) {
          // Only cache the absence of syntactic jobs. A real job with no
          // current matches may gain an imported image on the next build.
          const key =
            options.cache && !calls && code.length <= 512 * 1024
              ? fingerprint(
                  'native-jobs-v1:' +
                    (vue ? 'vue' : id.endsWith('.tsx') ? 'tsx' : 'jsx') +
                    ':' +
                    +light +
                    '\0' +
                    code,
                )
              : undefined
          if (key && (await ctx.encoder.analysis.get(key)) === true) ctx.bridges.moduleSkips++
          else {
            const { dataSources } = await import('./data.js')
            const result = await dataSources(ctx, id, code, sites, calls, ast, resolver)
            cacheable = result === 'no-jobs'
            if (key && result === 'no-jobs') ctx.encoder.analysis.put(key, true)
          }
          const parents = ctx.bridges.coverParents.get(id)
          if (ast && parents && !parents.has(null) && code.includes('object-cover')) {
            const { coverGutter } = await import('./cover.js')
            for (const s of sites)
              if (s.attrs.some((a) => a.data?.kind === 'map')) s.coverGutter = coverGutter(ast, s, parents)
          }
        }
        if (cacheable) native?.save(sites)
        if (calls?.length) {
          const { forwardedSites } = await import('./components.js')
          sites.push(...(await forwardedSites(ctx, id, code, calls, resolver)))
        }
        return await transformSites(ctx, code, id, sites, resolver, optimize, css, styleEdits)
      }),
    },
    async moduleParsed(info) {
      const ctx = current
      if (
        !ctx ||
        !isBuild() ||
        ctx.hydration ||
        info.id.includes('/node_modules/') ||
        !info.code ||
        !/(?:hydrateRoot|createSSRApp|\bhydrate\b)/.test(info.code)
      )
        return
      const { inspectScript } = await import('./hydration.js')
      const { calls } = inspectScript(info.code, info.id)
      if (!calls.size) return
      ctx.hydration = true
      ctx.enabled = false
      ctx.hydrationSource = 'hydration-entry'
      ctx.signals = [...calls].map((call) => 'late:' + slash(relative(c.root, info.id)) + '#' + call)
    },
    async buildEnd() {
      const ctx = current
      ctx?.styles.parsedCss?.clear()
      ctx?.clock?.next('drain')
      if (ctx?.bridges.pending.size) await Promise.all(ctx.bridges.pending)
      await ctx?.encoder.closeLane()
      ctx?.clock?.next('render')
    },
    renderStart: {
      order: 'post',
      async handler(output) {
        const ctx = current
        copies = undefined
        // A direct rewrite can remove the only import before Vite sees it.
        // Emit through the bundler so hashing, deduplication and manifest keys
        // use the same origin and naming rules as Vite's asset plugin.
        if (ctx?.enabled && this.environment.name === 'client' && !options.prune) {
          for (const asset of [...ctx.replacements.keys()].sort()) {
            this.emitFile({
              type: 'asset',
              name: basename(asset),
              originalFileName: asset,
              source: await readFile(resolve(c.root, asset)),
            })
          }
        }
        if (
          !ctx?.enabled ||
          this.environment.name !== 'client' ||
          !options.recompressPublic ||
          !output.dir ||
          !c.build.write ||
          !c.publicDir ||
          !c.build.copyPublicDir ||
          c.build.emptyOutDir === false ||
          Array.isArray(c.build.rollupOptions.output) ||
          !ctx.rows.some(
            (r) =>
              r.public &&
              r.status === 'optimized' &&
              r.asset?.toLowerCase().endsWith('.png') &&
              r.originalBytes &&
              r.originalBytes <= 524288,
          )
        )
          return
        const dir = output.dir
        const done = ctx.clock?.enter('publicCopies')
        copies = import('./public-png.js')
          .then((m) => m.prepareCopies(ctx, dir))
          .catch(() => [])
          .finally(done)
      },
    },
    generateBundle: {
      order: 'post',
      handler: timed('bundle', async function (output, bundle) {
        const ctx = current
        if (ctx?.hydration && isBuild() && this.environment.name === 'client') {
          if (clientChanged || ctx.emitted.size)
            this.error(
              'Hydration detected after client changes. Use assetTally({ssg: "external"}) before generating HTML.',
            )
          ctx.staticPages = await (await import('./static-pages.js')).optimizeBundle(ctx, bundle, settings)
          return
        }
        if (ctx?.enabled && this.environment.name === 'client') await ctx.interactions?.swaps?.finish(bundle)
        if (ctx && copies && this.environment.name === 'client') {
          const files = await copies
          const occupied = new Set(Object.keys(bundle).map((x) => x.toLowerCase()))
          for (const { file, before, source } of files) {
            if (occupied.has(file.toLowerCase())) continue
            // Emit through the bundler. Never mutate or delete the public source.
            this.emitFile({ type: 'asset', fileName: file, source })
            occupied.add(file.toLowerCase())
            ;(ctx.publicCopies ??= []).push({ file, before, after: source.length })
          }
          copies = undefined
        }
        // The only original names for generated images are cache paths. Give
        // those entries stable manifest keys even when persistent caching is off.
        if (ctx && this.environment.name === 'client') await preload(ctx, bundle)
        if (
          ctx?.options.inlineCss &&
          ctx.enabled &&
          ctx.critical.page &&
          this.environment.name === 'client'
        ) {
          const { inlineEntry } = await import('./entry-style.js')
          await inlineEntry(ctx, bundle)
        }
        const manifest = c.build.manifest
        if (!ctx?.emitted.size || this.environment.name !== 'client') return
        // JSX and Vue imports can resolve through a linked cache while
        // HTML retains its lexical path. Match only paths we emitted.
        const directories = new Set(Array.from(ctx.emitted, (file) => dirname(file)))
        for (const dir of directories) {
          const physical = await realpath(dir).catch(() => dir)
          if (physical !== dir)
            for (const file of ctx.emitted) {
              if (dirname(file) === dir) ctx.emitted.add(join(physical, relative(dir, file)))
            }
        }
        const name = typeof manifest === 'string' ? manifest : '.vite/manifest.json'
        // Fixed output paths may also be consumed outside this build.
        const pattern = output.assetFileNames
        if (!pattern || (typeof pattern === 'string' && pattern.includes('[hash')))
          (await import('./prune.js')).pruneOriginals(ctx, bundle, manifest ? name : undefined)
        if (!manifest) return
        const asset = bundle[name]
        if (asset?.type !== 'asset') return
        const data = JSON.parse(Buffer.from(asset.source).toString('utf8'))
        let changed = false
        for (const key of Object.keys(data)) {
          if (!ctx.emitted.has(resolve(c.root, key))) continue
          const name = 'assettally/' + key.split('/').pop()
          if (Object.hasOwn(data, name)) throw new Error('[AssetTally] Manifest collision: ' + name)
          data[name] = { ...data[key], src: name }
          delete data[key]
          changed = true
        }
        if (changed) asset.source = JSON.stringify(data, null, 2)
      }),
    },
    async writeBundle(output, bundle) {
      const ctx = current
      if (!ctx) return
      if (!isBuild() || this.environment.name !== 'client' || !output.dir) return
      const dir = resolve(c.root, output.dir)
      ctx.clock?.next('report')
      await finish(
        ctx,
        dir,
        inspectBundle(ctx, bundle),
        start,
        settings.verify
          ? (value) => {
              summary = value
            }
          : undefined,
      )
      built = dir
    },
    async closeBundle(error) {
      const ctx = current
      current = undefined
      copies = undefined
      if (ctx?.bridges.pending.size) await Promise.all(ctx.bridges.pending)
      await ctx?.encoder.closeLane()
      if (isBuild() && ctx) await ctx.encoder.trimCache().catch(() => undefined)
      if (tmp) {
        await rm(tmp, { recursive: true, force: true })
        tmp = undefined
      }
      if (error || !built || !settings.verify) return
      const dir = built
      built = undefined
      const opt = settings.verify === true ? {} : settings.verify
      const { verify, verificationLines, verificationStatus } = await import('./verify.js')
      try {
        const dest = reportDirectory(c.root, dir)
        const result = await verify(dir, { base: c.base, ...opt }, dest, summary)
        c.logger.info('[AssetTally] ' + join(dest, 'report.html'))
        for (const line of verificationLines(result)) c.logger.info('[AssetTally] ' + line)
        c.logger.info('[AssetTally] ' + verificationStatus(result.status))
        if (opt.strict && result.status !== 'passed') throw new Error('Verification ' + result.status)
      } catch (e) {
        if (opt.strict) throw e
        c.logger.warn('[AssetTally] Verification inconclusive: ' + String(e))
      }
    },
  }
}

export default assetTally
