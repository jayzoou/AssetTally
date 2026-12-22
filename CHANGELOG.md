# Changelog

## 0.2.2

Upgrade from 0.2.1 with your existing Vite configuration. Rebuild and test image changes, loading overlays and application controls in production output.

### Compatibility fixes

- Prevent stale images after recognized `src` changes, including writes in collection handlers. Preserve URLs used by selectors and application code, and respect author-managed image selection.
- Preserve loader transitions when changing `top` to a transform could break a transition listener, a position check or a fixed descendant.
- Keep independent JSON requests parallel while making results and errors available in declaration order. A slow later request no longer blocks access to an earlier result.
- Keep original non-public image files and their Vite manifest keys with `images.prune: false` for HTML, CSS, React and Vue.
- Detect hydration APIs re-exported through local modules.

### Images and verification

- Generate responsive candidates for supported HTML gallery swaps. Clear generated candidates for unknown URLs and restore them on return. Reuse files across thumbnails, mobile carousels and lightboxes.
- Improve sizing for high-density screens and try same-width JPEG compression for eligible gallery photos with additional quality checks. Encode independent sources concurrently within existing limits.
- Defer hidden slides in supported HTML carousels, prefetch nearby photos and keep the previous frame visible until the latest selection decodes. Retry a failed prefetch once on selection. Use `images.deferSections: false` to retain original scheduling for carousels and later sections.
- Report protected references, swap sources and scheduled slides. CLI, JSON and HTML verification reports distinguish load checks and configured budgets from untested interactions.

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
