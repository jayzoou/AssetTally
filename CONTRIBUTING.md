# Contributing to AssetTally

[AssetTally](README.md) · [简体中文](docs/zh-CN/CONTRIBUTING.md)

Run these commands from the repository root with Node.js 22.12 or newer. The [website](website/README.md) has its own dependencies and tests.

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

## Documentation

Keep the English `README.md` as the only README at the repository root so npm consistently picks it for the package page. Update the [Chinese overview](docs/zh-CN/README.md) and the matching guides in `docs/en/` and `docs/zh-CN/` together. Run `npm run test:package` and `npm test --prefix website` after moving documentation.
