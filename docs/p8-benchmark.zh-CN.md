# AssetTally P8 实测与回归记录

20 个固定提交的开源项目包括 6 个 React、6 个 Vue、8 个原生 HTML。HooBank 单列为第 21 个连续回归样本。三组都使用普通 `vite build`。对已能用 Vite 构建的站点，接入改动仅在 `vite.config.ts` 中增加插件。三组基准统一使用同一份应用源码和框架依赖，未发布 npm。

## 结论

- **收益集中在少数图片密集页面。** 相对普通 Vite，8 个项目滚动前下载量下降、12 个持平。20 站各访问一次的本地响应体合计减少 19.7%，配对差值中位数为 0。相对 P7，图片下载量只有 Charan Portfolio 进一步下降。Foxy 的总量多 1 B，来自作用域标识变化后的 gzip 大小差异。
- **不要把 19.7% 解读为典型站点收益。** 20 站均可构建并采集到 FCP 和 LCP，但 9 站有原站脚本或资源错误，9 站受外部资源拦截影响，只有 2 站通过严格离线校验。三组各站的校验等级一致。剔除有错误的 9 站，另 11 站下载量合计从 19.47 MB 降至 18.82 MB（−3.35%），与 P7 相同，LCP 中位数均为 816 ms。两个完全通过的站点没有新增下载收益。
- **构建有成本。** 相对 P7，18 站冷构建、14 站缓存构建更快。剔除新增优化的 Charan，19 站冷构建合计从 25.89 s 降到 22.79 s。包含它后，总耗时从 27.00 s 升至 27.79 s。P8 的每个项目构建均比普通 Vite 慢。三次缓存构建均未重新编码图片。
- **优先级和首屏速度仍需实测。** 相对普通 Vite，LCP 有 8 站下降，12 站持平。FCP 有 2 站变慢，Sakai 增加 4 ms，Agency 增加 16 ms。多数差值接近计时波动。Vue Foxy 和 React Portfolio 的加载动画或外部依赖导致高 CLS，P8 没有消除。

### 主样本汇总

体积按十进制 MB，下载合计取各项目三次中位数之和。时间与 CLS 行是 20 个项目各自中位数的中位数。

| 指标 | 普通 Vite | P7 | P8 |
|---|---:|---:|---:|
| 滚动前下载合计（MB） | 32.414 | 30.033 | 26.015 |
| 其中图片合计（MB） | 29.207 | 26.821 | 22.801 |
| 滚动后下载合计（MB） | 32.414 | 30.033 | 26.366 |
| FCP（ms） | 632.0 | 620.0 | 620.0 |
| LCP（ms） | 830.0 | 816.0 | 816.0 |
| CLS | 0.0 | 0.0 | 0.0 |
| dist 合计（MB） | 72.228 | 72.515 | 73.591 |
| 冷构建（ms） | 482.5 | 892.0 | 834.0 |
| 缓存构建（ms） | 441.0 | 638.5 | 601.5 |

## 发现与修复

### WebKit 字体请求

在 HooBank 的同源本地 Poppins 400（7,884 B）上，用服务端计数做三次独立访问。字体响应含 `Vary: Origin`，P7 的 WebKit 预加载带 Origin，随后 CSS 请求没有 Origin，出现两次完整响应。去掉 `crossorigin` 会让 Chromium 从一次变成两次，因此保留[标准字体预加载方式](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/preload)。另见 [WebKit 的字体请求跟踪记录](https://bugs.webkit.org/show_bug.cgi?id=86817)。

| 字体响应含 `Vary: Origin` | P7 次数 | P8 识别到响应头后 |
|---|---|---|
| Playwright WebKit 27.2 | 2 / 2 / 2 | 1 / 1 / 1 |
| Chromium 159 | 1 / 1 / 1 | 1 / 1 / 1 |

P8 识别 `preview.headers` 和随站点部署的 `_headers` 中的 `Vary: Origin`、`Vary: *`，仅跳过自动字体提示。`_headers` 按全站保守判断。默认不会修改服务器 CORS、用户编写的预加载标签或字体文件。普通静态服务器仍生成带 `crossorigin` 的提示，三个框架的真字体测试均只发出一次请求。

仅在运行时注入的响应头（包括某些 `vite preview` 默认 CORS 响应）无法通过静态构建预知。如果确认字体响应有这个头，使用以下配置。跳过预加载可能使字体稍晚到达，表内常规 HooBank 性能数据不包含这个特殊响应头场景。

```ts
import { defineConfig } from 'vite'
import assetTally from 'assettally/vite'

export default defineConfig({
  plugins: [assetTally({ fonts: { varyOrigin: true } })],
})
```

### 布局和图片

- 修复固定容器宽度在计算移动端候选时归零。发现隐式 Grid 轨道、对齐冲突、复杂选择器、任意高度或区块顺序不可信时，放弃相应的列宽估算或延迟加载。静态分析不能完整模拟 CSS 层叠和运行时脚本。
- Charan 的 `projects.map` 通过展开属性把 `imgSrc` 传给组件。现在可识别 6 张不同的卡片图。对已有 `loading="lazy"`、具有 Tailwind 基础样式且没有额外裁切约束的流式卡片使用 `sizes="auto, 100vw"`，让浏览器按实际宽度选图。复用 `public` 原图作为高清回退，每张最多补两档。与 P7 比，滚动前少 4.02 MB，滚动后仍少约 3.66 MB，dist 增加 1.08 MB，冷构建多 3.89 s。两个 API 的 404 在三组都存在。三轮的 LCP 元素都是文本段落，不能把 84 ms 差值直接归因于图片缩小。
- 在 HooBank、Charan、Foxy 和 Sakai 的最终产物上，Chromium 和 WebKit 分别滚动检查 360、412、768、1440 px 四档宽度。手机 DPR 1.75，其余 DPR 1。每档合计 29 个有候选集的可见图片元素，232 次均解码成功，所选宽度等于候选集中满足 `ceil(显示宽度 × DPR)` 的最小值。这只衡量已生成候选的选择，不能代表所有图片的识别率、全部 CSS 或主观画质。CSS 背景图不在这个分母内。
- Portfolio V2 仍下载 12.47 MB 图片。动态对象、带高度限制和缩放裁切的图不做激进推导。外链图片及原站脚本错误也未改写。

### 构建

原生 HTML 和 CSS 按需加载解析器，普通脚本只做必要的水合检测。React 预扫描与转换阶段仅在源码完整相同时共享 AST，设有数量和长度上限。普通图片可并行比较原格式与 WebP，超过 200 万像素的输入按原顺序编码。报告分批读取文件信息，按固定路径顺序计算摘要。每次构建仍校验缓存与图片，未降低编码质量门槛。

HooBank 的常规页面产物与 P7 字节一致。冷构建从 5.75 s 缩短到 3.49 s。对比普通 Vite，首屏图片更早显示，LCP 从 5,292 ms 降至 1,312 ms，CLS 从 0.20455 降至 0。但 FCP 从 524 ms 增至 544 ms，dist 增加 22.9%。Foxy 冷构建从 9.14 s 降至 7.57 s，dist 相对普通 Vite 增加 32.4%。

## 逐项目对比

每格按 **普通 Vite / P7 / P8** 排列。项目名指向固定提交。† 不进入 20 站统计。限制列写明三组共同存在的接口、资源或运行时问题，外链按统一策略阻断。

| 框架 | 项目 | 滚动前 MB | FCP ms | LCP ms | CLS | 限制或状态 |
|---|---|---:|---:|---:|---:|---|
| React | [Portfolio V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 12.673 / 12.673 / 12.673 | 816 / 816 / 816 | 816 / 816 / 816 | 0 / 0 / 0 | GitHub 接口 |
| React | [Charan Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 5.629 / 5.629 / 1.611 | 1056 / 1012 / 976 | 1316 / 1284 / 1232 | 0 / 0 / 0 | API 404 |
| React | [shadcn Landing](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 0.250 / 0.250 / 0.250 | 668 / 668 / 668 | 668 / 668 / 668 | 0 / 0 / 0 | 外站图片，未稳定 |
| React | [Cactus](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 0.183 / 0.183 / 0.183 | 672 / 672 / 672 | 672 / 672 / 672 | 0 / 0 / 0 | 通过 |
| React | [React Tailwind](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 0.061 / 0.061 / 0.061 | 376 / 376 / 376 | 376 / 376 / 376 | 0 / 0 / 0 | 外站图片，未稳定 |
| React | [React Portfolio](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 1.229 / 1.229 / 1.229 | 1856 / 1856 / 1856 | 3228 / 3228 / 3228 | 0.75021 / 0.75021 / 0.75021 | 远程接口脚本报错 |
| Vue | [Halex](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 0.234 / 0.234 / 0.234 | 968 / 968 / 968 | 968 / 968 / 968 | 0.00038 / 0.00038 / 0.00038 | 字体 |
| Vue | [Vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 0.245 / 0.245 / 0.245 | 568 / 568 / 568 | 568 / 568 / 568 | 0.00406 / 0.00406 / 0.00406 | 通过 |
| Vue | [Hero Header](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 0.027 / 0.027 / 0.027 | 312 / 312 / 312 | 312 / 312 / 312 | 0 / 0 / 0 | 外站图片，未稳定 |
| Vue | [Cruip Dashboard](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 0.192 / 0.192 / 0.192 | 1092 / 1092 / 1092 | 1092 / 1092 / 1092 | 0 / 0 / 0 | 字体 |
| Vue | [Foxy](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 2.227 / 1.205 / 1.205 | 1508 / 1516 / 1500 | 2428 / 2288 / 2272 | 0.85962 / 0.85954 / 0.85951 | 远程接口脚本报错 |
| Vue | [Sakai](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 1.417 / 1.388 / 1.388 | 808 / 812 / 812 | 1376 / 1216 / 1216 | 0.09582 / 0.00004 / 0.00004 | 字体 |
| HTML | [Restaurant](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 2.080 / 1.457 / 1.457 | 844 / 816 / 816 | 844 / 816 / 816 | 0 / 0 / 0 | 图标 / 统计 |
| HTML | [Landing Page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 2.110 / 2.110 / 2.110 | 472 / 472 / 472 | 4432 / 4432 / 4432 | 0 / 0 / 0 | 字体 / CDN |
| HTML | [Play Bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 0.746 / 0.699 / 0.699 | 580 / 572 / 572 | 1448 / 1404 / 1404 | 0.03431 / 0.03431 / 0.03431 | 原站 SVG 404 |
| HTML | [Appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 0.668 / 0.406 / 0.406 | 596 / 544 / 544 | 596 / 544 / 544 | 0 / 0 / 0 | CDN / Polymer 404 |
| HTML | [Discord Bot](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 0.098 / 0.098 / 0.098 | 452 / 452 / 452 | 452 / 452 / 452 | 0 / 0 / 0 | Tippy 缺失 |
| HTML | [Agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 1.015 / 0.701 / 0.701 | 540 / 556 / 556 | 1940 / 1616 / 1616 | 0 / 0 / 0 | Bootstrap 缺失 |
| HTML | [Freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 0.186 / 0.186 / 0.186 | 548 / 548 / 548 | 548 / 548 / 548 | 0 / 0 / 0 | Bootstrap 缺失 |
| HTML | [Grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 1.143 / 1.060 / 1.060 | 532 / 508 / 508 | 532 / 508 / 508 | 0 / 0 / 0 | Bootstrap 缺失 |
| React | [HooBank †](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 2.440 / 0.457 / 0.457 | 524 / 544 / 544 | 5292 / 1312 / 1312 | 0.20455 / 0 / 0 | 本地字体对照 |

| 项目 | 滚动前图片 MB | 滚动后累计 MB | dist MB | 冷构建 ms | 缓存构建 ms |
|---|---:|---:|---:|---:|---:|
| Portfolio V2 | 12.468 / 12.468 / 12.468 | 12.673 / 12.673 / 12.673 | 17.921 / 17.921 / 17.921 | 494 / 721 / 721 | 462 / 700 / 692 |
| Charan Portfolio | 5.387 / 5.387 / 1.367 | 5.629 / 5.629 / 1.962 | 18.000 / 18.031 / 19.107 | 527 / 1109 / 5000 | 515 / 928 / 962 |
| shadcn Landing | 0.105 / 0.105 / 0.105 | 0.250 / 0.250 / 0.250 | 0.557 / 0.557 / 0.557 | 535 / 908 / 836 | 528 / 812 / 742 |
| Cactus | 0.000 / 0.000 / 0.000 | 0.183 / 0.183 / 0.183 | 0.919 / 0.919 / 0.919 | 489 / 685 / 674 | 429 / 649 / 599 |
| React Tailwind | 0.000 / 0.000 / 0.000 | 0.061 / 0.061 / 0.061 | 0.195 / 0.195 / 0.195 | 294 / 509 / 468 | 302 / 461 / 451 |
| React Portfolio | 0.740 / 0.740 / 0.740 | 1.229 / 1.229 / 1.229 | 6.870 / 6.870 / 6.870 | 908 / 1494 / 1318 | 904 / 1225 / 1266 |
| Halex | 0.013 / 0.013 / 0.013 | 0.234 / 0.234 / 0.234 | 2.138 / 2.138 / 2.138 | 642 / 866 / 818 | 604 / 810 / 835 |
| Vuefolio | 0.039 / 0.039 / 0.039 | 0.245 / 0.245 / 0.245 | 1.290 / 1.290 / 1.290 | 611 / 876 / 832 | 672 / 850 / 848 |
| Hero Header | 0.000 / 0.000 / 0.000 | 0.027 / 0.027 / 0.027 | 0.077 / 0.077 / 0.077 | 476 / 690 / 657 | 453 / 628 / 604 |
| Cruip Dashboard | 0.000 / 0.000 / 0.000 | 0.192 / 0.192 / 0.192 | 0.661 / 0.661 / 0.661 | 489 / 755 / 745 | 473 / 700 / 649 |
| Foxy | 1.729 / 0.703 / 0.703 | 2.227 / 1.205 / 1.205 | 4.062 / 5.376 / 5.376 | 4002 / 9143 / 7571 | 4240 / 4905 / 4386 |
| Sakai | 1.225 / 1.196 / 1.196 | 1.417 / 1.388 / 1.388 | 5.866 / 5.922 / 5.922 | 804 / 1583 / 1494 | 795 / 1071 / 1096 |
| Restaurant | 1.942 / 1.319 / 1.319 | 2.080 / 1.457 / 1.457 | 2.648 / 2.025 / 2.025 | 227 / 1031 / 962 | 210 / 524 / 498 |
| Landing Page | 2.080 / 2.080 / 2.080 | 2.110 / 2.110 / 2.110 | 2.310 / 2.310 / 2.310 | 230 / 643 / 587 | 229 / 489 / 527 |
| Play Bootstrap | 0.613 / 0.566 / 0.566 | 0.746 / 0.699 / 0.699 | 2.201 / 2.154 / 2.154 | 264 / 999 / 850 | 291 / 583 / 560 |
| Appsite | 0.586 / 0.324 / 0.324 | 0.668 / 0.406 / 0.406 | 3.088 / 2.826 / 2.826 | 236 / 1748 / 1424 | 251 / 566 / 459 |
| Discord Bot | 0.036 / 0.036 / 0.036 | 0.098 / 0.098 / 0.098 | 0.396 / 0.396 / 0.396 | 203 / 420 / 355 | 178 / 415 / 354 |
| Agency | 0.977 / 0.663 / 0.663 | 1.015 / 0.701 / 0.701 | 1.266 / 1.168 / 1.168 | 206 / 1276 / 1116 | 237 / 522 / 521 |
| Freelancer | 0.154 / 0.154 / 0.154 | 0.186 / 0.186 / 0.186 | 0.413 / 0.413 / 0.413 | 214 / 475 / 445 | 216 / 452 / 486 |
| Grayscale | 1.111 / 1.027 / 1.027 | 1.143 / 1.060 / 1.060 | 1.346 / 1.263 / 1.263 | 216 / 1068 / 918 | 219 / 465 / 453 |
| HooBank † | 2.333 / 0.349 / 0.349 | 2.440 / 0.978 / 0.978 | 2.698 / 3.315 / 3.315 | 450 / 5752 / 3489 | 403 / 708 / 655 |

## 复测口径

1. macOS arm64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6，Playwright 1.65.1。三组均运行 `vite build`，两组插件开启 `report: 'detailed'`。不包含依赖安装时间。每个站点每组 3 次独立缓存目录的冷构建，另用首次构建缓存做 3 次复建，共 378 次计时。每次单独启动进程，交替组别顺序。冷指插件和 Vite 缓存，不清系统文件缓存。部分本地浏览器及测试与计时重叠，小差异只作参考。
2. 浏览器数据来自 Chromium 159 的独立上下文，412 × 823，DPR 1.75，下行 4 Mbps、上行 1 Mbps、延迟 80 ms、CPU 4 倍降速。只允许本机请求，禁用 Service Worker。本机文本资源 gzip。等待页面就绪与网络空闲，在滚动前采集 PerformanceObserver 指标，滚动后再次记录下载量。统计同源 `encodedBodySize`，不含协议头和第三方传输。构建体积是 dist 未压缩文件总和。没有使用 Lighthouse 估算，也没有测试真实手机 Safari。
3. 每份不同的网页产物测三次。同一产物摘要复用同一批数据，避免把随机波动记成收益。Portfolio V2 仅 `sitemap.xml` 时间戳改变，逐文件核对其余内容后共用一次三轮测量。Foxy 的作用域标识会随缓存目录变化，三组分别测量。计入报告的 32 组页面共 96 次移动端测量。WebKit 另做普通 Vite 与 P8 的 21 站渲染抽检、布局与字体专项验证，不混入 Chromium 的 FCP、LCP、CLS。两组捕获的页面脚本错误集合和图片元素数量逐站一致。
4. 样本先适配统一的 Vite 测试基线。四个 Start Bootstrap 模板使用仓库提供的 dist 作为静态输入，普通 HTML 的非模块脚本目录在三个版本共用的测试夹具中按原路径复制到 public。Cactus 旧 Lottie 在 Vite 8 默认解析时，普通 Vite 和 P7 都白屏，在公共配置中指定 `lottie-react/build/index.es.js` 后重测。Cruip 在公共配置禁用整份宿主环境注入。Sakai 补齐 [样式子模块](https://github.com/primefaces/sakai-assets/tree/eaa70ece4cfa9aeb8f60b36dce5a422b6bae8003)，测试路由为 `/landing`。HooBank 沿用 P7 的本地 Fontsource Poppins 夹具。已有 Vite 应用接入插件不要求上述项目迁移步骤。
5. [单次记录与汇总](./p8-samples.json) 保留仓库、提交、归档校验值、环境、三轮单次数据、产物摘要、请求限制、错误、字体请求记录和选图宽度。`modes` 给出汇总数组顺序，`mainSample` 排除标记为 `extra` 的对照项目。`status` 是原验证器判定，未因三组都有错误而改写成通过。
