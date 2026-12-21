# Changelog

## 0.2.1

- Show the English README by default on npm. The Chinese edition now lives at [docs/zh-CN/README.md](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/README.md).
- Shorten both quick starts and link to dedicated guides for configuration, responsive images, first paint, static sites, verification and build diagnostics.
- Keep the optimization behavior of 0.2.0 unchanged.

## 0.2.0

- Optimize eligible SidePages output on Vite 8. Inline small page-specific styles at their original position and preload late hydration entries without changing the app markup. Shared CSS and dynamic loaders stay intact.
- Report decisions per document. Compare static stylesheets with dynamic imports in detailed reports to identify potential duplicate downloads.
- To keep the previous read-only behavior, use `mode: 'audit'`. Set `inlineCss: false` when the server or CDN disallows inline styles.
- Detect hydration in local dependencies and inline scripts. Add `ssg: 'external'` and `optimizeStaticPages()` for generators that write HTML after Vite.

## 0.1.0

- Optimize local PNG and JPEG images in React, Vue 3 and HTML client builds with Vite 7 or 8. Preserve explicit loading hints, source sets and per-image opt-outs.
- Coordinate responsive image candidates, critical styles and font preloads. Inspect build timings, cache activity and output sizes.
- Compare local pages in Chromium with optional baselines, offline HTML reports and JSON measurements. The standalone verifier works without Vite.
- Keep SidePages builds read-only to preserve hydration. Report generated images consistently when the Vite cache is linked.
- Match Vite module paths on Windows, reuse verified Windows Sharp binaries and isolate Sass theme checks between projects.
- Guard against stale files when packing and reject report paths that would create directories inside a verified site.
- Support Node.js 22.12 or newer. Image processing requires the optional Sharp dependency. Browser verification requires a compatible Chromium executable.
