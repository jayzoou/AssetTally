import type { BuildSummary } from './timing.js'
import { createHash, hash as fingerprint } from 'node:crypto'
import { blockSize, fileDigest, readSmall, replaceFile } from './cache-files.js'
import { mkdir, readFile, readdir, lstat, realpath } from 'node:fs/promises'
import { dirname, join, resolve, relative } from 'node:path'
import { inside, slash, type Context } from './transform.js'
import type { Rollup } from 'vite'

export function reportDirectory(root: string, output: string) {
  const dir = resolve(root, '.assettally')
  if (inside(output, dir)) throw new Error('[AssetTally] Report directory must be outside the site')
  return dir
}

export function inspectBundle(ctx: Context, bundle: Rollup.OutputBundle) {
  const entries = []
  // Check only files surviving tree shaking. Vite may deduplicate equal
  // bytes into one asset with several originalFileNames.
  const outputs = new Set<string>()
  for (const item of Object.values(bundle)) {
    if (
      ctx.emitted.size &&
      item.type === 'asset' &&
      item.originalFileNames?.some((name) => ctx.emitted.has(resolve(ctx.config.root, name)))
    ) {
      outputs.add(item.fileName)
    }
    const code =
      item.type === 'chunk'
        ? item.code
        : /\.(css|html)$/.test(item.fileName)
          ? typeof item.source === 'string'
            ? item.source
            : Buffer.from(item.source).toString('utf8')
          : ''
    if (
      code &&
      (code.includes('.assettally/cache/') ||
        code.includes('.vite/assettally/') ||
        code.includes('.assettally-tmp-'))
    )
      throw new Error('[AssetTally] Unresolved cache URL in ' + item.fileName)
  }
  const effects = {
    inlineCss: !!ctx.critical?.inlinedStyle,
    overlays: ctx.critical?.overlays.length ?? 0,
    parallelGroups: (ctx.critical?.readGroups.length ?? 0) + (ctx.critical?.manifestGroups.length ?? 0),
  }
  if (ctx.options.report !== 'detailed') return { entries: [], outputs, effects }
  for (const entry of Object.values(bundle)) {
    if (entry.type !== 'chunk' || !entry.isEntry) continue
    const eager = new Set<string>()
    const lazy = new Set<string>()
    function add(file: string) {
      if (eager.has(file) || !Object.hasOwn(bundle, file)) return
      eager.add(file)
      const chunk = bundle[file]
      if (chunk.type !== 'chunk') return
      for (const id of chunk.imports) add(id)
      for (const css of chunk.viteMetadata?.importedCss ?? []) eager.add(css)
      for (const dep of chunk.dynamicImports) lazy.add(dep)
    }
    add(entry.fileName)
    entries.push({
      name: entry.fileName,
      staticFiles: [...eager].sort(),
      dynamicImports: [...lazy].filter((x) => !eager.has(x)).sort(),
    })
  }
  return { entries, outputs, effects }
}

export async function finish(
  ctx: Context,
  dir: string,
  { entries, outputs, effects }: ReturnType<typeof inspectBundle>,
  start: number,
  summarize?: (summary: BuildSummary) => void,
) {
  const { config, rows, options } = ctx
  const detailed = options.report === 'detailed'
  // Even silent builds must verify emitted files. Without any emitted
  // assets the bundle checks above are sufficient for a silent build.
  if (!options.report && !outputs.size) return
  const totals = { images: 0, fonts: 0, css: 0, js: 0, other: 0 }
  let scratch: Buffer | undefined
  const digest = detailed ? createHash('sha256') : undefined
  const files: { path: string; bytes: number; type: string }[] = []
  const fonts = new Map<string, string[]>()
  const duplicateFontPreloads: { page: string; href: string }[] = []
  const delivered = new Set<string>()
  let generatedImageBytes = 0
  const assetFiles = new Set(outputs)
  const entryUse = new Map<string, number>()
  for (const entry of entries)
    for (const path of entry.staticFiles) entryUse.set(path, 1 + (entryUse.get(path) ?? 0))
  const names = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((item) => item.isFile())
    .map((item) => relative(dir, join(item.parentPath, item.name)))
  if (detailed) names.sort()
  // Bound outstanding filesystem work. Hash and fold in path order so
  // concurrent stat calls cannot change the build fingerprint.
  const batchSize = detailed ? 16 : 48
  for (let i = 0; i < names.length; i += batchSize) {
    const batch = names.slice(i, i + batchSize)
    const stats = await Promise.all(batch.map((name) => lstat(join(dir, name))))
    // Read small files concurrently, bound buffered data to 8 MiB and
    // fold hashes in the original order. Reuse the HTML for font analysis.
    // Summary output uses sizes alone. Do not reread HTML, fingerprint
    // fonts or walk the chunk graph unless a detailed report needs them.
    const bodies = detailed
      ? await Promise.all(
          batch.map((name, index) => {
            const info = stats[index]
            if (info.isFile() && info.size <= blockSize) return readSmall(join(dir, name))
          }),
        )
      : []
    for (const [index, name] of batch.entries()) {
      const path = join(dir, name)
      const info = stats[index]
      if (!info.isFile()) continue
      if (detailed) delivered.add(slash(name))
      if (outputs.size && outputs.delete(slash(name))) generatedImageBytes += info.size
      if (!options.report) continue
      if (detailed && options.analyze.fonts !== false && name.endsWith('.html')) {
        const html = bodies[index]?.toString('utf8') ?? (await readFile(path, 'utf8'))
        if (/\bas\s*=\s*["']?font/i.test(html)) {
          const { htmlSites } = await import('./markup.js')
          const seen = new Set<string>()
          for (const href of htmlSites(html).fontPreloads) {
            if (seen.has(href)) duplicateFontPreloads.push({ page: slash(name), href: href.split(/[?#]/)[0] })
            seen.add(href)
          }
        }
      }
      const type = /\.(png|gif|jpe?g|webp|avif|svg|ico)$/i.test(name)
        ? 'images'
        : /\.(ttf|woff2?|otf|eot)$/i.test(name)
          ? 'fonts'
          : /\.css$/i.test(name)
            ? 'css'
            : /\.m?js$/i.test(name)
              ? 'js'
              : 'other'
      // Only detailed reports need a content fingerprint of every file.
      totals[type] += info.size
      if (!detailed) continue
      const hash = bodies[index]
        ? fingerprint('sha256', bodies[index], 'hex')
        : await fileDigest(path, info.size, (scratch ??= Buffer.allocUnsafe(blockSize)))
      digest!.update(slash(name) + '\0' + hash)
      if (type === 'fonts' && options.analyze.fonts !== false) {
        fonts.set(hash, [...(fonts.get(hash) ?? []), slash(name)])
      }
      if (type === 'images' || type === 'other' || options.analyze[type] !== false)
        files.push({ path: slash(name), bytes: info.size, type })
    }
  }
  if (outputs.size) throw new Error('[AssetTally] Missing emitted files: ' + [...outputs].join(', '))
  if (!options.report) return
  const totalBytes = Object.values(totals).reduce((a, b) => a + b, 0)
  const counts: Record<string, number> = {}
  const replacements = new Map<string, number>()
  const variants = new Set<string>()
  for (const row of rows) {
    counts[row.status] = (counts[row.status] ?? 0) + 1
    if (detailed && row.replacementBytes && row.originalBytes) {
      const key = row.asset!
      replacements.set(key, Math.max(replacements.get(key) ?? 0, row.originalBytes - row.replacementBytes))
    }
    for (const w of row.widths ?? []) variants.add(row.asset + '#' + w)
  }
  const visibleTotals = Object.fromEntries(
    Object.entries(totals).filter(
      ([k]) =>
        k === 'images' || k === 'other' || options.analyze[k as keyof typeof options.analyze] !== false,
    ),
  )
  const elapsedMs = Math.round(performance.now() - start)
  // Physical files, once per output name. Inline bytes stay in their
  // enclosing chunks. This accounts for image operations only.
  const prunedBytes = ctx.pruned.reduce((n, file) => n + file.bytes, 0)
  const publicBytesSaved = (ctx.publicCopies ?? []).reduce((n, file) => n + file.before - file.after, 0)
  const netImageBytes = generatedImageBytes - prunedBytes - publicBytesSaved
  const { encoded = 0, cached } = ctx.encoder.stats
  const timings = ctx.clock?.snapshot()
  summarize?.({
    hydrationSource: ctx.hydrationSource,
    staticApplied: ctx.staticPages?.applied,
    elapsedMs,
    totalBytes,
    encoded,
    cached,
    optimized: counts.optimized ?? 0,
    timings,
  })
  const longest = Object.entries(timings?.stages ?? {}).sort((a, b) => b[1].wallMs - a[1].wallMs)[0]
  const changes = {
    replacedUrls: rows.filter((r) => r.replacementBytes && !r.retainedSrc).length,
    generatedSrcsets: rows.filter(
      (r) => r.kind === 'img' && (r.widths?.length || (r.retainedSrc && r.replacementBytes)),
    ).length,
    ...effects,
    originalsKept: !options.prune ? [...(ctx.replacements?.keys() ?? [])].sort() : [],
    swapSources: new Set(rows.flatMap((row) => row.swapSources?.map((s) => s.asset) ?? [])).size,
    responsiveSwaps: rows.filter((r) => r.swap === 'responsive').length,
    deferredSlides: rows.filter((r) => r.deferredSlide).length,
    protectedImages: rows.filter((r) => r.protection).length,
    protectedOverlays: ctx.interactions?.overlays.length ?? 0,
  }
  const log = () => {
    if (ctx.hydrationSource)
      config.logger.info(
        `[AssetTally] Client markup protected (${ctx.hydrationSource}). ${ctx.staticPages?.applied ?? 0} head changes across ${ctx.staticPages?.pages.length ?? 0} documents · ${ctx.staticPages?.htmlDelta ?? 0} B HTML delta${ctx.staticPages?.finalHtml ? '' : ' · final HTML unconfirmed'}`,
      )
    const summary = Object.entries(visibleTotals)
      .map(([k, n]) => k + ' ' + (n / 1024).toFixed(1) + ' KiB')
      .join(' · ')
    config.logger.info(
      `[AssetTally] ${counts.optimized ?? 0}/${rows.length} optimized · ${counts.ignored ?? 0} ignored · ${counts.failed ?? 0} failed · ${variants.size} widths · ${ctx.pruned.length} originals pruned · ${encoded} encoded · ${cached} cached · build window ${elapsedMs} ms${longest ? ' · longest tracked stage ' + longest[0] + ' ' + Math.round(longest[1].wallMs) + ' ms' : ''}\n  Image files: ${netImageBytes > 0 ? '+' : ''}${netImageBytes} B net (${generatedImageBytes} generated, ${prunedBytes} pruned, ${publicBytesSaved} saved on public copies)${netImageBytes > 0 ? ' · compare transfer with verify --baseline' : ''}\n  Disk: ${summary} · total ${totalBytes} B\n  Changes · ${changes.replacedUrls} URL replacements · ${changes.generatedSrcsets} srcsets · CSS inlined ${changes.inlineCss ? 'yes' : 'no'} · ${changes.overlays} overlay transitions · ${changes.parallelGroups} parallel JSON groups · ${changes.originalsKept.length} originals kept by prune:false · guarded ${changes.protectedImages} images and ${changes.protectedOverlays} overlays${options.audit ? '\n  Audit counts references with optimizations disabled. Client ignore markers are consumed. Savings are unmeasured.' : ''}`,
    )
  }
  // Summary mode still checks every surviving output, but needs no
  // per-site diagnostics, source sets or duplicate analysis.
  if (!detailed) return log()
  const retainedPublic = new Set<string>()
  for (const row of rows) {
    if (row.status !== 'optimized' || !row.public || !row.asset) continue
    const name = slash(relative(config.publicDir, resolve(config.root, row.asset)))
    if (delivered.has(name)) retainedPublic.add(name)
  }
  const optimizedFiles = files.filter((f) => assetFiles.has(f.path))
  const report = {
    schema: 1,
    version: '0.2.2',
    buildId: digest!.digest('hex'),
    totalBytes,
    changes,
    protectedOverlays:
      ctx.interactions?.overlays.sort(
        (a, b) => a.importer.localeCompare(b.importer) || a.selector.localeCompare(b.selector),
      ) ?? [],
    pruned: ctx.pruned,
    prunedBytes,
    retainedPublic: [...retainedPublic].sort(),
    publicCopies: ctx.publicCopies ?? [],
    publicBytesSaved,
    optimizedFiles,
    generatedImageBytes,
    impact: {
      netImageBytes,
      cost: {
        buildWindowMs: elapsedMs,
        trackedWallMs: timings?.trackedWallMs,
        longestStage: longest ? { name: longest[0], wallMs: longest[1].wallMs } : undefined,
        cacheEnabled: options.cache,
        encoded,
        cached,
      },
      runtime: { sassHits: ctx.runtime?.sassHits ?? 0, sassProbes: ctx.runtime?.sassProbes ?? 0 },
    },
    duplicateFontPreloads,
    shared:
      options.analyze.js === false
        ? undefined
        : [...entryUse.keys()].filter((p) => entryUse.get(p)! > 1).sort(),
    totals: visibleTotals,
    files: files.sort((a, b) => b.bytes - a.bytes),
    entries: options.analyze.js === false ? undefined : entries,
    duplicateFonts: [...fonts.values()].filter((f) => f.length > 1),
    counts,
    sourceFiles: new Set(rows.map((r) => r.asset).filter(Boolean)).size,
    bestSameWidthDeltaBytes: [...replacements.values()].reduce((a, b) => a + b, 0),
    layouts: {
      inferred: rows.filter((row) => row.layout).length,
      applied: rows.filter((row) => row.layout && row.sizes && row.status === 'optimized').length,
    },
    // Site-local coverage. A public file can appear in several sections
    // or routes, so count its source once, independent of variant count.
    imageAssets: {
      identified: new Set(rows.flatMap((r) => (r.asset ? [r.asset] : []))).size,
      optimized: new Set(rows.flatMap((r) => (r.asset && r.status === 'optimized' ? [r.asset] : []))).size,
      responsive: new Set(rows.flatMap((r) => (r.asset && r.widths?.length ? [r.asset] : []))).size,
    },
    runtimeImages: ctx.runtime?.files
      ? {
          files: ctx.runtime.files,
          bindings: ctx.runtime.bindings,
          ...(rows.some((r) => r.runtime && r.sizes)
            ? { responsive: new Set(rows.filter((r) => r.runtime && r.sizes).map((r) => r.asset)).size }
            : {}),
          candidates: new Set(rows.filter((r) => r.runtime).map((r) => r.asset)).size,
          optimized: new Set(rows.filter((r) => r.runtime && r.status === 'optimized').map((r) => r.asset))
            .size,
        }
      : undefined,
    dataImages: {
      traced: rows.filter((r) => r.dataSource && !r.runtime && r.asset).length,
      optimized: rows.filter((r) => r.dataSource && !r.runtime && r.status === 'optimized').length,
      responsive: rows.filter((r) => r.dataSource && !r.runtime && r.sizes && r.status === 'optimized')
        .length,
    },
    componentImages: {
      traced: rows.filter((row) => row.via && !row.runtime).length,
      responsive: rows.filter((row) => row.via && !row.runtime && row.sizes && row.status === 'optimized')
        .length,
    },
    responsiveBackgrounds: rows.filter((r) => r.background).length,
    criticalFont: ctx.critical.font,
    fontSkipped: ctx.critical.fontSkipped,
    renderBlocking: {
      inlinedStyle: ctx.critical.inlinedStyle,
      entryDependency: ctx.critical.entryDependency,
      entryDiscovery: ctx.critical.entryDiscovery,
      styleDecision: ctx.critical.styleDecision,
      manifestReads: ctx.critical.manifestGroups.sort((a, b) => a.importer.localeCompare(b.importer)),
      parallelReads: ctx.critical.readGroups.sort((a, b) => a.importer.localeCompare(b.importer)),
      loadingLogo: ctx.critical.loadingLogo,
    },
    entryBoosted: !!ctx.critical.entryBoosted,
    reservedCanvases: ctx.critical.reservedCanvases.sort(
      (a, b) => a.importer.localeCompare(b.importer) || a.selector.localeCompare(b.selector),
    ),
    stabilizedOverlays: ctx.critical.overlays.sort(
      (a, b) => a.importer.localeCompare(b.importer) || a.selector.localeCompare(b.selector),
    ),
    sectionHints: rows.filter((r) => r.scheduling).length,
    deferredImages: rows.filter((r) => r.deferred).length,
    priorityImages: rows.filter((r) => r.priority).length,
    variants: variants.size,
    hydrationSource: ctx.hydrationSource,
    staticPages: ctx.staticPages,
    buildTier: !ctx.enabled ? 'disabled' : ctx.skippedPrepass ? 'light' : (ctx.buildTier ?? 'direct'),
    skippedPrepass: ctx.skippedPrepass,
    ...ctx.encoder.stats,
    imagePipeline: ctx.encoder.pipeline,
    themeBatches: ctx.themeBatches ?? 0,
    batchedStyles: ctx.batchedStyles ?? 0,
    sharedThemes: ctx.sharedThemes ?? 0,
    verifiedThemes: ctx.verifiedThemes ?? 0,
    scssCacheHits: ctx.bridges.scssHits,
    fastModules: ctx.fastModules,
    moduleAnalysisSkips: ctx.bridges.moduleSkips,
    earlyImages: ctx.bridges.earlyImages,
    earlyCovers: ctx.bridges.earlyCovers ?? 0,
    concurrentPlans: ctx.bridges.concurrentPlans,
    scheduledCollections: ctx.bridges.scheduledCollections,
    sharedLayouts: ctx.bridges.sharedLayouts,
    bypassedModules: ctx.bridges.bypassedModules,
    routedSkips: ctx.bridges.routedSkips ?? 0,
    vueCacheHits: ctx.bridges.vueHits,
    vueEmptyComponents: ctx.bridges.emptyVue.size,
    backgroundCacheHits: ctx.styles.backgroundHits ?? 0,
    layoutCacheHits: ctx.styles.layoutHits ?? 0,
    analysisCacheHits: ctx.encoder.analysis.hits,
    projectCache: ctx.project?.stats,
    timings,
    runtimeSchedule: ctx.runtime?.schedule && {
      graph: ctx.runtime.schedule,
      parallelProbes: !!ctx.runtime.concurrentSass,
      reusedStyles: (ctx.batchedStyles ?? 0) + (ctx.sharedThemes ?? 0),
    },
    elapsedMs,
    references: rows.sort(
      (a, b) => a.importer.localeCompare(b.importer) || a.line - b.line || a.column - b.column,
    ),
  }
  const file = join(reportDirectory(config.root, dir), 'build.json')
  await mkdir(dirname(file), { recursive: true })
  if (inside(await realpath(dir), await realpath(dirname(file))))
    throw new Error('[AssetTally] Report directory must be outside the site')
  await replaceFile(file, JSON.stringify(report, null, 2) + '\n')
  for (const r of rows)
    config.logger.info(
      `[AssetTally] ${r.importer}:${r.line} ${r.status} ${r.asset ?? ''} ${r.reason ?? r.rules?.join(',') ?? ''}`,
    )
  log()
  return report
}
