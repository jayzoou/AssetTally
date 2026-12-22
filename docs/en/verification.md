# Measure and compare builds

[AssetTally](../../README.md) · [简体中文](../zh-CN/verification.md)

The build summary measures files on disk. Use Chromium to see what visitors download, how soon content appears and whether the layout shifts. The standalone verifier works without Vite or Sharp.

## Check one build

Only verify trusted local sites. Install Chromium once with `npx playwright-core@1.65.1 install chromium` or point to a compatible executable with `--browser /path/to/chromium` in the CLI or `verify.executablePath` in Vite. The default build never installs or launches a browser.

```sh
npx assettally verify dist --runs 3
```

Open `.assettally/report.html` after verification. This offline file includes screenshots, individual runs, the largest initial requests and reasons for incomplete checks. It stays outside the site. Review screenshots and resource paths before sharing.

The default check covers the home page on mobile and desktop. Use `--base /store/` for subpaths, repeat `--path /about` for routes or add `--spa` for navigation fallback. Results in `.assettally/verify.json` include local encoded response bytes before and after scrolling, image choices, layout, errors, FCP, LCP and CLS. Screenshots are saved beside the report. Budgets apply to pre-scroll bytes, LCP in milliseconds and CLS.

External requests are blocked. Incomplete observations are marked `inconclusive`. Comparisons require matching environments and at least three runs per report. The CLI exits with 0 for passed, 1 for failed and 2 for inconclusive or invalid checks. Only `strict: true` makes a Vite build require a passing verification.

**Upgrading from 0.2.1.** The final CLI message has changed. For automation, use the exit code or the `status` field in `verify.json`. Existing 0.2.1 baselines work under the same comparison requirements. They lack the new `scope` field.

**A passing check covers loading and configured budgets.** The verifier scrolls but does not exercise application interactions. Run your critical flows against both builds. The JSON field `scope.interactions` is `untested`, and `scope.budgets` lists configured metric names. A visual difference or relative performance regression alone does not fail a run.

The build summary includes URL replacements, generated source sets, CSS inlining, overlay transitions, parallel JSON groups and originals kept by `prune: false`. See `changes` in the detailed build report. An empty `pruned` array only describes final bundle cleanup. A replacement may already have removed the last import.

## Compare against a baseline

Install AssetTally first. Build **without the plugin** and save the baseline outside `dist`. For a deployment under `/store/`, add `--base /store/` to both `verify` commands.

```sh
npx vite build
npx assettally verify dist --runs 3 --report .assettally/before
```

Add `assetTally()` to your Vite plugins, rebuild the same source and repeat with matching browser settings.

```sh
npx vite build
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

Each view shows the current median and, for comparable runs, the baseline and signed change. Lower values are better. Overlapping or noisy measurements are marked `Uncertain`. Previews use the first run and omit missing, oversized or mismatched screenshots. A screenshot change alone cannot establish a loss of quality.

Read the terminal comparison per page and viewport, or open `verify.json`. Under `pages[].impact`, `initial` measures all pre-scroll bytes, `images` the image subset and `afterScroll` the cumulative total. Positive `savedBytes` and `savedPercent` mean less traffic. A zero baseline gives a null percentage. `delta` uses current minus baseline, so lower FCP, LCP and CLS give negative deltas. Only matching, complete observations with a passing baseline and at least three runs on each side get a comparison. Check layout and screenshot changes separately.

## Verify during a build

With a plain Vite baseline, configure the comparison once in `vite.config.ts` and run `vite build`. Omit `baseline` for a snapshot of the current build.

```ts
assetTally({
  report: 'detailed',
  verify: { runs: 3, baseline: '.assettally/before/verify.json' },
})
```

To enforce performance budgets in CI, require a passing check with `strict: true`.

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

## Diagnose slow loads and layout shifts

In `verify.json`, `pages[].samples[].before.renderBlocking` lists same-origin resources marked as render-blocking by the browser, consecutive JSON requests and main-thread long tasks before LCP. Timing alone cannot prove a dependency. On asynchronous pages set `readySelector` to wait for the main content.

In `verify.json`, inspect `pages[].samples[].before.layoutShifts` and `after.layoutShifts`. Each lists up to eight of the largest contributions to the peak CLS window, with timestamps, scores, affected elements and rectangles before and after each shift. For a canvas, the optional `canvas` history records up to three CSS box and bitmap sizes. A `canvas-resize` hint flags a nearby size change even when the viewport clips both rectangles to the same bounds. A moving element can be a symptom of another change elsewhere on the page.

For delayed rendering, set `verify.readySelector` or pass `--ready-selector '#content img'`. The check waits for the element to be attached and marks observations incomplete after a 20-second timeout.

By default, checks wait for LCP, loading overlays to clear, and local requests and fonts to settle. They recheck activity after scrolling. Each phase waits up to about 15 seconds. A selector replaces the overlay heuristic for long delays or silent loading. Inspect `pages[].reasons` and sample fields `readiness`, `external` and `interference`. Fetch errors just after a blocked fetch and missing globals matching a blocked script name may reflect offline dependencies. These observations are inconclusive. Local HTTP failures, independent script errors and exceeded budgets still fail. Recreate older baselines with the current verifier.

## Asynchronous pages and offline fixtures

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

## Reading the evidence

`pages[].reliability` reports ranges, medians and median absolute deviation (MAD). The levels are `limited` for fewer than three runs, `incomplete` for missing observations, `variable` for high dispersion and `repeatable` for consistent observations. These are heuristics, not statistical confidence intervals.

- If a transfer range exceeds both 4 KiB and 5% of its median, or mock usage varies, the verifier keeps readings and withholds savings.
- `comparison` evaluates each metric independently. A paint range over both 100 ms and 25% of its median, or a CLS range over 0.05, yields `uncertain`. A directional result requires disjoint ranges separated by more than 50 ms for FCP/LCP or 0.01 for CLS. See `delta` for the raw median differences.

## Read the build summary

`Image files` shows generated bytes minus pruned originals and savings on public copies. A positive value means more disk space used by image files. Responsive variants can increase that total while shrinking downloads on phones. `build window` includes Vite work. Use `report: 'detailed'` for the breakdown and optional browser verification to measure transfers.

`report: 'detailed'` writes `.assettally/build.json` outside the site. It includes reference locations, matched rules, skip reasons, variant sizes, retained public originals, duplicate fonts, entry dependencies and cache hits. Consider ignoring `.assettally/` in your app.

The `impact` section separates file changes and build cost.

- `netImageBytes` counts each generated path once and subtracts `prunedBytes` and `publicBytesSaved`. Inline images and changes in HTML, JS and CSS are outside this calculation. Compare both output directories for the total deployment difference. Disk totals reflect the Vite writeBundle snapshot. Plugins that write later can change the final directory.
- `cost` includes the build window, time with at least one measured task active, longest tracked stage, encodes and cache hits. Stages include waits and may overlap. To measure added cost, alternate builds with and without the plugin, comparing cold and warm medians separately.
- `runtime.sassHits` and `runtime.sassProbes` count reuse and compilation for private thumbnail measurements. Check `timings.stages.runtimeCatalog`, `runtimeLayouts` and `runtimeSass` for JSON discovery, layout measurement and Sass compilation. Unused stages are absent. Vite still builds application styles. AssetTally checks live JSON, Sass dependencies and compiler options before reuse.

Compare `componentImages.traced` with `componentImages.responsive` to see how many forwarded references received candidates. See `references[].via` for component paths, `pruned` and `prunedBytes` for omitted originals and `cachedRejections` for cached size or quality rejections.

Vite still copies public files. A smaller replacement can reduce browser traffic while increasing disk usage. Both values need separate checks.

See [Build internals](build-internals.md) for timings, analysis and memory metrics.
