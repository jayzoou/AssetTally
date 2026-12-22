# AssetTally

[![npm version](https://img.shields.io/npm/v/assettally.svg)](https://www.npmjs.com/package/assettally)
[![CI](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml/badge.svg?branch=main&event=push)](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml?query=branch%3Amain)
[![Node.js 22.12+](https://img.shields.io/badge/Node.js-22.12%2B-43853d)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![Vite 7 / 8](https://img.shields.io/badge/Vite-7%20%7C%208-646CFF)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)

English · [简体中文](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/README.md) · [Website](https://jayzoou.github.io/AssetTally/) · [Docs](https://jayzoou.github.io/AssetTally/docs/) · [Benchmarks](https://jayzoou.github.io/AssetTally/benchmarks/)

**Optimize images and first paint with one Vite plugin.**

Add `assetTally()` to `vite.config.ts` in a React, Vue 3 or plain HTML project. Keep your existing `<img>` tags, components and build command.

- **Serve images that fit.** AssetTally infers image widths from your CSS, generates `srcset` and `sizes` for eligible local PNGs and JPEGs, and checks WebP alternatives for quality and size.
- **Prioritize the first screen.** It coordinates hero images and entry scripts, inlines eligible CSS and preloads critical local fonts.
- **Measure the difference.** Compare downloads, screenshots, FCP, LCP and CLS in a local Chromium report.

## HooBank on mobile

| Before scrolling | Vite | Vite + AssetTally |
| --- | ---: | ---: |
| Total download | 2.44 MB | **916 kB** |
| Images | 2.33 MB | **808 kB** |

**62.5% fewer bytes** on this React page. Median of five runs per build with AssetTally 0.1.0 at 390 px and 3× DPR. Results vary by project.

[View the report](https://jayzoou.github.io/AssetTally/reports/hoobank/) · [Explore all 21 projects](https://jayzoou.github.io/AssetTally/benchmarks/)

## Quick start

Use **Node.js 22.12+** and **Vite 7 or 8**. Keep optional dependencies enabled for Sharp. Without Sharp, AssetTally keeps the original images and reports the failure.

```sh
npm install -D assettally
```

For a before-and-after comparison, [save a baseline](https://jayzoou.github.io/AssetTally/docs/#verify) before enabling the plugin.

In a React project, add `assetTally()` after `react()` in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import assetTally from 'assettally/vite'

export default defineConfig({
  plugins: [react(), assetTally()],
})
```

For Vue 3 use `[vue(), assetTally()]`. For plain HTML use `[assetTally()]`. Then run your usual production build.

```sh
npx vite build
```

Development keeps the originals. The production build prints a summary. Responsive variants can increase disk usage even when phones download less.

## Upgrading from 0.2.1

Run `npm install -D assettally@0.2.2` and rebuild with your existing configuration. The Node.js and Vite requirements are unchanged. If your app uses a gallery or a loading overlay, test rapid image changes, the exit animation and the first click after loading in the production build. The verifier does not perform these actions.

## Check the result (optional)

Run on trusted local output only. Install Chromium once, then verify your build directory (default `dist`).

```sh
npx playwright-core@1.65.1 install chromium
npx assettally verify dist --runs 3
```

Open `.assettally/report.html` to inspect mobile and desktop results. External requests are blocked. If you saved a baseline, use this command for the comparison.

```sh
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

## Common options

Enable a detailed report to see why an image was skipped in `.assettally/build.json`. Set `maxVariants` to limit how many extra sizes AssetTally generates.

```ts
assetTally({
  report: 'detailed',
  images: { maxVariants: 2 },
})
```

Use `assetTally({ mode: 'audit' })` to analyze without optimizing. To skip one image in a client build, mark its `img` tag.

```html
<img src="/cover.jpg" alt="Book cover" no-assettally />
```

## Compatibility

- Existing `picture`, `srcset`, `sizes` and loading hints stay in place. Remote images and ambiguous bindings are skipped.
- Test gallery swaps and other interactions against the production build. AssetTally guards recognizable `src` writes and URL selectors. Use `no-assettally` for behavior hidden in external scripts. A passing verification covers loading and configured budgets. It does not exercise buttons.
- Set `images.prune: false` if a backend needs original image keys in the Vite manifest. This costs deployment space.
- If your server or CDN blocks inline styles, set `inlineCss: false`.
- With SidePages 1.1 and Vite 8, AssetTally can inline page-specific styles and preload late hydration modules. It preserves server-rendered image markup.
- For custom SSR, use `mode: 'audit'`. If another tool generates HTML after Vite, see the [static site guide](https://github.com/jayzoou/AssetTally/blob/main/docs/en/static-sites.md).

## Documentation

[Configuration](https://github.com/jayzoou/AssetTally/blob/main/docs/en/configuration.md) · [Responsive images](https://github.com/jayzoou/AssetTally/blob/main/docs/en/images.md) · [First paint](https://github.com/jayzoou/AssetTally/blob/main/docs/en/first-paint.md) · [Static sites](https://github.com/jayzoou/AssetTally/blob/main/docs/en/static-sites.md) · [Verification](https://github.com/jayzoou/AssetTally/blob/main/docs/en/verification.md) · [Build internals](https://github.com/jayzoou/AssetTally/blob/main/docs/en/build-internals.md)

[Changelog](https://github.com/jayzoou/AssetTally/blob/main/CHANGELOG.md) · [Contributing](https://github.com/jayzoou/AssetTally/blob/main/CONTRIBUTING.md) · [Issues](https://github.com/jayzoou/AssetTally/issues) · [MIT](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)
