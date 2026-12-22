# First paint and layout stability

[AssetTally](../../README.md) · [简体中文](../zh-CN/first-paint.md)

These optimizations apply to client builds. For pre-rendered HTML, see [Static sites](static-sites.md). If the server or CDN blocks inline styles, set `assetTally({ inlineCss: false })` before deploying.

## Critical images, scripts and fonts

With a single HTML entry, AssetTally looks for one unambiguous hero, masthead or banner image. Preloads use the final Vite URLs. Responsive images reuse `imagesrcset` and `imagesizes`, and responsive backgrounds use mutually exclusive media conditions. Shared background assets, existing preloads, explicit loading policies, conditional rendering or competing candidates can suppress the hint. Detected route components avoid global preloads. Eligible Vue hero images can receive `fetchpriority="high"` when mounted.

For a Vue Router home view with a statically identifiable first hero and a single image revealed on load, AssetTally can start a native image preload when the entry module runs. The hint only runs at the configured base path without a hash, skips data saver mode and uses the final built URL. The mounted image receives `decoding="async"`. This applies to a single replacement up to 32 KiB and 262,144 pixels, with no responsive alternatives or explicit loading policy. Look for `route-decode` in the detailed report. Set `images.coordinateEntry: false` to disable entry coordination. Plain HTML needs no additional JavaScript.

On eligible React and Vue pages, AssetTally prioritizes the entry module and raises the hero image’s priority at mount. This requires a single synchronous app entry, an early Hero or Masthead and a static sequence of sections. It leaves the next two sections alone and checks the two after them. It adds `loading="lazy"` to at most one image per checked section, only for sources of at least 128 KiB with responsive variants and reserved dimensions. The browser decides when to fetch them. Routed or ambiguous pages skip this coordination.

AssetTally matches static text in HTML or eager components such as App and Hero against simple selectors and font weights in the final CSS. It preloads at most one local WOFF2 file, favoring regular body text, with a default limit of 32 KiB. Existing font preloads, remote and icon fonts, Unicode subsets, dynamic styles and ambiguous matches can suppress the hint. The link uses `crossorigin`. Font files and `font-display` stay intact.

WebKit can fetch a font twice when its response varies by `Origin`. AssetTally skips automatic font hints if `preview.headers` or a deployed `_headers` file declares `Vary: Origin` or `Vary: *`. Detailed reports show `fontSkipped: 'vary-origin'`. Authored links are preserved.

A CDN, reverse proxy or the CORS middleware in `vite preview` may add this header only at request time. If so, use `assetTally({ fonts: { varyOrigin: true } })` in `vite.config.ts`. The `_headers` check applies site-wide. Set `varyOrigin: false` if the rule only covers other paths such as API endpoints.

## Deferring offscreen images

For static HTML, a shared hero background can be preloaded after the stylesheets when every use resolves to one file and at least two large square portraits compete for bandwidth. AssetTally looks for team or testimonial sections after at least two intervening sections. It reserves dimensions and adds `loading="lazy"` to eligible portraits. Scrolling can still download all of them.

With `images.deferSections` enabled, eligible images in later projects, team and gallery sections get native lazy loading. AssetTally looks for a hero and an intervening section, or a static sequence such as `Hero → Features → Highlights` in React or Vue. It checks for reserved dimensions or known fluid sizing first. A hidden dialog can reuse a deferred file. Large local SVGs need explicit dimensions and a matching viewBox. Their contents and URLs stay unchanged. Existing loading controls, conditional sources and `no-assettally` are respected.

This option also controls [hidden slides](images.md#scheduling-hidden-slides). Supported carousels keep the first image, warm nearby photos and request other slides as the user navigates.

## Entry styles

For ordinary client builds with `inlineCss: 'auto'`, a single HTML entry can inline its private, hashed Vite stylesheet in the original cascade position. This saves a blocking request and removes the separate copy from the build. Image and font URLs stay unchanged.

- The estimated gzip range is 12–32 KiB for static HTML. The ceiling rises to 64 KiB if the entry module appears before the stylesheet. Raw CSS is capped at 384 KiB.
- A smaller stylesheet (1.5 to under 12 KiB gzipped) can qualify if one entry script imports it directly, with no nested `@import`, additional static chunks or competing critical requests. The raw HTML and estimated compressed CSS must fit a combined 14 KiB budget. Inspect `renderBlocking.entryDependency` for the evidence. This estimate targets first visits. Network conditions and repeat-visit caching can change the tradeoff.
- For larger sheets, auto mode checks three network profiles. A single later high-priority image, ordinary eager images, deferred body scripts, multiple static chunks, an entry script of at least 384 KiB or at least 16 KiB of preceding HTML can cap the estimate at 30,000 bytes. A later preload or head script reduces it to 15,000 bytes. Three or more urgent requests share the 30,000 bytes equally. HTML beyond the first 14 KiB before the sheet also reduces the budget when an urgent request follows.
- Only adjacent image preloads generated by AssetTally can move ahead of the stylesheet, after viewport metadata. Check `renderBlocking.styleDecision` for the decision, effective budget and counts. Its `estimates` describe CSS transfer time and the network windows used for comparison. The build makes one decision for all visitors without adding runtime detection.
- When inlining a small stylesheet, AssetTally also checks how late the browser will discover a large entry module. A single local entry of at least 384 KiB may get a `modulepreload` link after the viewport tag if the intervening markup is at least 1.5 KiB gzipped and the hint fits the 14 KiB budget. The original script stays in place. Existing loading policies and Vite's `modulePreload: false` take precedence. See `renderBlocking.entryDiscovery` for the decision. Set `images.coordinateEntry: false` to turn off entry coordination.
- `inlineCss: true` bypasses the cost estimate and lower bound. The upper limits and compatibility checks remain. Use `inlineCss: false` to opt out. The detailed report lists the file, raw bytes, gzip estimate and estimate cache status under `renderBlocking.inlinedStyle`.
- Multiple entries, shared styles, relative CSS URLs, explicit `include` or `exclude` filters, manifests, sourcemaps and detected CSP settings disable this optimization. Setting `renderBlocking: false` disables the whole group.

**Check deployment headers.** A build cannot see CSP rules added by a CDN at request time. Set `assetTally({ inlineCss: false })` if production forbids inline styles, scripts expect the original `<link>` or you need a separately cached stylesheet on repeat visits.

## First-render diagnostics and optimization

AssetTally can overlap 2–6 consecutive, independent `const x = await fetch(...)` reads during startup or mounting. Files must exist in the same site's `public` directory. Each file is limited to 32 KiB and the group to 64 KiB. Supported forms include absolute paths, `import.meta.env.BASE_URL + 'data/a.json'` and a narrow set of traceable `loadJSON` helpers using default GET requests.

Values and the first error follow declaration order. A handler can read an earlier binding once its request resolves, even if a later response stalls. Both fixed reads and manifest batches propagate a failure as soon as its turn arrives, even if a later response stalls. Later requests start even if the first one fails. For this group of fixed reads, options, dynamic paths and dependencies on earlier results prevent grouping. Use `exclude` on the module or set `renderBlocking: false` if a static path maps to an API, you override global `fetch`, or request order affects cookies.

**Manifest-driven sections** can load in batches. For example, an entry reads `/list.json`, then runs `item.data = await (await fetch(item.jsonPath)).json()` inside `for (const item of list.parts)`. AssetTally checks the local files, starts up to four reads per batch and writes results in order. Other reads in that batch may start before an error is reported. Some traceable `loadJSON` wrappers and per-item empty-object fallbacks also qualify.

A manifest up to 32 KiB may list 2–16 distinct local JSON paths, up to 48 KiB each and 256 KiB combined. Loops with additional effects stay intact. If the paths, count or order change at runtime, the original loop runs. Set `assetTally({ manifestConcurrency: 1 })` to disable batching alone. The detailed report lists manifests, section paths, bytes and concurrency under `renderBlocking.manifestReads`.

When a startup screen waits for a small local SVG that also serves as the favicon, AssetTally can preload it as an image. This also requires `images.priority`. Script-free HTML stays script-free. Global `fetch` stays untouched. Inspect `renderBlocking.parallelReads` and `renderBlocking.loadingLogo` in the detailed build report.

## Layout stability

For a centered, fixed, full-screen canvas background, AssetTally checks for an element ID and adjacent assignments of `window.innerWidth` and `window.innerHeight` to the bitmap. A CSS rule reserves the initial width only while the canvas is the sole child and has no size or style attributes. The app retains control of drawing and resizing.

For full-screen fixed loaders with a clear exit class and a single `top` transition, AssetTally converts the displacement to `translateY` and keeps the initial position, duration and easing. This works with CSS, inline HTML stylesheets and scoped Vue CSS or SCSS with matching root classes. Conflicting transforms, animations and positioning prevent the rewrite. Detected property-sensitive transition listeners, reads of the loader’s computed `top` or `offsetTop` and known fixed descendants in HTML also preserve the original transition. Check `protectedOverlays` in the detailed report. If external code depends on `transitionend.propertyName === 'top'`, reads or sets the position dynamically, or uses fixed descendants, exclude the stylesheet or set `layoutStability: false`. No runtime script is added.

Use `report: 'detailed'` to inspect `reservedCanvases`, `sectionHints`, `stabilizedOverlays`, `entryBoosted`, `deferredImages`, `criticalFont`, `priorityImages`, `responsiveBackgrounds` and individual references. Static analysis cannot establish the actual fold or LCP element. Compare mobile FCP, LCP, CLS and bytes before and after scrolling, especially when CSS reorders sections.

Use [browser verification](verification.md) to compare the LCP element, layout shifts and render-blocking requests. See [configuration](configuration.md) to turn individual optimizations off.
