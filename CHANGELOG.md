# Changelog

## 0.1.0 (unreleased)

- Optimize local PNG and JPEG images in React, Vue 3 and HTML client builds with Vite 7 or 8. Preserve explicit loading hints, source sets and per-image opt-outs.
- Coordinate responsive image candidates, critical styles and font preloads. Inspect build timings, cache activity and output sizes.
- Compare local pages in Chromium with optional baselines, offline HTML reports and JSON measurements. The standalone verifier works without Vite.
- Keep SidePages builds read-only to preserve hydration. Report generated images consistently when the Vite cache is linked.
- Match Vite module paths on Windows, reuse verified Windows Sharp binaries and isolate Sass theme checks between projects.
- Guard against stale files when packing and reject report paths that would create directories inside a verified site.
- Support Node.js 22.12 or newer. Image processing requires the optional Sharp dependency. Browser verification requires a compatible Chromium executable.
