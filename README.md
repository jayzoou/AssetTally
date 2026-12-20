# AssetTally

[![npm version](https://img.shields.io/npm/v/assettally.svg)](https://www.npmjs.com/package/assettally)
[![CI](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml/badge.svg?branch=main&event=push)](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml?query=branch%3Amain)
[![Node.js 22.12+](https://img.shields.io/badge/Node.js-22.12%2B-43853d)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![Vite 7 / 8](https://img.shields.io/badge/Vite-7%20%7C%208-646CFF)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)

English · [简体中文](https://github.com/jayzoou/AssetTally/blob/main/README.zh-CN.md) · [Changelog](https://github.com/jayzoou/AssetTally/blob/main/CHANGELOG.md) · [Issues](https://github.com/jayzoou/AssetTally/issues)

[Website](https://jayzoou.github.io/AssetTally/) · [Get started](https://jayzoou.github.io/AssetTally/docs/) · [Benchmarks](https://jayzoou.github.io/AssetTally/benchmarks/) · [HooBank report](https://jayzoou.github.io/AssetTally/reports/hoobank/)

**Optimize images and first paint in one Vite build.**

Add AssetTally to `vite.config.ts` for React, Vue 3 or plain HTML. It generates responsive images, reduces render-blocking CSS and coordinates hero images, entry scripts and critical fonts. Keep your entry points, router and output directory. Script-free HTML stays script-free.

With SidePages on Vite 8, AssetTally can inline eligible page-specific styles and start loading late hydration modules earlier. See [static generation and hydration](#static-generation-and-hydration) for CSP settings and limits.

The build summary shows what changed on disk. Optional Chromium verification compares bytes downloaded, FCP, LCP and CLS in a local HTML report.

## Installation

Requires **Node.js 22.12+** and **Vite 7 or 8**.

```sh
npm install -D assettally
```

Keep optional dependencies enabled for Sharp. If Sharp is unavailable, AssetTally keeps the original images and reports the failure.

Add the plugin to `vite.config.ts` alongside your existing plugins. No other app files need edits.

```ts
import { defineConfig } from 'vite'
import assetTally from 'assettally/vite'

export default defineConfig({
  plugins: [assetTally()],
})
```

Use `[react(), assetTally()]` or `[vue(), assetTally()]` in framework projects. Run your usual `vite build` and `vite preview`. Dev mode keeps the original images.

### Static generation and hydration

With SidePages 1.1.0 on Vite 8, keep the site's build command and register `assetTally()` in the Vite plugins. No browser or route list is required. The plugin protects the client module graph and checks each document **after** SidePages assembles the HTML. This works with a Vite manifest, multiple hydration entries, a subpath base and hybrid routing.

- A private blocking stylesheet can become a `<style>` at the original link position. The page budget is 4 KiB of estimated gzip CSS. The estimated combined transfer must not increase. Shared, runtime-referenced, managed or non-portable styles stay linked. Original assets stay available for navigation. Script-free pages stay script-free.
- For a verified `#sidepages-root` and a late hydration module (at least 14 KiB of gzip HTML ahead of it), the head can preload that module and up to two small modules with deeper static imports. No dynamic routes are prefetched. This adds HTML bytes and can reduce the time until interaction. Measure on your own network. Use `build.modulePreload: false` in Vite or `images.coordinateEntry: false` in AssetTally to opt out.
- The SPA fallback, unknown or partial hydration boundaries, app markup, images and font hints stay unchanged. Avoid client-only opt-out attributes on server markup. Use `inlineCss: false` when CSP is set by your server or CDN. Use `renderBlocking: false` to disable both head optimizations, or `mode: 'audit'` for read-only SSG analysis.
- With `report: 'detailed'`, inspect `.assettally/build.json` → `staticPages.pages[].decisions`. The legacy `buildTier: 'disabled'` describes the client transform only. Check `finalHtml`, `applied`, `htmlDelta` and `estimatedRequestDelta` separately. Subsequent site hooks can change the result.
- Detailed SidePages reports include `staticPages.cssMapping`. Before any edits, `composites` matches static stylesheets against ordered client CSS fragments. `adjacent` shows where stylesheet pairs also occur separately across pages or dynamic imports. Graph counts do not measure actual downloads. This diagnostic leaves links and loaders unchanged. Disable it with `analyze: { css: false }`. See the [shared CSS experiments](https://github.com/jayzoou/AssetTally/blob/main/docs/css-mapping.zh-CN.md).

For **HTML generated after Vite**, configure `assetTally({ ssg: 'external' })` before building. This protects the client even when the renderer is invisible to Vite. In the build script, after rendering and before hashing, compressing or indexing HTML, call the same page optimizer on the generated directory.

```js
import { optimizeStaticPages } from 'assettally'

const report = await optimizeStaticPages('dist', { base: '/' })
console.log(report.applied, report.failed)
```

The helper accepts `mode`, `inlineCss`, `renderBlocking` and `base`. Pass the same policies to both calls. It only inlines eligible styles on script-free pages with absolute local URLs and rejects symlinks. Use a dedicated generated directory. Run `npx assettally verify dist --runs 3` after all site hooks. See the [architecture, compatibility and benchmark](https://github.com/jayzoou/AssetTally/blob/main/docs/ssg.zh-CN.md).

**Read the build summary.** `Image files` shows generated bytes minus pruned originals and savings on public copies. A positive value means more disk space used by image files. Responsive variants can increase that total while shrinking downloads on phones. `build window` includes Vite work. Use `report: 'detailed'` for the breakdown and optional browser verification to measure transfers.

## What gets optimized

- Native `img` tags in HTML, JSX, TSX and Vue SFC templates. Static imports, explicit public URLs and local backgrounds in CSS, static HTML styles and Vue CSS are supported.
- Static object fields, array items in React `map` and Vue `v-for`, and local JS/TS data imports. An image URL can still be used by a link or detail view.
- Static image props across up to three local React function components or Vue 3 `<script setup>` components. A chain such as `<Card image={photo} />` → `<Avatar src={image} />` → `<img src={src} />` can deliver responsive candidates to the final `img` while keeping the existing image prop a string. Rules along the chain and opt-outs on the native image apply.
- Before writing output, the plugin prunes superseded hashed originals and updates the manifest. It keeps public files, fixed filenames, responsive fallbacks and files referenced by other pages, styles or chunks.
- Local PNG and JPEG files selected by display width, source dimensions and expected savings. Candidates include recompressed PNG and WebP on modern targets. Lossy candidates pass a localized quality check. Same-width replacements must save at least 8 KiB and 10%.
- Automatic `sizes` and `srcset` for native images with a recognizable layout. Browsers choose a candidate based on the viewport and pixel density. The full-width fallback stays available.
- Existing `picture`, `srcset`, `sizes`, dimensions, events and loading hints stay intact. Dynamic bindings use a small compiled URL lookup. No extra package or global lazy loading policy is required.

Tagged 8-bit RGB PNGs normally get same-width lossless optimization. A verified square container with a square source can also get smaller candidates. The ICC bytes must match exactly. Alpha and visible colors must match a reference at the same dimensions before and after color management.

Unresolved bindings, ambiguous prop uses, unknown spreads, remote URLs, animations, unsupported color profiles, EXIF rotation and known preload conflicts are skipped. The first version targets client builds. Use `mode: 'audit'` without page markers for custom SSR. Recognized hydration and prerender integrations disable client-side rewrites. Library, server and watch builds are outside the optimization scope.

## Small image selection

`assetTally()` defaults to `images.minBytes: 'auto'`. The build works without a browser.

- Files under 8 KiB are skipped. Files of 64 KiB or larger use the standard optimization policy.
- In between, AssetTally estimates the display width from static styles and containers using a 416px reference viewport. It tries a single 2× candidate, or 3× if the original is at least five times the estimated width. A 192px source shown as a 32px avatar can get a 96px candidate.
- By default an automatic resize must save at least 8 KiB and 20%. When the layout is unclear or resizing offers little benefit, a same-width encode is considered only if the expected savings justify it. Output must pass the actual savings and quality checks.
- Set `widths` to supply your own ladder. Use `assetTally({ images: { minBytes: 65536 } })` for the previous fixed threshold or `8192` to include more low-density screens.

With `report: 'detailed'`, inspect `references[].threshold` for the decision, projected width and estimated savings. Use `status`, `replacementBytes` and `variants` to check what shipped. Optional browser verification measures actual selections and downloads.

## Automatic responsive images

If an existing stylesheet gives an image the full viewport width on mobile and half the viewport from 720px up, `assetTally()` can generate `sizes="(min-width: 720px) 50vw, 100vw"`. No markup changes are required. When the stylesheet controls height and both dimensions are absent, the plugin can add the source width and height to reserve space.

| Source | Supported patterns |
| --- | --- |
| HTML, React, Vue | Static inline declarations, literal React style objects and literal Vue style bindings |
| Local CSS | Linked or embedded styles, direct side-effect CSS imports in the entry or current module and Vue SFC styles. Simple selectors, pixel and viewport widths, percentages, pixel caps and basic width media queries |
| Tailwind | Recognized utility sheets with static width classes and explicitly declared breakpoints. JSX also supports a limited set of stacked layouts that switch to two equal `flex-1` columns |
| Parent containers | Nested widths and pixel caps, content and border boxes, horizontal padding, margins, borders and column gaps in px or rem |
| Columns | Equal Grid tracks, non-wrapping equal Flex items with a known minimum, and simple pixel breakpoints. Static Tailwind spacing and columns are supported |

A two-column grid with 16px padding on both sides and a 12px gap leaves `calc(50vw - 22px)` per column. At 390px the image is 173 CSS pixels wide. A 2× screen needs 346 image pixels. AssetTally uses the existing styles to generate `sizes` and candidate files. The browser chooses the file without extra JavaScript.

For predictable tracks use `repeat(2, minmax(0, 1fr))` or equal `flex: 1` items with `min-width: 0`. Dynamic children, spanning cells, wrapping, conflicting rules and unknown widths can prevent inference. The plugin then keeps the existing viewport estimate or same-width optimization. Percentage estimates assume the container fits the viewport. For scrolling or script-driven layouts, specify `sizes` in a rule or disable `responsive`.

### High-DPR screens and build budgets

AssetTally evaluates supported container layouts at 368, 416 and 430 CSS pixels. A single high-density candidate can cover multiple phones. Large lazy cards may get a 1120w candidate for slots up to about 373 CSS pixels at 3×. The estimate includes hover zoom for eligible covers. Wider layouts and tight budgets can still lead to a full-size request.

The browser selects a file with `sizes` and `srcset`. No device detection script is required. AssetTally considers the slot width, source resolution and byte budget before adding a 3× candidate. Large copied cards can share a single candidate across densities. When a smaller file has already been encoded, its size helps predict whether another width will fit. A high-resolution fallback remains available.

```ts
// Optional limits per image plan in vite.config.ts
assetTally({
  images: {
    maxVariantPixels: 1_000_000,
    maxVariantBytes: 512 * 1024,
    maxPublicBytes: 'auto',
  },
})
```

`maxVariantPixels` applies before encoding. `maxVariantBytes` uses actual encoded sizes. Each layout and policy combination has its own budget. Site totals, source decoding and same-width replacements are outside these limits. The detailed report counts planned resize pixels including cache hits (`variantPixels`), widths skipped for budget reasons (`budgetSkips`) and plans passing the high-density encoding checks (`highDprVariants`). Runtime URL tables apply a separate 512 KiB aggregate limit. Check `references[].widths` for the final selection.

Vite copies originals from `public` to the output. For each such image, `maxPublicBytes` limits the combined bytes of the same-width replacement and all smaller files for one layout and policy. It excludes the copied original and does not affect module imports. The default `'auto'` allows up to the original file size for automatic selection in `balanced` mode. Responsive high-DPR layouts with multiple slots can use an extra 10%, up to 8 KiB, to avoid falling back to a larger file at 2×. Explicit `widths`, `sizes` and the `lossless` strategy opt out of the automatic cap.

Set a nonnegative integer for a hard byte limit, including manual selections. Use `0` to keep only the copied original or `false` to turn off this limit. Tight limits can increase mobile downloads. The detailed report lists `references[].publicBudget`, skipped files (`publicBudgetSkips`) and width adjustments (`adjustedWidths`). `generatedImageBytes` counts each generated image path once. Compare the output with a plain Vite build to measure the net change in deployment size.

### Preserve public image URLs

`images.recompressPublic` is on by default. For eligible optimized static images copied by Vite, AssetTally can recompress the output PNG while retaining its URL, format, dimensions, pixels and metadata. Source files stay unchanged. Each build considers up to 32 non-interlaced 8-bit RGB or RGBA images between 16 and 512 KiB with at most 262,144 pixels. The copy must save at least 1 KiB and 3%.

Animations, embedded content credentials, unknown chunks, runtime JSON references and explicit opt-outs keep the original file. For byte-level checks, file hashes or external signatures, set `assetTally({ images: { recompressPublic: false } })` in `vite.config.ts`. Turning off `prune` or `compress`, or setting `maxPublicBytes` to zero, also disables this step. Reports list the original paths and sizes before and after compression (`publicCopies`), total savings (`publicBytesSaved`) and cache hits (`publicCacheHits`).

### Decoding and scheduling

Component layout probes and image processing can overlap with unrelated modules. Callers and forwarding components wait for their own image plans before transformation.

For unprofiled PNGs, multiple widths can share one decode up to three megapixels, or 4.5 megapixels for eligible automatic public covers. Up to three plans run together, including two large decodes. A fully cached plan skips decoding. The report includes `peakPlans`, `lightPlans`, `sharedDecodes` and `decodeReuses`.

Each encoder reserves up to 24 MiB for shared PNG surfaces. When the pool is full, Sharp resizes directly from the source. On eligible large screenshots, AssetTally checks every alpha byte before dropping a fully opaque channel. `peakSharedBytes` records peak reservations, `streamedDecodes` counts plans that bypassed sharing and `opaqueDecodes` counts compacted surfaces.

On hosts with at least four available CPUs, a third medium PNG card can run alongside other jobs if its decoded pixels fit one third of the shared buffer budget and each output fits 720,000 pixels. Large covers keep their existing limits. `mediumCards` counts eligible plans, including cache hits.

Encoding and validation share an estimated budget of 20 million pixels. A larger job runs alone. `peakSurfacePixels` and `surfaceWaits` show estimated load and queued candidates. Actual process memory also includes Sharp's internal buffers, Vite and framework compilers. Profiled WebP thumbnails up to one megapixel share a lossless tagged resize for encoding and display checks. The profile and unmanaged pixels are checked separately.

The default adds up to three widths without upscaling. Each automatically chosen file must save at least 1 KiB and 10% over the fallback. Together they cannot exceed the fallback size or 1 MiB. PNG variants are checked against a resized reference for identical visible pixels and alpha. A smaller download can still increase deployment size. Set `report: 'detailed'` to inspect `layouts.inferred`, `layouts.applied` and each reference’s `layout`, `sizes` and `variants`. `layout.geometry` records the inferred layout type and phone width estimate when the container changes the result.

Lazy Tailwind images with `loading="lazy"`, `w-full object-cover` and no height or crop constraints can use `sizes="auto, 100vw"`. Supporting browsers use the rendered width. Others fall back to the viewport width. AssetTally generates up to two widths by default and reuses the original in `public` as the high-resolution fallback. Detected section reordering, implicit grid tracks and alignment conflicts disable the affected deferral or column estimate.

For non-lazy cards with a maximum height and no fixed height, such as `w-full max-h-80 object-cover`, the plugin accounts for hover zoom up to 1.1×. It recognizes simple fractional Tailwind v4 widths on a direct React mount node. For static lists it can also account for horizontal padding when both callers and nested wrappers have predictable spacing. Both card patterns can reuse copied originals in `public` and try WebP first. PNG candidates retain lossless pixel checks. For inputs of at least 512 KiB, the two primary candidates share a limit of one third of the input or 512 KiB, whichever is smaller. A tight budget may leave only the high-density candidate.

For large non-lazy covers with known horizontal spacing, AssetTally samples 360, 390, 393, 412 and 430 CSS px at 3×. A compact candidate must save at least 8 KiB on a smaller phone and recover its file size in 12 visits with equal weighting across those widths. The build checks actual bytes after encoding. This extra file is capped at 416 KiB and 10% of the source. The set including it must fit within 20% of the source and 1 MiB. `maxVariants`, `maxVariantPixels` and `maxVariantBytes` still apply. Check `compactVariants` and `compactSkips` for accepted and skipped steps. Set explicit `widths` or `sizes` to customize selection.

For JPEG covers with an ICC profile, an extra intermediate width must also save an average of at least 8 KiB across those five screens (or `minSavingsBytes` if higher). `marginalSkips` counts candidates rejected by this estimate before encoding. The low and wide candidates keep their original budgets and quality checks. A smaller phone can download the next larger width in exchange for fewer generated files.

Static lists preserve template order. Public cards with a height cap can inspect metadata early. Small cards with bounded input and output dimensions can use a third slot. An idle queue groups up to six automatic covers for at most 2 ms and starts up to two large PNGs first. Requests already in progress retain their positions. When a PNG uses many bytes per pixel, AssetTally measures the first result before spending time on a second size that may exceed the budget.

### CSS backgrounds

Use one local image with static gradients in CSS files, HTML `<style>` blocks and plain or scoped Vue CSS. AssetTally recognizes shorthand followed by `background-size`. When a mobile variant saves enough bytes, an adjacent media rule preserves the layer order and the desktop fallback. No runtime script is required.

```css
.hero {
  max-height: 320px;
  background: linear-gradient(#0003, #0009), url("./banner.jpg") no-repeat center center;
  background-size: cover;
}
```

- Static HTML such as `style="background-image: url('./banner.jpg')"` supports same-size replacements only. Set `no-assettally` on the element to opt out. JSX style objects and dynamic Vue bindings are outside this scope.

- For non-repeating `contain`, `100% auto` and `cover` with a pixel `height` or `max-height`, a smaller version can serve screens up to 480px wide at up to 2× density. Cover calculations include both dimensions and the source aspect ratio. Unknown cover heights retain the full image.
- For centered, non-repeating PNGs at natural size, the plugin can trim hidden sides in bounded layouts while preserving pixel density and center alignment. Mobile background variants require a source of at least 64 KiB. They use their own media conditions, independent of the `sizes` and `widths` settings for image tags.
- Multiple bitmap layers, dynamic gradients, sprites, existing `image-set()` expressions and conflicting rules can prevent optimization. For horizontal overflow, styles overridden across files or script-controlled layouts, disable `responsive` with an asset rule.

With automatic quality, AssetTally tests a small central tile of selected dense JPEG backgrounds to choose a WebP quality. Every full candidate still has to pass the pixel and savings checks. Setting `images.quality` or a matching rule's `quality` fixes the value. Lossless mode skips this prediction.

In detailed reports, `skippedPrepass` explains a skipped component scan, `predictedSkips` counts decisions to skip encoding, `photoProbes` counts tile trials and `references[].webpQuality` shows the automatic quality used for a same-size replacement. `encoded` counts full candidate encodes only.

### Critical images, scripts and fonts

With a single HTML entry, AssetTally looks for one unambiguous hero, masthead or banner image. Preloads use the final Vite URLs. Responsive images reuse `imagesrcset` and `imagesizes`, and responsive backgrounds use mutually exclusive media conditions. Shared background assets, existing preloads, explicit loading policies, conditional rendering or competing candidates can suppress the hint. Detected route components avoid global preloads. Eligible Vue hero images can receive `fetchpriority="high"` when mounted.

For a Vue Router home view with a statically identifiable first hero and a single image revealed on load, AssetTally can start a native image preload when the entry module runs. The hint only runs at the configured base path without a hash, skips data saver mode and uses the final built URL. The mounted image receives `decoding="async"`. This applies to a single replacement up to 32 KiB and 262,144 pixels, with no responsive alternatives or explicit loading policy. Look for `route-decode` in the detailed report. Set `images.coordinateEntry: false` to disable entry coordination. Plain HTML needs no additional JavaScript.

On eligible React and Vue pages, AssetTally prioritizes the entry module and raises the hero image’s priority at mount. This requires a single synchronous app entry, an early Hero or Masthead and a static sequence of sections. It leaves the next two sections alone and checks the two after them. It adds `loading="lazy"` to at most one image per checked section, only for sources of at least 128 KiB with responsive variants and reserved dimensions. The browser decides when to fetch them. Routed or ambiguous pages skip this coordination.

AssetTally matches static text in HTML or eager components such as App and Hero against simple selectors and font weights in the final CSS. It preloads at most one local WOFF2 file, favoring regular body text, with a default limit of 32 KiB. Existing font preloads, remote and icon fonts, Unicode subsets, dynamic styles and ambiguous matches can suppress the hint. The link uses `crossorigin`. Font files and `font-display` stay intact.

WebKit can fetch a font twice when its response varies by `Origin`. AssetTally skips automatic font hints if `preview.headers` or a deployed `_headers` file declares `Vary: Origin` or `Vary: *`. Detailed reports show `fontSkipped: 'vary-origin'`. Authored links are preserved.

A CDN, reverse proxy or the CORS middleware in `vite preview` may add this header only at request time. If so, use `assetTally({ fonts: { varyOrigin: true } })` in `vite.config.ts`. The `_headers` check applies site-wide. Set `varyOrigin: false` if the rule only covers other paths such as API endpoints.

For static HTML, a shared hero background can be preloaded after the stylesheets when every use resolves to one file and at least two large square portraits compete for bandwidth. AssetTally looks for team or testimonial sections after at least two intervening sections. It reserves dimensions and adds `loading="lazy"` to eligible portraits. Scrolling can still download all of them.

With `images.deferSections` enabled, eligible images in later projects, team and gallery sections get native lazy loading. AssetTally looks for a hero and an intervening section, or a static sequence such as `Hero → Features → Highlights` in React or Vue. It checks for reserved dimensions or known fluid sizing first. A hidden dialog can reuse a deferred file. Large local SVGs need explicit dimensions and a matching viewBox. Their contents and URLs stay unchanged. Existing loading controls, conditional sources and `no-assettally` are respected.

### Entry styles

For ordinary client builds with `inlineCss: 'auto'`, a single HTML entry can inline its private, hashed Vite stylesheet in the original cascade position. This saves a blocking request and removes the separate copy from the build. Image and font URLs stay unchanged.

- The estimated gzip range is 12–32 KiB for static HTML. The ceiling rises to 64 KiB if the entry module appears before the stylesheet. Raw CSS is capped at 384 KiB.
- A smaller stylesheet (1.5 to under 12 KiB gzipped) can qualify if one entry script imports it directly, with no nested `@import`, additional static chunks or competing critical requests. The raw HTML and estimated compressed CSS must fit a combined 14 KiB budget. Inspect `renderBlocking.entryDependency` for the evidence. This estimate targets first visits. Network conditions and repeat-visit caching can change the tradeoff.
- For larger sheets, auto mode checks three network profiles. A single later high-priority image, ordinary eager images, deferred body scripts, multiple static chunks, an entry script of at least 384 KiB or at least 16 KiB of preceding HTML can cap the estimate at 30,000 bytes. A later preload or head script reduces it to 15,000 bytes. Three or more urgent requests share the 30,000 bytes equally. HTML beyond the first 14 KiB before the sheet also reduces the budget when an urgent request follows.
- Only adjacent image preloads generated by AssetTally can move ahead of the stylesheet, after viewport metadata. Check `renderBlocking.styleDecision` for the decision, effective budget and counts. Its `estimates` describe CSS transfer time and the network windows used for comparison. The build makes one decision for all visitors without adding runtime detection.
- When inlining a small stylesheet, AssetTally also checks how late the browser will discover a large entry module. A single local entry of at least 384 KiB may get a `modulepreload` link after the viewport tag if the intervening markup is at least 1.5 KiB gzipped and the hint fits the 14 KiB budget. The original script stays in place. Existing loading policies and Vite's `modulePreload: false` take precedence. See `renderBlocking.entryDiscovery` for the decision. Set `images.coordinateEntry: false` to turn off entry coordination.
- `inlineCss: true` bypasses the cost estimate and lower bound. The upper limits and compatibility checks remain. Use `inlineCss: false` to opt out. The detailed report lists the file, raw bytes, gzip estimate and estimate cache status under `renderBlocking.inlinedStyle`.
- Multiple entries, shared styles, relative CSS URLs, explicit `include` or `exclude` filters, manifests, sourcemaps and detected CSP settings disable this optimization. Setting `renderBlocking: false` disables the whole group.

**Check deployment headers.** A build cannot see CSP rules added by a CDN at request time. Set `assetTally({ inlineCss: false })` if production forbids inline styles, scripts expect the original `<link>` or you need a separately cached stylesheet on repeat visits.

### First-render diagnostics and optimization

AssetTally can overlap 2–6 consecutive, independent `const x = await fetch(...)` reads during startup or mounting. Files must exist in the same site's `public` directory. Each file is limited to 32 KiB and the group to 64 KiB. Supported forms include absolute paths, `import.meta.env.BASE_URL + 'data/a.json'` and a narrow set of traceable `loadJSON` helpers using default GET requests.

Values and the first error follow declaration order. Later requests start even if the first one fails. For this group of fixed reads, options, dynamic paths and dependencies on earlier results prevent grouping. Use `exclude` on the module or set `renderBlocking: false` if a static path maps to an API, you override global `fetch`, or request order affects cookies.

**Manifest-driven sections** can load in batches. For example, an entry reads `/list.json`, then runs `item.data = await (await fetch(item.jsonPath)).json()` inside `for (const item of list.parts)`. AssetTally checks the local files, starts up to four reads per batch and writes results in order. Other reads in that batch may start before an error is reported. Some traceable `loadJSON` wrappers and per-item empty-object fallbacks also qualify.

A manifest up to 32 KiB may list 2–16 distinct local JSON paths, up to 48 KiB each and 256 KiB combined. Loops with additional effects stay intact. If the paths, count or order change at runtime, the original loop runs. Set `assetTally({ manifestConcurrency: 1 })` to disable batching alone. The detailed report lists manifests, section paths, bytes and concurrency under `renderBlocking.manifestReads`.

When a startup screen waits for a small local SVG that also serves as the favicon, AssetTally can preload it as an image. This also requires `images.priority`. Script-free HTML stays script-free. Global `fetch` stays untouched. Inspect `renderBlocking.parallelReads` and `renderBlocking.loadingLogo` in the detailed build report.

### Layout stability

For a centered, fixed, full-screen canvas background, AssetTally checks for an element ID and adjacent assignments of `window.innerWidth` and `window.innerHeight` to the bitmap. A CSS rule reserves the initial width only while the canvas is the sole child and has no size or style attributes. The app retains control of drawing and resizing.

For full-screen fixed loaders with a clear exit class and a single `top` transition, AssetTally converts the displacement to `translateY` and keeps the initial position, duration and easing. This works with CSS, inline HTML stylesheets and scoped Vue CSS or SCSS with matching root classes. Conflicting transforms, animations and positioning prevent the rewrite. If code depends on `transitionend.propertyName === 'top'`, reads or sets the position dynamically, or uses fixed descendants, exclude the stylesheet or set `layoutStability: false`. No runtime script is added.

Use `report: 'detailed'` to inspect `reservedCanvases`, `sectionHints`, `stabilizedOverlays`, `entryBoosted`, `deferredImages`, `criticalFont`, `priorityImages`, `responsiveBackgrounds` and individual references. Static analysis cannot establish the actual fold or LCP element. Compare mobile FCP, LCP, CLS and bytes before and after scrolling, especially when CSS reorders sections.

### Images passed through components

Keep your component API. At build time the plugin follows local static imports and literal dynamic imports from the entry. It reads the final image styles and identifiable container widths. Square Vue avatars can also use basic `aspect-ratio` rules, media queries and CSS variables declared in a surrounding slot component. Projects with Sass can reuse their Vite SCSS configuration.

Only calls with valid, smaller candidates receive extra selection props. The browser picks the image. Framework bundles gain a small amount of prop code and asset URLs. Plain HTML gains no scripts.

Dynamic data, complex selectors and ambiguous prop usage may prevent inference. Set `images: { componentResponsive: false }` to keep same-width replacements for forwarded images. Place AssetTally before other pre-transform plugins that rewrite the same component.

### Images in lists and cards

No template changes are required. The plugin recognizes patterns like these when the data can be traced to local PNG/JPEG imports or root-relative public URLs.

| Existing code | Example |
| --- | --- |
| React | `cards.map(({image}) => <img src={image} />)` |
| Vue | `<Thumb v-for="card in cards" :image="card.image" />` |
| Object entries | `Object.entries(cards).map(([id, item]) => <img key={id} src={item.IMAGE} />)` |
| Vue object iteration | `<img v-for="(card, id) in cards" :key="id" :src="card.image" />` |
| Static object | `<img src={page.hero.cover} />` |
| Record prop | `<Card item={card} />` with `<img src={item.image} />` inside |

Supported sources include literal arrays and objects of up to 128 items, `Object.entries`, `Object.values`, nested destructuring, numeric indexes, and static initial values of imported React `useState` and Vue `ref`, `shallowRef` or `reactive`. The plugin also understands simple React `memo` wrappers and a single object spread over known records with one image field. Nested loops, arbitrary function calls, conflicting attributes and ambiguous wrappers are skipped.

You can pass the collection to a directly imported local component, as in `<Grid data={DB.projects} />`. AssetTally follows the prop to an image in a loop inside a default-exported React function component or Vue `<script setup>` component. This requires `dataSources` and `componentResponsive`, both enabled by default.

A small lookup in the compiled framework component matches the current URL, so reordering the list is safe. Unknown values pass through. Shared records are preserved. No extra package or browser scan is needed. Plain HTML uses the existing static path and stays script-free.

Set `report: 'detailed'` to inspect `dataImages.traced`, `optimized`, `responsive` and each reference’s `dataSource`. Counts are per distinct source URL at a render site. The `imageAssets.identified`, `optimized` and `responsive` counts deduplicate by source file path across the project. A recognized asset can still fall below `images.minBytes` or fail a quality or savings check.

### Local JSON loaded at runtime

When an app loads a fixed path such as `fetch(import.meta.env.BASE_URL + 'data/cards.json')`, AssetTally follows local links such as `jsonPath` and finds PNG and JPEG paths in fields such as `image`, `src` and `avatar`. It supports React `<img src={row.image} />`, Vue `:src` with `<script setup>` and `img.src` on newly created images in native ES modules.

The compiled code matches the final URL exactly. When a width can be inferred from CSS, static inline styles or a fixed `img.width` assigned before `src` in native JavaScript, the browser selects a candidate using `srcset` and `sizes`. Set `images.sizes` and `images.widths` to specify a ladder. Without a reliable width, only same-size alternatives are considered.

If JSON selects a React view by `component` and it renders `items` through a clearly sized square avatar, the hidden preloader and display component can share candidates. When one selector reduces a pixel-valued CSS variable across ordered `max-width` queries, the generated `sizes` follows those breakpoints. Ambiguous conditions use the largest known edge.

Originals and JSON stay in `public` and in the output, so deployments can grow. If images change at the same URL after deployment, rebuild or disable `images.runtimeSources`. Remote URLs, query strings, unknown values and author-managed `srcset` pass through. Use `no-assettally` to skip a tag. This requires a single HTML entry, a root-relative `base` and public file copying. Each build reads up to 32 JSON files and considers up to 64 images.

In detailed reports, `runtimeImages` counts files, bindings, candidates and optimized sources. When responsive candidates exist, `runtimeImages.responsive` counts the corresponding source images. Candidates may include content the page never displays. Check the browser network log to confirm transfers.

## Configure by project, asset or importer

```ts
assetTally({
  report: 'detailed',
  exclude: ['public/brand/**'],
  images: { quality: 88, maxVariants: 3 },
  rules: [
    {
      name: 'cards',
      match: { importer: 'src/**/Card.{tsx,vue}', kind: 'img' },
      widths: [320, 640, 960],
      sizes: '(max-width: 640px) 100vw, 320px',
    },
    {
      name: 'editorial',
      match: { asset: 'src/articles/**' },
      ignore: ['webp'],
    },
  ],
})
```

| Option | Behavior |
| --- | --- |
| `ssg` | Default `'auto'`. Use `'external'` to protect the client before an external render |
| `mode` | `'optimize'` by default. Use `'audit'` to report without encoding |
| `images` | Set to `false` to disable all image work. Toggle `elements`, `backgrounds` and `public` independently |
| `images.dataSources` | Enabled by default. Disable list and object analysis and metadata for shared record fields |
| `images.runtimeSources` | Enabled by default. Disable local JSON image matching with `false`. Requires `dataSources`, `elements` and `public` |
| `images.runtimeResponsive` | Enabled by default. Set to `false` to disable responsive selection for runtime images only. Requires `runtimeSources`, `responsive` and a strategy that permits resizing |
| `images.components` | Follow unambiguous image props across local components. Enabled by default |
| `images.componentResponsive` | Enabled by default. Disable for same-width forwarding while retaining responsive variants on direct references |
| `images.recompressPublic` | Losslessly recompress eligible public PNG copies at the original URLs. On by default |
| `images.prune` | Enabled by default. Disable when external consumers rely on original Vite manifest keys |
| `images.compress / webp / responsive` | Same-format recompression, WebP candidates and smaller variants. All enabled by default |
| `images.strategy` | `'balanced'` by default. `'lossless'` requires identical decoded RGBA and disables resizing |
| `images.backgroundResponsive` | Enabled by default. Disable for same-width backgrounds only. Turning off `responsive` also disables mobile backgrounds |
| `images.priority` | Enabled by default. Set to `false` to disable image hints, automatic image preloads and associated lazy loading |
| `images.deferSections` | Enabled by default. Requires `images.priority`. Controls later section and dialog scheduling |
| `inlineCss` | Defaults to `'auto'`. Also accepts `true` or `false` for entry and static page CSS inlining |
| `manifestConcurrency` | Defaults to `4`. Values `1`–`4` control section reads after a manifest loads. Requires `renderBlocking` |
| `renderBlocking` | Enabled by default. Controls parallel startup JSON reads and loading-screen logo preloads |
| `layoutStability` | Enabled by default. Set to `false` to disable loader and canvas fixes. Audit mode leaves CSS untouched |
| `images.coordinateEntry` | Enabled by default. Set to `false` to disable entry coordination and associated lazy loading. Requires `images.priority` |
| `fonts` | Defaults to `{ preload: true, maxBytes: 32768 }`. Set `fonts: false` to disable preloading. Independent of `images` and `analyze.fonts` |
| `images.autoSizes` | Defaults to `true`. Set to `false` to require explicit `sizes`. `widths` alone changes candidate widths only |
| `images.containerSizes` | Defaults to `true`. Set to `false` to skip parent spacing and column analysis while retaining basic `autoSizes` |
| `images.highDpr` | Enabled by default. Set to `false` for the previous automatic width selection. Explicit `widths` or `sizes` take precedence |
| `images.maxVariantPixels` | Combined output pixel count per resize plan, with no extra limit by default. Zero disables smaller variants |
| `images.maxVariantBytes` | Combined bytes of smaller candidates for each selection, default 1 MiB. Zero disables smaller variants. Originals and same-width replacements are outside this budget |
| `images.maxPublicBytes` | Combined bytes of new same-width and smaller files per copied public image plan. Defaults to `'auto'`. Accepts nonnegative integers or `false` |
| `images.quality / widths / sizes / maxVariants` | Lossy quality 1–100, candidate pixel widths, layout hint and variant limit 1–6 |
| `images.minBytes / minSavingsBytes / minSavingsPercent` | Defaults of `'auto'`, 8192 and 10. The savings limits apply to same-width replacements and small candidates in auto mode |
| `include / exclude` | Root-relative source globs, including `public/`. Exclusions win |
| `rules` | Match by `asset`, `importer` and `kind` (`img` or `background`). Use `ignore: true` or a list of methods |
| `analyze` | Toggle `fonts`, `css` and `js` reports independently. These analyses do not rewrite code or fonts |
| `report / cache` | `'summary'` by default, `'detailed'` for JSON, `false` for quiet builds. `cache: false` uses temporary files |
| `verify` | Off by default. Accepts `true` or browser options |

All fields in a match must agree. Any glob in a field can match. Disabled methods accumulate across rules. Later rules can override quality, widths and sizes individually. Rules cannot undo exclusions or a lossless constraint.

### Optional per-image exceptions

```html
<img src="/hero.png" alt="Cover" />
<img src="/hero.png" alt="Original" no-assettally />
<img src="/gallery.png" alt="Gallery" no-assettally="webp responsive" />
```

An empty marker or `all` protects this reference only. A space-separated list disables selected methods. `no-assettaiiy` is accepted as an alias. Unknown values trigger a warning and protect the image. Dynamic markers fail compilation. Only native `img` tags consume markers in development, audit and production. Remove optional markers if you remove the plugin.

## Measure the result

`report: 'detailed'` writes `.assettally/build.json` outside the site. It includes reference locations, matched rules, skip reasons, variant sizes, retained public originals, duplicate fonts, entry dependencies and cache hits. Consider ignoring `.assettally/` in your app.

The `impact` section separates file changes and build cost.

- `netImageBytes` counts each generated path once and subtracts `prunedBytes` and `publicBytesSaved`. Inline images and changes in HTML, JS and CSS are outside this calculation. Compare both output directories for the total deployment difference. Disk totals reflect the Vite writeBundle snapshot. Plugins that write later can change the final directory.
- `cost` includes the build window, time with at least one measured task active, longest tracked stage, encodes and cache hits. Stages include waits and may overlap. To measure added cost, alternate builds with and without the plugin, comparing cold and warm medians separately.
- `runtime.sassHits` and `runtime.sassProbes` count reuse and compilation for private thumbnail measurements. Check `timings.stages.runtimeCatalog`, `runtimeLayouts` and `runtimeSass` for JSON discovery, layout measurement and Sass compilation. Unused stages are absent. Vite still builds application styles. AssetTally checks live JSON, Sass dependencies and compiler options before reuse.

The default summary counts output sizes without hashing every file or building the report's dependency graph. Simple, empty Vite mount pages use a narrow HTML fast path. Other pages use the full HTML parser. Both report modes apply the same optimizations.

In light builds, JSX with only literal remote images can skip import analysis. Simple Vue templates can use the template parser directly. Local and dynamic sources still go through the relevant asset checks. If another use of a component prop requires the original URL, AssetTally budgets responsive candidates against that original and skips the unused full-size replacement.

The report shows the analysis scope in `buildTier`. AssetTally selects it again on every build without extra configuration.

- `light` skips the component prepass. Check `skippedPrepass` for no PNG/JPEG files, all images below threshold, or large images at the repository root with no detected consumers. Normal transforms still handle markers and native images. The plugin reads up to eight directories at a time. It waits for a supported local image or a runtime binding before loading module layout styles. `fastModules` counts Vue modules where the plugin could rule out setup-based prop forwarding.
- `direct` processes modules directly. For example, a larger Vue app with eligible images only in the public directory can skip the graph walk when the scan rules out image forwarding and runtime JSON. For a single eligible hero, a bounded reverse walk of static and literal dynamic imports must reach the entry through Vite resolution before encoding starts early. Other images wait for normal transforms. Repeat builds can skip this preparation for an unchanged template. The transform still verifies the image contents.
- `graph` follows module, prop and data dependencies. Links, scan limits or uncertain inputs retain the full analysis. `disabled` means optimization is inactive for this build.

For public PNGs with inferred layouts, automatic selection uses the measured first candidate and remaining budget to skip larger candidates unlikely to fit. See `skippedVariants` for the count. The first candidate and full-size fallback still undergo quality checks. Explicit `widths` and `sizes` bypass this estimate.

React and Vue builds can skip repeat analysis of components known to have no image forwarding work. Image processing can overlap unrelated module transforms. For a template-only Vue hero, AssetTally may start processing one eligible public image early. The actual transform rechecks the input, layout and policy. The detailed report counts skipped module analyses (`moduleAnalysisSkips`), scheduled cross-component plans (`concurrentPlans`) and early image jobs (`earlyImages`).

On supported macOS and Linux installations with prebuilt Sharp binaries, a full cache hit can avoid loading the native codec. `codecCacheHit` indicates reuse of version information for the same installation. `codecLoaded` indicates that the build invoked Sharp. Cached outputs are still verified individually. Missing or damaged files trigger fresh encoding. Other installations use Sharp directly.

The default cache lives in Vite's `cacheDir/assettally`. With a valid index, sources over 512 KiB are verified in blocks. Only missing metadata or encoding work requires loading the whole image. `streamedSources` counts sources verified this way. The analysis index holds up to 1,024 entries and 2 MiB. Image builds normally sweep at most once per hour, removing unused entries created over 30 days ago and abandoned temporary files. Above 256 MiB, the oldest entries go first. Current hits and writes from the last hour are protected, so disk usage can temporarily exceed the budget.

For native images in React and Vue, `moduleAnalysisSkips` includes cached checks that found no collection or object binding to inspect. The key includes source content, syntax and analysis mode. A binding with no matching images still gets checked again, since an imported list or public file may change independently.

Each build checks input content and resolves imports, layouts and rules again. `analysisCacheHits` covers image metadata, photo probes, module imports and style analysis. `vueCacheHits` counts files with reusable Vue import lists. `vueEmptyComponents` counts components that need no second image prop scan. `scssCacheHits` counts layout probes with matching compiler, options and static dependency contents. A shared Sass partial is inspected once per build. Empty or whitespace-only pseudo-element strings can reuse a layout probe. Visible `content` declarations remain excluded. Vite still compiles the page styles.

Vue style blocks can share a root-relative SCSS import. Each build checks the current compiler, theme and transitive dependencies. The import must emit only whitespace or comments. `sharedThemes` counts simple reuse and `verifiedThemes` counts early verifications.

For graphs with at least eight SCSS components, AssetTally also groups concurrent, independent rules using the same theme. Batches contain 3–64 style blocks and support a subset of variables and mixins. Compilation, splitting and validation stay within the current build. Vite still processes and scopes each component's styles. Selector extensions, global writes, custom importers, source maps or an inconclusive check keep the usual compilation path. Set `cache: false` to disable both shortcuts. The detailed report counts successful groups in `themeBatches` and reused blocks in `batchedStyles`.

AssetTally can skip further analysis when preflight rules out image forwarding and the module has no remaining image or style work. React collection tracing can overlap other module analysis. Repeated uses of a React image component can share its layout within the current build. The detailed report counts these early exits, scheduled collection modules and reused layouts in `bypassedModules`, `scheduledCollections` and `sharedLayouts`.

For routed apps, `routedSkips` counts modules that can return early after preflight. Cache checks use current contents, including changes made by earlier plugins.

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

### Build timings and incremental analysis

Set `report: 'detailed'` to inspect `.assettally/build.json`. Both features work with the existing Vite plugin. Incremental analysis runs with the default cache. Detailed timing is opt-in.

- `timings.attribution` splits each phase into disjoint wall-time buckets. Concurrent specific activities such as image requests and Sass count once under `concurrent`. Remaining measured hooks count as `otherTracked`. Gaps count as `untracked`. Measurements include waits and cannot establish CPU use or incremental plugin overhead.
- For large JSX graphs with local JSON and Sass thumbnail layouts, `runtimeSchedule` reports the analysis cache state, parallel probe admission and reused styles. Eligible repeated Sass themes can be shared within a single build after dependency and second-pass checks. Each file retains the theme output. Custom preprocessors, source maps and unverifiable dependencies fall back to normal compilation.
- `timings.phases` partitions elapsed milliseconds into setup, module building, outstanding work at build end, rendering, bundle processing, output and report analysis. Measurement runs from AssetTally's build start through its report snapshot. It excludes CLI startup, writing the report, cache cleanup and browser verification.
- `timings.stages` measures individual hooks and operations. `totalMs` sums calls, `wallMs` merges overlapping calls within that stage, and `peak` is maximum concurrency. Across stages, `trackedWallMs` counts covered time once and `overlappingMs` measures time with at least two active spans. These intervals include waits and other plugins' work. They do not measure exclusive CPU time. Compare full CLI runs with and without the plugin to estimate overhead.
- `projectCache` counts module checks, changed source digests, preflight hits, dependency graph hits and skipped native image analysis. Only unchanged modules with no actionable native sources can reuse diagnostic positions. File discovery, import resolution, mutable data sources and local assets are checked again. `cache: false` disables reuse. The index shares the existing 1,024-entry, 2 MiB limit.
- In React projects, `projectCache.parentSkips` counts skipped parent-layout scans and `projectCache.slotHits` counts reused thumbnail bindings. The cache stores static source facts. AssetTally still checks current aliases, re-exports, stylesheets and duplicate component names.

Large CSS files can reuse layout facts and background image positions. AssetTally checks current content and parser versions, reads URLs from the live CSS and reparses rules needed for responsive backgrounds. Layout caching skips Tailwind sheets with external configuration. See `layoutCacheHits` and `backgroundCacheHits` in the detailed report. Set `cache: false` to disable reuse across builds.


Compare `componentImages.traced` with `componentImages.responsive` to see how many forwarded references received candidates. See `references[].via` for component paths, `pruned` and `prunedBytes` for omitted originals and `cachedRejections` for cached size or quality rejections.

Vite still copies public files. A smaller replacement can reduce browser traffic while increasing disk usage. Both values need separate checks.

### Optional read-only browser verification

Use a trusted local site. Pass a compatible Chromium path through `verify.executablePath` or run `npx playwright-core@1.65.1 install chromium` once. A normal build never installs or launches a browser.

Open `.assettally/report.html` after verification. This offline file includes screenshots, individual runs, the largest initial requests and reasons for incomplete checks. It stays outside the site. Review screenshots and resource paths before sharing.

With a plain Vite baseline, configure the comparison once in `vite.config.ts` and run `vite build`. Omit `baseline` for a snapshot of the current build.

```ts
assetTally({
  report: 'detailed',
  verify: { runs: 3, baseline: '.assettally/before/verify.json' },
})
```

Each view shows the current median and, for comparable runs, the baseline and signed change. Lower values are better. Overlapping or noisy measurements are marked `Uncertain`. Previews use the first run and omit missing, oversized or mismatched screenshots. A screenshot change alone cannot establish a loss of quality.

```ts
assetTally({
  verify: {
    paths: ['/'],
    runs: 3,
    budgets: { bytes: 800000, lcp: 2500, cls: 0.1 },
    strict: true,
  },
})
```

Run the first command on a plain Vite build. Enable AssetTally, rebuild the same revision and run the second command with matching browser settings. You can also set `verify.baseline` to the first report path and `verify.runs` to 3 in the plugin.

```sh
npx assettally verify dist --runs 3 --report .assettally/before
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

Read the terminal comparison per page and viewport, or open `verify.json`. Under `pages[].impact`, `initial` measures all pre-scroll bytes, `images` the image subset and `afterScroll` the cumulative total. Positive `savedBytes` and `savedPercent` mean less traffic. A zero baseline gives a null percentage. `delta` uses current minus baseline, so lower FCP, LCP and CLS give negative deltas. Only matching, complete observations with a passing baseline and at least three runs on each side get a comparison. Check layout and screenshot changes separately.

In `verify.json`, `pages[].samples[].before.renderBlocking` lists same-origin resources marked as render-blocking by the browser, consecutive JSON requests and main-thread long tasks before LCP. Timing alone cannot prove a dependency. On asynchronous pages set `readySelector` to wait for the main content.

In `verify.json`, inspect `pages[].samples[].before.layoutShifts` and `after.layoutShifts`. Each lists up to eight of the largest contributions to the peak CLS window, with timestamps, scores, affected elements and rectangles before and after each shift. For a canvas, the optional `canvas` history records up to three CSS box and bitmap sizes. A `canvas-resize` hint flags a nearby size change even when the viewport clips both rectangles to the same bounds. A moving element can be a symptom of another change elsewhere on the page.

For delayed rendering, set `verify.readySelector` or pass `--ready-selector '#content img'`. The check waits for the element to be attached and marks observations incomplete after a 20-second timeout.

By default, checks wait for LCP, loading overlays to clear, and local requests and fonts to settle. They recheck activity after scrolling. Each phase waits up to about 15 seconds. A selector replaces the overlay heuristic for long delays or silent loading. Inspect `pages[].reasons` and sample fields `readiness`, `external` and `interference`. Fetch errors just after a blocked fetch and missing globals matching a blocked script name may reflect offline dependencies. These observations are inconclusive. Local HTTP failures, independent script errors and exceeded budgets still fail. Recreate older baselines with the current verifier.

The default check covers the home page on mobile and desktop. Use `--base /store/` for subpaths, repeat `--path /about` for routes or add `--spa` for navigation fallback. Results in `.assettally/verify.json` include local encoded response bytes before and after scrolling, image choices, layout, errors, FCP, LCP and CLS. Screenshots are saved beside the report. Budgets apply to pre-scroll bytes, LCP in milliseconds and CLS.

External requests are blocked. Incomplete observations are marked `inconclusive`. Comparisons require matching environments and at least three runs per report. The CLI exits with 0 for passed, 1 for failed and 2 for inconclusive or invalid checks. Only `strict: true` makes a Vite build require a passing verification.

#### Asynchronous pages and offline fixtures

In `vite.config.ts`, use `quietMs` (500–5,000 ms) to extend the quiet period for resource and layout changes. The defaults are 500 ms before scrolling and 350 ms afterwards. If the page grows after scrolling, the verifier makes one extra pass. For long silent delays, specify an element that only mounts when the content is ready.

```ts
assetTally({
  verify: {
    runs: 3,
    readySelector: 'main article',
    quietMs: 900,
    mocks: [
      { url: 'https://api.example.org/articles', type: 'json', body: '[{"title":"Hello"}]' },
      { url: 'https://api.example.org/visit', method: 'POST', type: 'json', body: '{}' },
    ],
  },
})
```

For trusted builds only, `mocks` matches the full HTTPS URL including query, HTTP method (default GET) and resource type. Supported types are `json`, `text`, `script`, `css` and `svg`. JSON and text also support POST. Set `delayMs` (0–5,000) and `status` (200 or 400–599). Use up to 32 entries and 1 MiB of bodies combined. Other external requests remain blocked. Browsers execute fixture scripts. Use sample data without secrets because screenshots can include rendered content.

Simulations show an `environment.simulation` fingerprint and per-sample `mocked` counts. Synthetic responses are excluded from same-origin transfer. Comparisons require the same rules and hit counts. Mock HTTP errors and blocked requests are inconclusive. Independent exceptions and budget violations still fail.

#### Reading the evidence

`pages[].reliability` reports ranges, medians and median absolute deviation (MAD). The levels are `limited` for fewer than three runs, `incomplete` for missing observations, `variable` for high dispersion and `repeatable` for consistent observations. These are heuristics, not statistical confidence intervals.

- If a transfer range exceeds both 4 KiB and 5% of its median, or mock usage varies, the verifier keeps readings and withholds savings.
- `comparison` evaluates each metric independently. A paint range over both 100 ms and 25% of its median, or a CLS range over 0.05, yields `uncertain`. A directional result requires disjoint ranges separated by more than 50 ms for FCP/LCP or 0.01 for CLS. See `delta` for the raw median differences.

## Development

```sh
npm ci --include=optional
npm run typecheck
npm test
npm run format:check
npm run test:package
ASSETTALLY_VITE=7 npm run test:package
npx playwright-core install chromium webkit firefox
npm run test:browser
ASSETTALLY_BROWSER=all npm run test:browser
```

The default browser test uses Chromium. Select `webkit` or `firefox` individually with `ASSETTALLY_BROWSER`. Package tests install a local tarball and build temporary apps. Image encoding requires the optional Sharp binary for your platform. Without it the plugin preserves original references and reports failures.

Set `ASSETTALLY_TEST_WOFF2` to a local Latin WOFF2 file when running `npm run test:browser` to verify font loading and preload reuse on React, Vue and HTML pages.

[MIT](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)
