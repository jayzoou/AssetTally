# Static generation and hydration

[AssetTally](../../README.md) · [简体中文](../zh-CN/static-sites.md)

Choose the integration by when your generator writes HTML. For custom SSR, use `mode: 'audit'` and avoid client-only opt-out attributes in server markup.

Automatic detection follows calls through local re-exports, aliases and `export *`. Calling `boot(...)` through `export { hydrateRoot as boot } from 'react-dom/client'` protects the client markup. An unused re-export alone leaves optimizations available. Configure external renderers explicitly. Compare image URLs in the server HTML, the hydrated DOM and the first remount.

## SidePages with Vite 8

With SidePages 1.1.0 on Vite 8, keep the site's build command and register `assetTally()` in the Vite plugins. No browser or route list is required. The plugin protects the client module graph and checks each document **after** SidePages assembles the HTML. This works with a Vite manifest, multiple hydration entries, a subpath base and hybrid routing.

- A private blocking stylesheet can become a `<style>` at the original link position. The page budget is 4 KiB of estimated gzip CSS. The estimated combined transfer must not increase. Shared, runtime-referenced, managed or non-portable styles stay linked. Original assets stay available for navigation. Script-free pages stay script-free.
- For a verified `#sidepages-root` and a late hydration module (at least 14 KiB of gzip HTML ahead of it), the head can preload that module and up to two small modules with deeper static imports. No dynamic routes are prefetched. This adds HTML bytes and can reduce the time until interaction. Measure on your own network. Use `build.modulePreload: false` in Vite or `images.coordinateEntry: false` in AssetTally to opt out.
- The SPA fallback, unknown or partial hydration boundaries, app markup, images and font hints stay unchanged. Avoid client-only opt-out attributes on server markup. Use `inlineCss: false` when CSP is set by your server or CDN. Use `renderBlocking: false` to disable both head optimizations, or `mode: 'audit'` for read-only SSG analysis.

## Inspect page decisions

- With `report: 'detailed'`, inspect `.assettally/build.json` → `staticPages.pages[].decisions`. The legacy `buildTier: 'disabled'` describes the client transform only. Check `finalHtml`, `applied`, `htmlDelta` and `estimatedRequestDelta` separately. Subsequent site hooks can change the result.
- Detailed SidePages reports include `staticPages.cssMapping`. Before any edits, `composites` matches static stylesheets against ordered client CSS fragments. `adjacent` shows where stylesheet pairs also occur separately across pages or dynamic imports. Graph counts do not measure actual downloads. This diagnostic leaves links and loaders unchanged. Disable it with `analyze: { css: false }`. See the [shared CSS experiments (Chinese)](../css-mapping.zh-CN.md).

## HTML generated after Vite

For **HTML generated after Vite**, configure `assetTally({ ssg: 'external' })` before building. This protects the client even when the renderer is invisible to Vite. In the build script, after rendering and before hashing, compressing or indexing HTML, call the same page optimizer on the generated directory.

```js
import { optimizeStaticPages } from 'assettally'

const report = await optimizeStaticPages('dist', { base: '/' })
console.log(report.applied, report.failed)
```

The helper accepts `mode`, `inlineCss`, `renderBlocking` and `base`. Pass the same policies to both calls. It only inlines eligible styles on script-free pages with absolute local URLs and rejects symlinks. Use a dedicated generated directory. Run `npx assettally verify dist --runs 3` after all site hooks. See the [architecture, compatibility and benchmark (Chinese)](../ssg.zh-CN.md).

Follow the [verification guide](verification.md) to compare the final output with a baseline.
