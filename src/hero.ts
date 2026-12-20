import { basename, dirname, extname, relative } from 'node:path'
import { stat } from 'node:fs/promises'
import { literalHero } from './cost.js'
import { minimumBytes } from './threshold.js'
import { parseSfc as parse } from './vue.js'
import { program, vueSites } from './sources.js'
import { slash, sourceAsset, type Context, type Resolver } from './transform.js'

// Register the caller and every forwarding hop before Vite can transform
// them. Only these modules wait for layout and encoding. Unrelated modules
// can start compiling while the framework resolves component styles.
export async function schedule(ctx: Context, files: string[], run: () => Promise<void>) {
  const { pending, waiting } = ctx.bridges
  // These are descriptors, not pixel buffers. The encoder bounds reads
  // and decodes. Let Vite start before waiting on a typical card gallery.
  while (pending.size >= 32) await Promise.race(pending)
  const job = run()
    .catch(() => {})
    .finally(() => {
      pending.delete(job)
      for (const id of files) {
        const set = waiting.get(id)
        set?.delete(job)
        if (!set?.size) waiting.delete(id)
      }
    })
  pending.add(job)
  for (const id of files) {
    const set = waiting.get(id) ?? new Set<Promise<void>>()
    set.add(job)
    waiting.set(id, set)
  }
}

// The direct tier has no forward graph. Walk back from one literal hero
// through a bounded set of potential importers. Only literal module edges
// confirmed by Vite can establish reachability. Failure costs no transform.
export async function warmDirectHero(
  ctx: Context,
  entry: string,
  sources: Map<string, string>,
  [hero, template]: [string, string],
  resolver: Resolver,
) {
  const pending = new Set([hero])
  let parses = 0,
    probes = 0
  for (const target of pending) {
    const name = basename(target, extname(target))
    const stem = name === 'index' ? basename(dirname(target)) : name
    for (const [file, code] of sources) {
      if (pending.has(file) || !code.includes(stem) || !code.includes('import')) continue
      if (++parses > 12) return
      const vue = file.endsWith('.vue')
      const descriptor = vue ? parse(code, { filename: file, sourceMap: false }).descriptor : undefined
      const scripts = descriptor ? [descriptor.scriptSetup?.content, descriptor.script?.content] : [code]
      const refs = new Set<string>()
      for (const script of scripts) {
        if (!script?.includes(stem)) continue
        // Dynamic imports can be nested. Visit only parser nodes without
        // loading the full JSX/component dependency graph for this probe.
        const nodes: unknown[] = [program(script, vue || file.endsWith('.ts'), vue).program]
        while (nodes.length) {
          const node = nodes.pop() as import('@babel/types').Node | undefined
          if (!node || typeof node.type !== 'string') continue
          if (node.type === 'ImportDeclaration' && node.importKind !== 'type') refs.add(node.source.value)
          if (
            node.type === 'CallExpression' &&
            node.callee.type === 'Import' &&
            node.arguments[0]?.type === 'StringLiteral'
          )
            refs.add(node.arguments[0].value)
          for (const value of Object.values(node)) {
            if (Array.isArray(value)) {
              for (const child of value) nodes.push(child)
            } else if (value && typeof value === 'object') nodes.push(value)
          }
        }
      }
      for (const ref of refs) {
        if (!ref.includes(stem) || !/^(?:[./]|@\/|~\/)/.test(ref)) continue
        if (++probes > 24) return
        if ((await resolver(ref, file)) !== target) continue
        if (file === entry) return warmHero(ctx, hero, template)
        pending.add(file)
        break
      }
    }
  }
}

// Warm at most one large, literal public hero in a template-only SFC.
// No transform or URL is cached. The live transform must independently
// match the file identity, current policy and layout to reuse this job.
export async function warmHero(ctx: Context, id: string, code: string) {
  const { config, options, bridges } = ctx
  if (
    bridges.earlyImages ||
    !options.priority ||
    !config.build.copyPublicDir ||
    !config.publicDir ||
    !literalHero(id, code)
  )
    return
  const sites = vueSites(code, id)
  const site = sites[0]
  if (
    sites.length !== 1 ||
    site.protected ||
    site.conditional ||
    site.managedLoading ||
    site.attrs.some(
      (a) => a.dynamic || !['src', 'alt', 'class', 'width', 'height', 'id', 'style'].includes(a.name),
    )
  )
    return
  const sources = site.attrs.filter((a) => a.name === 'src')
  const src = sources[0]
  if (sources.length !== 1 || !src.value || !/^\/[\w./-]+\.(png|jpe?g)$/i.test(src.value)) return
  const asset = await sourceAsset(config, src, id, async () => undefined)
  if (!asset?.public || ctx.protectedFiles.has(asset.path)) return
  const d = options.decide(
    { asset: asset.asset, public: true, kind: 'img', importer: slash(relative(config.root, id)) },
    ctx.modern,
    false,
  )
  if (
    !d.enabled.length ||
    !d.p.priority ||
    (await stat(asset.path)).size < Math.max(65536, minimumBytes(d.p))
  )
    return
  const hint =
    options.autoSizes && d.p.responsive && !d.p.sizes
      ? (await import('./layout.js')).inferLayout(
          site,
          ctx.styles.global,
          options.containerSizes,
          ctx.styles.mount,
        )
      : undefined
  bridges.earlyImages++
  await schedule(ctx, [], async () => {
    await ctx.encoder.optimize(asset.path, d.p, hint, false, undefined, true, d.autoPhoto)
  })
}
