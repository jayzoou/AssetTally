# Build internals and diagnostics

[AssetTally](../../README.md) · [简体中文](../zh-CN/build-internals.md)

Set `assetTally({ report: 'detailed' })` to inspect `.assettally/build.json`. For transfer size, screenshots and page metrics, use [browser verification](verification.md).

## Analysis scope

The default summary counts output sizes without hashing every file or building the report's dependency graph. Simple, empty Vite mount pages use a narrow HTML fast path. Other pages use the full HTML parser. Both report modes apply the same optimizations.

In light builds, JSX with only literal remote images can skip import analysis. Simple Vue templates can use the template parser directly. Local and dynamic sources still go through the relevant asset checks. If another use of a component prop requires the original URL, AssetTally budgets responsive candidates against that original and skips the unused full-size replacement.

The report shows the analysis scope in `buildTier`. AssetTally selects it again on every build without extra configuration.

- `light` skips the component prepass. Check `skippedPrepass` for no PNG/JPEG files, all images below threshold, or large images at the repository root with no detected consumers. Normal transforms still handle markers and native images. The plugin reads up to eight directories at a time. It waits for a supported local image or a runtime binding before loading module layout styles. `fastModules` counts Vue modules where the plugin could rule out setup-based prop forwarding.
- `direct` processes modules directly. For example, a larger Vue app with eligible images only in the public directory can skip the graph walk when the scan rules out image forwarding and runtime JSON. For a single eligible hero, a bounded reverse walk of static and literal dynamic imports must reach the entry through Vite resolution before encoding starts early. Other images wait for normal transforms. Repeat builds can skip this preparation for an unchanged template. The transform still verifies the image contents.
- `graph` follows module, prop and data dependencies. Links, scan limits or uncertain inputs retain the full analysis. `disabled` means optimization is inactive for this build.

For public PNGs with inferred layouts, automatic selection uses the measured first candidate and remaining budget to skip larger candidates unlikely to fit. See `skippedVariants` for the count. The first candidate and full-size fallback still undergo quality checks. Explicit `widths` and `sizes` bypass this estimate.

React and Vue builds can skip repeat analysis of components known to have no image forwarding work. Image processing can overlap unrelated module transforms. For a template-only Vue hero, AssetTally may start processing one eligible public image early. The actual transform rechecks the input, layout and policy. The detailed report counts skipped module analyses (`moduleAnalysisSkips`), scheduled cross-component plans (`concurrentPlans`) and early image jobs (`earlyImages`).

## Cache reuse

On supported macOS and Linux installations with prebuilt Sharp binaries, a full cache hit can avoid loading the native codec. `codecCacheHit` indicates reuse of version information for the same installation. `codecLoaded` indicates that the build invoked Sharp. Cached outputs are still verified individually. Missing or damaged files trigger fresh encoding. Other installations use Sharp directly.

The default cache lives in Vite's `cacheDir/assettally`. With a valid index, sources over 512 KiB are verified in blocks. Only missing metadata or encoding work requires loading the whole image. `streamedSources` counts sources verified this way. The analysis index holds up to 1,024 entries and 2 MiB. Image builds normally sweep at most once per hour, removing unused entries created over 30 days ago and abandoned temporary files. Above 256 MiB, the oldest entries go first. Current hits and writes from the last hour are protected, so disk usage can temporarily exceed the budget.

For native images in React and Vue, `moduleAnalysisSkips` includes cached checks that found no collection or object binding to inspect. The key includes source content, syntax and analysis mode. A binding with no matching images still gets checked again, since an imported list or public file may change independently.

Each build checks input content and resolves imports, layouts and rules again. `analysisCacheHits` covers image metadata, photo probes, module imports and style analysis. `vueCacheHits` counts files with reusable Vue import lists. `vueEmptyComponents` counts components that need no second image prop scan. `scssCacheHits` counts layout probes with matching compiler, options and static dependency contents. A shared Sass partial is inspected once per build. Empty or whitespace-only pseudo-element strings can reuse a layout probe. Visible `content` declarations remain excluded. Vite still compiles the page styles.

Vue style blocks can share a root-relative SCSS import. Each build checks the current compiler, theme and transitive dependencies. The import must emit only whitespace or comments. `sharedThemes` counts simple reuse and `verifiedThemes` counts early verifications.

For graphs with at least eight SCSS components, AssetTally also groups concurrent, independent rules using the same theme. Batches contain 3–64 style blocks and support a subset of variables and mixins. Compilation, splitting and validation stay within the current build. Vite still processes and scopes each component's styles. Selector extensions, global writes, custom importers, source maps or an inconclusive check keep the usual compilation path. Set `cache: false` to disable both shortcuts. The detailed report counts successful groups in `themeBatches` and reused blocks in `batchedStyles`.

AssetTally can skip further analysis when preflight rules out image forwarding and the module has no remaining image or style work. React collection tracing can overlap other module analysis. Repeated uses of a React image component can share its layout within the current build. The detailed report counts these early exits, scheduled collection modules and reused layouts in `bypassedModules`, `scheduledCollections` and `sharedLayouts`.

For routed apps, `routedSkips` counts modules that can return early after preflight. Cache checks use current contents, including changes made by earlier plugins.

## Decoding and scheduling

Component layout probes and image processing can overlap with unrelated modules. Callers and forwarding components wait for their own image plans before transformation.

For unprofiled PNGs, multiple widths can share one decode up to three megapixels, or 4.5 megapixels for eligible automatic public covers. Up to three plans run together, including two large decodes. A fully cached plan skips decoding. The report includes `peakPlans`, `lightPlans`, `sharedDecodes` and `decodeReuses`.

Each encoder reserves up to 24 MiB for shared PNG surfaces. When the pool is full, Sharp resizes directly from the source. On eligible large screenshots, AssetTally checks every alpha byte before dropping a fully opaque channel. `peakSharedBytes` records peak reservations, `streamedDecodes` counts plans that bypassed sharing and `opaqueDecodes` counts compacted surfaces.

On hosts with at least four available CPUs, a third medium PNG card can run alongside other jobs if its decoded pixels fit one third of the shared buffer budget and each output fits 720,000 pixels. Large covers keep their existing limits. `mediumCards` counts eligible plans, including cache hits.

Encoding and validation share an estimated budget of 20 million pixels. A larger job runs alone. `peakSurfacePixels` and `surfaceWaits` show estimated load and queued candidates. Actual process memory also includes Sharp's internal buffers, Vite and framework compilers. Profiled WebP thumbnails up to one megapixel share a lossless tagged resize for encoding and display checks. The profile and unmanaged pixels are checked separately.

Static lists preserve template order. Public cards with a height cap can inspect metadata early. Small cards with bounded input and output dimensions can use a third slot. An idle queue groups up to six automatic covers for at most 2 ms and starts up to two large PNGs first. Requests already in progress retain their positions. When a PNG uses many bytes per pixel, AssetTally measures the first result before spending time on a second size that may exceed the budget.

## Workers and memory limits

With caching enabled, sufficient memory and at least four available logical processors, a cold build can start one image worker before the first image request in the following cases.

- A React module forwards image props and maps at least four distinct PNG or JPEG paths and at least one image of 256 KiB or more qualifies for responsive processing.
- A React loop renders `<img>` directly with a known Tailwind cover layout and parent padding. AssetTally can start four public images of at least 1 MiB each, including at least two PNGs of 2 MiB or more. `earlyCovers` counts early requests. The live transform rechecks the file, layout and rules.
- A Vue graph contains at least eight SCSS components and at least eight image plans are pending.

For lightweight Vue builds, AssetTally can reuse the Vue compilers already loaded for the component when both versions match its own. Missing or incompatible compilers fall back to the plugin’s bundled dependencies. The plugin checks each project's module resolution separately.

If Node reports less than 512 MiB available or a process memory limit of 1 GiB or less at encoder startup, AssetTally skips worker startup and early cover processing. It admits up to two plans, including one large task, with a 12 MiB shared PNG pool and a 10 million pixel budget. See `limitedMemory` in the report. Actual RSS also depends on the framework and native libraries.

For each uncached candidate, AssetTally estimates memory from compressed bytes, source channels, target dimensions and color-profile checks. The queue admits work only when both the pixel and byte budgets fit. An oversized image may run alone. The estimated byte budget ranges from 16 to 96 MiB, capped at 48 MiB in low-memory mode. Smaller cards can overlap even in that mode.

Before decoding or waking queued jobs, AssetTally checks process resident memory (RSS) and available memory. It reduces the budget for new work under pressure and restores it as memory recovers. Running jobs finish normally. Cache hits skip sampling.

When available memory drops during a normal build, the scheduler can still run small jobs together. This extra overlap caps the total decode budget at 64 MiB and one third of available memory, reserves at least 128 MiB, and respects the existing container margin. Builds that start with limited memory retain the conservative policy.

Detailed reports show the initial budget and lowest feedback target in `decodeBudgetBytes` and `minDecodeBudgetBytes`. Check `memory.minAdmissionBytes` for the lowest effective budget, `memory.overlaps` for admissions above the target, and `memory.surfaceWaitMs` for cumulative time waiting for decode resources. `peakDecodeBytes` estimates peak concurrent work. `memorySamples`, `feedbackWaits`, `decodeWaits` and `oversizedDecodes` count scheduler samples, extra waits due to pressure, waits for bytes and tasks larger than the initial budget.

`peakSampledRss` measures process RSS at scheduling time. Separately, `memory.atPeak` records the highest RSS sampled around decodes alongside isolate heap, external memory, ArrayBuffers, Sharp cache usage and reserved decode bytes. External memory includes ArrayBuffers. Sharp cache usage covers only part of native memory. These measurements overlap and can miss the overall peak.

An existing cache directory or an active encoder keeps the current queue. If the worker is unavailable, processing falls back automatically. See `imageWorker` and `workerFallbacks` in the report.

On large JSX graphs with local JSON, multiple runtime image slots and Sass sizing, a cold build may encode in a short-lived Node process. It releases native allocations before Vite renders. Existing caches, limited resources and debugging keep the regular queue. Detailed reports flag this with `imageProcess`. In bytes, `encoderPeakRss` tracks the child high-water mark at its last reply and `encodingRssBound` adds the parent high-water mark through exit. These figures do not measure simultaneous whole-build RSS.

`report: 'detailed'` adds `imagePipeline` with cumulative time in milliseconds for queueing, preparation, encoding, validation and writes. `sharedDecodeMs` measures shared decoding separately and can overlap preparation. Parallel work can add up to more than the elapsed build time. See `cardProbes`, `cardWaits` and `coverPromotions` for early metadata checks, waits for large decode slots and queue adjustments.

## Build timings and incremental analysis

Set `report: 'detailed'` to inspect `.assettally/build.json`. Both features work with the existing Vite plugin. Incremental analysis runs with the default cache. Detailed timing is opt-in.

- `timings.attribution` splits each phase into disjoint wall-time buckets. Concurrent specific activities such as image requests and Sass count once under `concurrent`. Remaining measured hooks count as `otherTracked`. Gaps count as `untracked`. Measurements include waits and cannot establish CPU use or incremental plugin overhead.
- For large JSX graphs with local JSON and Sass thumbnail layouts, `runtimeSchedule` reports the analysis cache state, parallel probe admission and reused styles. Eligible repeated Sass themes can be shared within a single build after dependency and second-pass checks. Each file retains the theme output. Custom preprocessors, source maps and unverifiable dependencies fall back to normal compilation.
- `timings.phases` partitions elapsed milliseconds into setup, module building, outstanding work at build end, rendering, bundle processing, output and report analysis. Measurement runs from AssetTally's build start through its report snapshot. It excludes CLI startup, writing the report, cache cleanup and browser verification.
- `timings.stages` measures individual hooks and operations. `totalMs` sums calls, `wallMs` merges overlapping calls within that stage, and `peak` is maximum concurrency. Across stages, `trackedWallMs` counts covered time once and `overlappingMs` measures time with at least two active spans. These intervals include waits and other plugins' work. They do not measure exclusive CPU time. Compare full CLI runs with and without the plugin to estimate overhead.
- `projectCache` counts module checks, changed source digests, preflight hits, dependency graph hits and skipped native image analysis. Only unchanged modules with no actionable native sources can reuse diagnostic positions. File discovery, import resolution, mutable data sources and local assets are checked again. `cache: false` disables reuse. The index shares the existing 1,024-entry, 2 MiB limit.
- In React projects, `projectCache.parentSkips` counts skipped parent-layout scans and `projectCache.slotHits` counts reused thumbnail bindings. The cache stores static source facts. AssetTally still checks current aliases, re-exports, stylesheets and duplicate component names.

Large CSS files can reuse layout facts and background image positions. AssetTally checks current content and parser versions, reads URLs from the live CSS and reparses rules needed for responsive backgrounds. Layout caching skips Tailwind sheets with external configuration. See `layoutCacheHits` and `backgroundCacheHits` in the detailed report. Set `cache: false` to disable reuse across builds.
