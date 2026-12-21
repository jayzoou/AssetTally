# 参与 AssetTally 开发

[AssetTally](README.md) · [English](../../CONTRIBUTING.md)

使用 Node.js 22.12 或更高版本，在仓库根目录执行以下命令。[官网](../../website/README.md)单独安装依赖并运行测试。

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

浏览器测试默认使用 Chromium，可单独指定 `webkit` 或 `firefox`。本地打包测试在临时应用中安装 tarball，运行类型检查及真实 Vite 构建。图片编码依赖可选包 Sharp。缺少平台二进制时保留原引用并报告错误，请安装当前平台的可选依赖。

可为 `npm run test:browser` 设置 `ASSETTALLY_TEST_WOFF2`，指向本地拉丁 WOFF2 文件，额外验证三种页面的字体加载和预加载复用。

## 文档维护

仓库根目录只保留英文 `README.md`，确保 npm 选用英文介绍。同步维护[中文介绍](README.md)和 `docs/en/`、`docs/zh-CN/` 中的对应指南。调整文档路径后，运行 `npm run test:package` 和 `npm test --prefix website`。
