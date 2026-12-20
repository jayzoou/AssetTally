# AssetTally website

中英文官网，使用 React、Vite 和 SidePages 静态生成。所有页面使用原生链接、单选控件和 details，生产产物没有应用 JavaScript。[English](https://jayzoou.github.io/AssetTally/) · [简体中文](https://jayzoou.github.io/AssetTally/zh/)

## 本地运行

在本目录使用 Node 22.22 或更高版本。依赖、锁文件和测试与 npm 包独立。

```sh
npm ci
npm run dev
npm test
npm run preview -- --host 127.0.0.1
```

预览路径为 `/AssetTally/` 和 `/AssetTally/zh/`。`scripts/finalize.mjs` 在构建后添加文档语言、canonical、hreflang、字体预加载和站点地图。默认按 GitHub Pages 项目路径生成链接，可用 `SITE_ORIGIN` 指定域名。改路径时同步修改 Vite 的 base 和 `test:verify`。

## GitHub Pages

推送到 main 的官网改动会触发 [Website](../.github/workflows/pages.yml) 工作流。构建和静态检查通过后，仅上传 website/dist，部署后比对提交号并通过 Chromium、WebKit 和 Firefox 验证线上页面。也可在 main 手动触发。线上复测使用以下命令，设置 GITHUB_SHA 可同时核对版本。

```sh
npm run test:live
BROWSER=webkit npm run test:live
BROWSER=firefox npm run test:live
npm run test:lighthouse -- --live
```

## 回归测试

```sh
npx playwright-core install chromium webkit firefox
npm test
npm run test:browser
BROWSER=webkit npm run test:browser
BROWSER=firefox npm run test:browser
npm run test:verify
npm run test:lighthouse
```

- `npm test` 做类型检查和静态构建，检查 48 个页面、404、站内链接、语言配对、报告状态、逐次观测和中位数。每页初始压缩资源预算为 48 KiB。HooBank 的独立 HTML 报告按需打开，含内嵌截图，不在初始加载路径上。
- 每个浏览器测试 320、390、768、1024 和 1440 px 下的 10 个页面，包括导航、跨语言对应页、框架与设备切换、受控实验和原始报告。Chromium、WebKit 关闭页面脚本，Firefox 保持默认设置。可用 `CAPTURES` 指定截图保存目录。
- 首页版本和 npm 链接读取根目录 package.json。0.2.0 支持 SidePages 的逐页样式与水合入口优化。为复现既有 21 项基准，官网子项目的验证器及报告仍锁定原始测试版本 0.1.0。官网使用本地字体、按页面拆分的 CSS 和内联 SVG，直接对最终产物运行正式版验证器。`.assettally/report.html` 只在本地生成。
- Lighthouse 对 6 个页面执行本地移动端模拟，性能、无障碍、SEO 均要求至少 95，LCP 不超过 2.5 秒，CLS 不超过 0.1。

## 更新实测数据

`data/bench.json` 是脱敏后的逐项目数据。`public/hoobank.html` 是正式版验证器生成的离线对比报告。网站构建只读取快照。21 个案例的上游仓库、提交、框架版本、路径、浏览器版本和请求条件见数据文件。P43 样本背景见[原始基准说明](../docs/p43-benchmark.zh-CN.md)。

复测需要原有的可信 P43 适配目录。它包含 `sites.json`、各项目源码、已安装的项目依赖、`run-vite.ts` 和 `run-p8.ts` 两个配置模板。第三方源码和依赖未收录进官网。下方示例中的 `$FIXTURES` 指向该目录，`$RUN` 是全新的独立临时目录路径。构建会执行第三方配置与插件。

```sh
node scripts/bench.mjs "$FIXTURES" "$RUN"
node scripts/controls.mjs "$RUN"
node scripts/snapshot.mjs "$RUN"
npm test
```

- 构建使用官网锁定的 npm 正式版 `assettally@0.1.0` 及 Vite 8.4.4。每个样本按交替顺序测一次冷构建和一次缓存构建，启用插件时采用 `assetTally()`。这是一次性计时，不能用于推断稳定的构建耗时差值。CLI 与插件应共用一个 Vite 实例。首轮隔离环境中 React Portfolio 在两份 Vite 并存时输出文件后未退出，统一依赖后可正常退出。
- 本次计时单独复跑，84 组输出与浏览器使用的产物字节数一致。逐文件核对仅 Portfolio V2 的 sitemap.xml 中 lastmod 时间戳不同。需要单独计时时先用 `BUILD_ONLY=1` 运行构建脚本，补测对照组，再将该目录作为 snapshot 的第二个目录参数。
- 7 个 React、6 个 Vue 和 8 个原生 HTML 样本。每组用缓存构建产物验证，移动端 390 × 823 @3×、桌面端 1440 × 900 @1×，HooBank 各 5 次，其他各 3 次。共 260 次。浏览器并发上限为 3 个项目，移动端限速 500 kB/s、80 ms、CPU 4 倍降速。桌面端不限速。
- 严格离线结果中 3 个项目可比较，14 个数据不完整，4 个在两侧都出现脚本或本地请求失败。原始观测值保留，未通过时不展示节省结论。HooBank 的移动端 LCP 元素从 IMG 变成 P。
- 4 个项目另做 24 次移动端受控测量。Sakai 使用空远程字体样式，Restaurant 以空脚本替代统计与图标脚本，React Portfolio 和 Foxy 使用空字体样式和模拟统计响应。模拟可能改变字体、图标和布局，仅用于比较相同条件下的本地资源。结果与原始离线组分开。
- 更新后检查截图和资源路径，复核首页选例、验证状态与 LCP 元素说明是否仍符合新数据。请勿提交原始浏览器日志或其他项目的构建目录。

## 本轮官网验证

本地 macOS arm64。三浏览器各 50 组布局检查通过。AssetTally 默认移动端 412 px、DPR 1.75 下，3 次中位数如下。

| 页面 | 首屏同源下载量 | LCP | CLS |
| --- | ---: | ---: | ---: |
| 英文首页 | 37,407 B | 344 ms | 0 |
| 中文首页 | 37,771 B | 388 ms | 0 |
| 英文 HooBank 报告 | 38,969 B | 332 ms | 0 |

Lighthouse 12.8.2 在中英文首页、英文文档、中文项目列表和中英文 HooBank 报告上，性能、无障碍和 SEO 均为 100，LCP 1.20–1.28 秒，CLS 为 0。测试使用本机 gzip 服务器，采用的模拟条件与 AssetTally 不同。两套数据均为实验室结果。
