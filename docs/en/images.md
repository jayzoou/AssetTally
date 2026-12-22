# Responsive images

[AssetTally](../../README.md) · [简体中文](../zh-CN/images.md)

Start with `assetTally()` and your existing `img` tags. For a layout that depends on JavaScript, [set `sizes` and `widths` in a rule](configuration.md) or opt out on a single image. Use the [browser report](verification.md) to check which file the browser downloaded.

## What gets optimized

- Native `img` tags in HTML, JSX, TSX and Vue SFC templates. Static imports, explicit public URLs and local backgrounds in CSS, static HTML styles and Vue CSS are supported.
- Static object fields, array items in React `map` and Vue `v-for`, and local JS/TS data imports. An image URL can still be used by a link or detail view.
- Static image props across up to three local React function components or Vue 3 `<script setup>` components. A chain such as `<Card image={photo} />` → `<Avatar src={image} />` → `<img src={src} />` can deliver responsive candidates to the final `img` while keeping the existing image prop a string. Rules along the chain and opt-outs on the native image apply.
- Before writing output, the plugin prunes superseded hashed originals and updates the manifest. It keeps public files, fixed filenames, responsive fallbacks and files referenced by other pages, styles or chunks.
- Local PNG and JPEG files selected by display width, source dimensions and expected savings. Candidates include recompressed PNG and WebP on modern targets. Lossy candidates pass a localized quality check. Same-width replacements must save at least 8 KiB and 10%.
- Automatic `sizes` and `srcset` for native images with a recognizable layout. Browsers choose a candidate based on the viewport and pixel density. The full-width fallback stays available.
- Existing `picture`, `srcset`, `sizes`, dimensions, events and loading hints stay intact. Dynamic bindings use a small compiled URL lookup. No extra package or global lazy loading policy is required.

Tagged 8-bit RGB PNGs normally get same-width lossless optimization. A verified square container with a square source can also get smaller candidates. The ICC bytes must match exactly. Alpha and visible colors must match a reference at the same dimensions before and after color management.

Unresolved bindings, ambiguous prop uses, unknown spreads, remote URLs, animations, unsupported color profiles, EXIF rotation and known preload conflicts are skipped. Image rewrites apply to client builds. Use `mode: 'audit'` without page markers for custom SSR. Recognized hydration and prerender integrations disable client-side rewrites. Library, server and watch builds are outside the optimization scope.

## Scripted image changes and URL selectors

A color picker may set `document.getElementById('product').src = '/blue.png'`. Width candidates from the previous image could keep the old pixels visible. AssetTally checks reachable local scripts for simple ID and selector lookups, aliases and `setAttribute('src', …)`. It also guards image refs and error handlers. Static uses of the same file remain eligible for responsive candidates.

On a single HTML page with one local JS or TS module entry, AssetTally can keep the application’s `src` and generate separate candidates for the initial and subsequent images when it can trace direct writes to that entry. A local helper switches candidates on demand. It clears generated candidates for unknown URLs, other origins, queries and fragments, and restores them on return to a known image. It yields to application changes to `srcset`. It uses no global DOM observer or prototype patch.

Subsequent images must be JPEG or PNG files copied from a local `public` directory with a root-relative `base`. Discovery covers literal paths, simple arrays, fields in object arrays, numbered templates matching numeric slide attributes and recognizable thumbnail clicks. It considers up to 16 URLs per target and probes up to 24 subsequent files per build. The additional candidates have a combined 8 MiB limit after deduplication. They can increase build time and deployment size. Rebuild when changing files at the same URL or disable subsequent candidates with `images.runtimeResponsive: false`. This also affects runtime JSON images. The initial HTML image remains eligible.

The default strategy can generate widths for 3× phones. A simple equal-column thumbnail grid in a shared, bounded container can reuse the main image’s candidate for the matching thumbnail and size the others by column width. For square sources in unambiguous galleries with `width: 100%`, `aspect-ratio: 1` and `object-fit: cover`, the viewport can bound the slot width. JPEG candidates that fail default pixel checks may be retried at higher quality. Profiled gallery photos also undergo a color-managed pixel check. Explicit quality and byte budgets still apply. Manual `sizes` can change intrinsic dimensions. Check flex layouts that rely on `max-width`.

Two shared layouts support automatic sizing. A flex column with a fixed-height crop of a square image can switch to a row on desktop and share the photo with a fixed-width lightbox. A mobile slide stack and its desktop gallery can alternate at the same breakpoint. Mobile sizing covers the crop and any shared lightbox. Desktop sizing retains the intrinsic width so the image’s contribution to flex layout stays stable. Conflicting rules or breakpoints prevent this inference. Look for `flex` or `carousel` in `references[].layout.galleryLayout`.

If the usual full-width encoding fails, the default high-DPR strategy can try same-width JPEGs for compact public gallery photos. This covers unprofiled JPEGs at least 640 px wide and 64 KiB in size, up to 2 megapixels and below 0.2 bytes per pixel. Automatic selection tries mozjpeg quality 76 and then 79. In addition to the existing local similarity checks, these lossy candidates must meet 42 dB RGB PSNR and retain the root mean square of adjacent-pixel differences within 3% of the original. Setting an explicit `quality` or disabling `compress` or `highDpr` skips this step. The reference and its subsequent sources report the selected `jpegQuality`.

Other detected writes can still use same-width optimization. If a build transform replaces the entry, AssetTally withdraws unsupported candidates. The report counts responsive targets in `changes.responsiveSwaps` and unique subsequent sources in `changes.swapSources`. Each `references[].swapSources` entry lists an asset, resized widths and candidate file bytes. An empty width list indicates a same-width replacement only.

For literal selectors such as `img[src="/hero.png"]`, the original attribute stays in place. Eligible public images can still use an optimized `srcset`. If the same image is mutable, has author-managed selection or disallows responsive changes, its original reference stays intact. The detailed report records `src-write`, `src-selector` and `src-read` under `references[].protection`.

Recognized reads of `img.src` or `getAttribute('src')` preserve the attribute for links and application keys. Read-only images can still share gallery sizing. The plugin tracks direct writes in common list loops and `forEach` callbacks. Recognized `Object.assign` literals and namespaced attribute writes prevent generated source sets on the affected images.

Computed selectors, indirect writes and third-party scripts can escape static analysis. Use `no-assettally="responsive"` to prevent generated candidates or `no-assettally` to keep the original URL. Check `currentSrc` and the rendered image after interaction.

## Scheduling hidden slides

The default policy checks single-page HTML with one local module and 4–16 local public images. It recognizes some absolutely positioned slides with class-based opacity changes and single-image wrappers whose display is controlled by a loop. Author loading hints, source sets, conflicting state reads or animation listeners can exclude the whole group. Transform tracks, dynamically created slides and single images with changing `src` keep their existing scheduling.

The first image loads normally. If the carousel has a layout box, the entry prepares the next image at low priority and the last image for circular navigation. A small third image can also be prepared if at least one other image stays cold. Navigation uses the original nodes, responsive sources and CSS timing. The last requested slide takes over once it can be displayed. Cold jumps can still take time. Controls update on the application’s schedule. A failed speculative load gets one retry on selection, using the same node and source candidates. If the first request starts with a direct jump and fails, it can retry when selected again. If it still fails, the previous frame remains until another successful selection.

Detailed reports count scheduled noninitial images in `changes.deferredSlides` and mark them with `references[].deferredSlide`. This includes neighbors that the entry may warm. To keep the original scheduling, use `no-assettally="responsive"` on one image in the group or set `images.deferSections` to false. Disabling inline CSS or setting `renderBlocking: false` preserves the original scheduling. Recognized synchronous reads of the active class or wrapper display also prevent scheduling. Indirect access can escape detection. This feature also requires `images.priority`, `images.runtimeSources` and `images.runtimeResponsive`. Check rapid taps, reversals, distant jumps and autoplay in your target browsers, especially when custom controls inspect the active class.

## How layout determines `sizes`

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

## Small image selection

`assetTally()` defaults to `images.minBytes: 'auto'`. The build works without a browser.

- Files under 8 KiB are skipped. Files of 64 KiB or larger use the standard optimization policy.
- In between, AssetTally estimates the display width from static styles and containers using a 416px reference viewport. It tries a single 2× candidate, or 3× if the original is at least five times the estimated width. A 192px source shown as a 32px avatar can get a 96px candidate.
- By default an automatic resize must save at least 8 KiB and 20%. When the layout is unclear or resizing offers little benefit, a same-width encode is considered only if the expected savings justify it. Output must pass the actual savings and quality checks.
- Set `widths` to supply your own ladder. Use `assetTally({ images: { minBytes: 65536 } })` for the previous fixed threshold or `8192` to include more low-density screens.

With `report: 'detailed'`, inspect `references[].threshold` for the decision, projected width and estimated savings. Use `status`, `replacementBytes` and `variants` to check what shipped. Optional browser verification measures actual selections and downloads.

## High-DPR screens and build budgets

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

Vite copies originals from `public` to the output. For each such image, `maxPublicBytes` limits the combined bytes of the same-width replacement and all smaller files for one layout and policy. It excludes the copied original and does not affect module imports. The default `'auto'` uses the original file size as the budget for automatic selection in `balanced` mode. Responsive high-DPR layouts with multiple slots can use an extra 10%, up to 8 KiB, to avoid falling back to a larger file at 2×. A verified same-width gallery JPEG can use an extra 50%, up to 48 KiB, to retain existing smaller sizes. Explicit numeric caps stay fixed. Explicit `widths`, `sizes` and the `lossless` strategy opt out of the automatic cap.

Set a nonnegative integer for a hard byte limit, including manual selections. Use `0` to keep only the copied original or `false` to turn off this limit. Tight limits can increase mobile downloads. The detailed report lists `references[].publicBudget`, skipped files (`publicBudgetSkips`) and width adjustments (`adjustedWidths`). `generatedImageBytes` counts each generated image path once. Compare the output with a plain Vite build to measure the net change in deployment size.

## Candidate sizes for cards and covers

The default adds up to three widths without upscaling. Each automatically chosen file must save at least 1 KiB and 10% over the fallback. Together they cannot exceed the fallback size or 1 MiB. PNG variants are checked against a resized reference for identical visible pixels and alpha. A smaller download can still increase deployment size. Set `report: 'detailed'` to inspect `layouts.inferred`, `layouts.applied` and each reference’s `layout`, `sizes` and `variants`. `layout.geometry` records the inferred layout type and phone width estimate when the container changes the result.

Lazy Tailwind images with `loading="lazy"`, `w-full object-cover` and no height or crop constraints can use `sizes="auto, 100vw"`. Supporting browsers use the rendered width. Others fall back to the viewport width. AssetTally generates up to two widths by default and reuses the original in `public` as the high-resolution fallback. Detected section reordering, implicit grid tracks and alignment conflicts disable the affected deferral or column estimate.

For non-lazy cards with a maximum height and no fixed height, such as `w-full max-h-80 object-cover`, the plugin accounts for hover zoom up to 1.1×. It recognizes simple fractional Tailwind v4 widths on a direct React mount node. For static lists it can also account for horizontal padding when both callers and nested wrappers have predictable spacing. Both card patterns can reuse copied originals in `public` and try WebP first. PNG candidates retain lossless pixel checks. For inputs of at least 512 KiB, the two primary candidates share a limit of one third of the input or 512 KiB, whichever is smaller. A tight budget may leave only the high-density candidate.

For large non-lazy covers with known horizontal spacing, AssetTally samples 360, 390, 393, 412 and 430 CSS px at 3×. A compact candidate must save at least 8 KiB on a smaller phone and recover its file size in 12 visits with equal weighting across those widths. The build checks actual bytes after encoding. This extra file is capped at 416 KiB and 10% of the source. The set including it must fit within 20% of the source and 1 MiB. `maxVariants`, `maxVariantPixels` and `maxVariantBytes` still apply. Check `compactVariants` and `compactSkips` for accepted and skipped steps. Set explicit `widths` or `sizes` to customize selection.

For JPEG covers with an ICC profile, an extra intermediate width must also save an average of at least 8 KiB across those five screens (or `minSavingsBytes` if higher). `marginalSkips` counts candidates rejected by this estimate before encoding. The low and wide candidates keep their original budgets and quality checks. A smaller phone can download the next larger width in exchange for fewer generated files.

## Preserve public image URLs

`images.recompressPublic` is on by default. For eligible optimized static images copied by Vite, AssetTally can recompress the output PNG while retaining its URL, format, dimensions, pixels and metadata. Source files stay unchanged. Each build considers up to 32 non-interlaced 8-bit RGB or RGBA images between 16 and 512 KiB with at most 262,144 pixels. The copy must save at least 1 KiB and 3%.

Animations, embedded content credentials, unknown chunks, runtime JSON references and explicit opt-outs keep the original file. For byte-level checks, file hashes or external signatures, set `assetTally({ images: { recompressPublic: false } })` in `vite.config.ts`. Turning off `prune` or `compress`, or setting `maxPublicBytes` to zero, also disables this step. Reports list the original paths and sizes before and after compression (`publicCopies`), total savings (`publicBytesSaved`) and cache hits (`publicCacheHits`).

## CSS backgrounds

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

## Images passed through components

Keep your component API. At build time the plugin follows local static imports and literal dynamic imports from the entry. It reads the final image styles and identifiable container widths. Square Vue avatars can also use basic `aspect-ratio` rules, media queries and CSS variables declared in a surrounding slot component. Projects with Sass can reuse their Vite SCSS configuration.

Only calls with valid, smaller candidates receive extra selection props. The browser picks the image. Framework bundles gain a small amount of prop code and asset URLs. Plain HTML gains no scripts.

Dynamic data, complex selectors and ambiguous prop usage may prevent inference. Set `images: { componentResponsive: false }` to keep same-width replacements for forwarded images. Place AssetTally before other pre-transform plugins that rewrite the same component.

## Images in lists and cards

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

## Local JSON loaded at runtime

When an app loads a fixed path such as `fetch(import.meta.env.BASE_URL + 'data/cards.json')`, AssetTally follows local links such as `jsonPath` and finds PNG and JPEG paths in fields such as `image`, `src` and `avatar`. It supports React `<img src={row.image} />`, Vue `:src` with `<script setup>` and `img.src` on newly created images in native ES modules.

The compiled code matches the final URL exactly. When a width can be inferred from CSS, static inline styles or a fixed `img.width` assigned before `src` in native JavaScript, the browser selects a candidate using `srcset` and `sizes`. Set `images.sizes` and `images.widths` to specify a ladder. Without a reliable width, only same-size alternatives are considered.

If JSON selects a React view by `component` and it renders `items` through a clearly sized square avatar, the hidden preloader and display component can share candidates. When one selector reduces a pixel-valued CSS variable across ordered `max-width` queries, the generated `sizes` follows those breakpoints. Ambiguous conditions use the largest known edge.

Originals and JSON stay in `public` and in the output, so deployments can grow. If images change at the same URL after deployment, rebuild or disable `images.runtimeSources`. Remote URLs, query strings, unknown values and author-managed `srcset` pass through. Use `no-assettally` to skip a tag. This requires a single HTML entry, a root-relative `base` and public file copying. Each build reads up to 32 JSON files and considers up to 64 images.

In detailed reports, `runtimeImages` counts files, bindings, candidates and optimized sources. When responsive candidates exist, `runtimeImages.responsive` counts the corresponding source images. Candidates may include content the page never displays. Check the browser network log to confirm transfers.

For encoding concurrency, memory limits and cache statistics, see [Build internals](build-internals.md).
