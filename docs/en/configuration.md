# Configuration reference

[AssetTally](../../README.md) · [简体中文](../zh-CN/configuration.md)

Import `assetTally` from `assettally/vite` and add `assetTally()` to your Vite `plugins` array. Pass only the options you want to change.

## Project and asset rules

This example excludes brand images, sets a layout for cards and keeps the original file format for article images.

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

All fields in a match must agree. Any glob in a field can match. Disabled methods accumulate across rules. Later rules can override quality, widths and sizes individually. Rules cannot undo exclusions or a lossless constraint.

Give every rule a unique `name`, at least one `match` field and at least one action. A rule can require `strategy: 'lossless'`. Explicit `include` or `exclude` filters also disable automatic entry CSS inlining.

| Option | Behavior |
| --- | --- |
| `mode` | `'optimize'` by default. Use `'audit'` to count recognized references with optimizations disabled. Client ignore markers are consumed. Savings are unmeasured |
| `ssg` | Default `'auto'`. Use `'external'` to protect the client before an external render |
| `include / exclude` | Root-relative source globs, including `public/`. Exclusions win |
| `rules` | Match by `asset`, `importer` and `kind` (`img` or `background`). Use `ignore: true` or a list of methods |

## Image sources and formats

| Option | Behavior |
| --- | --- |
| `images` | Set to `false` to disable all image work. Toggle `elements`, `backgrounds` and `public` independently |
| `images.dataSources` | Enabled by default. Disable list and object analysis and metadata for shared record fields |
| `images.components` | Follow unambiguous image props across local components. Enabled by default |
| `images.runtimeSources` | Enabled by default. Set to `false` to disable local JSON image matching and discovery of subsequent gallery images. Requires `dataSources`, `elements` and `public` |
| `images.prune` | Enabled by default. Original keys may disappear after replacement. Set to `false` to emit original non-public files even after replacing their only use. This preserves original keys with `build.manifest` and costs disk space. Pages can still use optimized images |
| `images.recompressPublic` | Losslessly recompress eligible public PNG copies at the original URLs. On by default |
| `images.compress / webp / responsive` | Same-format recompression, WebP candidates and smaller variants. All enabled by default |
| `images.strategy` | `'balanced'` by default. `'lossless'` requires identical decoded RGBA and disables resizing |

## Responsive images and budgets

| Option | Behavior |
| --- | --- |
| `images.autoSizes` | Defaults to `true`. Set to `false` to require explicit `sizes`. `widths` alone changes candidate widths only |
| `images.containerSizes` | Defaults to `true`. Set to `false` to skip parent spacing and column analysis while retaining basic `autoSizes` |
| `images.componentResponsive` | Enabled by default. Disable for same-width forwarding while retaining responsive variants on direct references |
| `images.runtimeResponsive` | Enabled by default. Set to `false` to disable responsive runtime images and candidates for subsequent gallery images. The initial HTML image remains eligible. Requires `runtimeSources`, `responsive` and a strategy that permits resizing |
| `images.backgroundResponsive` | Enabled by default. Disable for same-width backgrounds only. Turning off `responsive` also disables mobile backgrounds |
| `images.highDpr` | Enabled by default. Set to `false` for the previous automatic width selection. Explicit `widths` or `sizes` take precedence |
| `images.quality / widths / sizes / maxVariants` | Lossy quality 1–100, candidate pixel widths, layout hint and variant limit 1–6 |
| `images.minBytes / minSavingsBytes / minSavingsPercent` | Defaults of `'auto'`, 8192 and 10. The savings limits apply to same-width replacements and small candidates in auto mode |
| `images.maxVariantPixels` | Combined output pixel count per resize plan, with no extra limit by default. Zero disables smaller variants |
| `images.maxVariantBytes` | Combined bytes of smaller candidates for each selection, default 1 MiB. Zero disables smaller variants. Originals and same-width replacements are outside this budget |
| `images.maxPublicBytes` | Combined bytes of new same-width and smaller files per copied public image plan. Defaults to `'auto'`. Accepts nonnegative integers or `false` |

See [Responsive images](images.md) for supported layouts, quality checks and public file budgets.

## First paint

| Option | Behavior |
| --- | --- |
| `images.priority` | Enabled by default. Set to `false` to disable image hints, automatic image preloads and associated lazy loading |
| `images.coordinateEntry` | Enabled by default. Set to `false` to disable entry coordination and associated lazy loading. Requires `images.priority` |
| `images.deferSections` | Enabled by default. Requires `images.priority`. Controls image scheduling for later sections, dialogs and supported carousels |
| `inlineCss` | Defaults to `'auto'`. Also accepts `true` or `false` for entry and static page CSS inlining |
| `renderBlocking` | Enabled by default. Controls entry CSS inlining, static page hints, parallel startup JSON reads and loading-screen logo preloads |
| `manifestConcurrency` | Defaults to `4`. Values `1`–`4` control section reads after a manifest loads. Requires `renderBlocking` |
| `layoutStability` | Enabled by default. Set to `false` to disable loader and canvas fixes. Audit mode leaves CSS untouched |
| `fonts` | Defaults to `{ preload: true, maxBytes: 32768 }`. Set `fonts: false` to disable preloading. Independent of `images` and `analyze.fonts` |

Set `fonts: { varyOrigin: true }` if a CDN adds `Vary: Origin` to font responses. For CSP and preload conditions, see [First paint](first-paint.md) and [Static sites](static-sites.md).

## Reports, cache and verification

| Option | Behavior |
| --- | --- |
| `report / cache` | `'summary'` by default, `'detailed'` for JSON, `false` for quiet builds. `cache: false` uses temporary files |
| `analyze` | Toggle `fonts`, `css` and `js` reports independently. These analyses do not rewrite code or fonts |
| `verify` | Off by default. Accepts `true` or browser options |

See [Browser verification](verification.md) for `verify` settings and [Build internals](build-internals.md) for cache and timing fields.

## Optional per-image exceptions

```html
<img src="/hero.png" alt="Cover" />
<img src="/hero.png" alt="Original" no-assettally />
<img src="/gallery.png" alt="Gallery" no-assettally="webp responsive" />
```

An empty marker or `all` protects this reference only. A space-separated list disables selected methods. `no-assettaiiy` is accepted as an alias. Unknown values trigger a warning and protect the image. Dynamic markers fail compilation. Only native `img` tags consume markers in development, audit and production. Remove optional markers if you remove the plugin.
