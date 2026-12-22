# 测量与对比构建结果

[AssetTally](README.md) · [English](../en/verification.md)

构建摘要统计磁盘文件。用 Chromium 测量浏览器实际下载了多少内容、何时显示首屏、布局是否偏移。单独使用验证器无需安装 Vite 或 Sharp。

## 验证单次构建

仅验证可信的本地站点。默认构建不会下载或启动浏览器。首次使用时可以运行 `npx playwright-core@1.65.1 install chromium` 安装浏览器。已有兼容的 Chromium 时，在命令行使用 `--browser /path/to/chromium` 或在 Vite 配置中设置 `verify.executablePath`。

```sh
npx assettally verify dist --runs 3
```

每次验证会在 `.assettally/report.html` 生成可离线打开的单文件报告，包含首屏截图、各轮指标、最大的初始请求和异常原因。报告留在构建目录外。共享前请检查截图和资源路径是否包含敏感信息。

默认检查首页的手机与桌面视口。用 `--base /store/` 设置部署前缀，`--path /about` 可重复传入，`--spa` 开启导航回退。输出 `.assettally/verify.json` 和截图，记录滚动前后请求、选图、尺寸、异常及 FCP / LCP / CLS。预算按滚动前本地编码响应体字节、LCP 毫秒和 CLS 计算。对比要求环境一致且两次各至少 3 轮。

外部请求会被拦截。观测不完整时显示 `inconclusive`。CLI 退出码 0、1、2 分别表示通过、失败和证据不足或配置错误。构建验证默认只提示，`strict: true` 要求验证通过。报告目录必须位于部署目录外。

**从 0.2.1 升级时请注意**，CLI 最后一行提示文字有变化。自动化脚本请使用退出码或读取 `verify.json` 的 `status` 字段。满足相同对比条件时，仍可沿用 0.2.1 的基线。旧报告没有新增的 `scope` 字段。

**通过只表示加载检查和已配置的预算通过。** 验证器会滚动页面，未执行换图、购买等业务交互。请在两份生产构建上分别运行关键操作。`scope.interactions` 为 `untested`，`scope.budgets` 列出实际配置的指标。截图变化、相对性能回退本身不会触发失败。

构建摘要显示 URL 替换数、生成的选图属性、CSS 内联、遮罩动画、并发 JSON 组和 `prune: false` 保留的原图。详细报告可查 `changes`。空的 `pruned` 只说明输出阶段未清理文件，最后一次导入可能在此前就被替换。

## 与基线对比

先安装 AssetTally。**暂不启用插件**，构建原项目，把基线存到 `dist` 之外。若站点部署在 `/store/`，两条 `verify` 命令都加 `--base /store/`。

```sh
npx vite build
npx assettally verify dist --runs 3 --report .assettally/before
```

在 Vite 插件中加入 `assetTally()`，保持业务代码和浏览器设置不变，重新构建并测量。

```sh
npx vite build
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

报告按页面和视口列出基线、本次中位数和变化。负值表示下降。只有样本和环境可比时才显示变化。区间重叠或波动过大时会标注 `Uncertain`。截图取首轮，哈希不匹配、缺失或过大时省略。截图变化不等同于画质回退。

终端按页面和视口显示对比。`verify.json` 的 `pages[].impact` 分别记录滚动前总下载量 `initial`、其中的图片下载量 `images` 和滚动后累计下载量 `afterScroll`。`savedBytes`、`savedPercent` 为正代表节省，基线为零时百分比为 `null`。`delta` 按本次减基线计算，FCP、LCP 和 CLS 改善时为负。需要基线通过、环境匹配、双方各测至少三次且页面观测完整，才显示对比。布局和截图变化还需单独检查。

## 随构建自动验证

已有普通 Vite 基线时，在 `vite.config.ts` 中配置一次，之后直接运行 `vite build`。没有基线时去掉 `baseline` 即可查看本次数据。

```ts
assetTally({
  report: 'detailed',
  verify: { runs: 3, baseline: '.assettally/before/verify.json' },
})
```

在 CI 中设置性能预算，并通过 `strict: true` 要求验证通过。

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

## 排查首屏延迟与布局偏移

查看 `verify.json` 中的 `pages[].samples[].before.renderBlocking`，可见浏览器标记的同源阻塞资源、LCP 前的连续 JSON 请求和主线程长任务。连续请求按时间间隔推断，只用于定位候选问题。异步页面可配置 `readySelector` 等待正文挂载。

查看 `verify.json` 中的 `pages[].samples[].before.layoutShifts` 和 `after.layoutShifts`，可定位滚动前后 CLS 最高时间窗口中贡献最大的 8 次偏移。记录包含时间、分值、受影响元素及前后矩形。Canvas 的 `canvas` 字段最多记录最近三次 CSS 显示尺寸与画布像素尺寸，`canvas-resize` 表示偏移发生前后出现了尺寸变化。即使浏览器将前后矩形裁剪为相同的视口大小，也可以对照这两组尺寸。元素可能只是被其他内容挤动，诊断提示需要结合页面确认。

有启动遮罩或延迟挂载时，可以配置 `verify.readySelector` 或传入 `--ready-selector '#content img'`，等指定元素挂载后再采样。等待超过 20 秒会标记为观测不完整。

默认先等待 LCP、可见加载遮罩消失、本地请求和字体稳定，滚动后再次检查。每阶段最多等待约 15 秒。指定选择器会替代遮罩推断，适合延迟较长或没有加载提示的页面。检查 `pages[].reasons` 和样本的 `readiness`、`external`、`interference`。离线拦截后紧接着发生的 fetch 错误或匹配外部脚本名的缺失变量会标为可能受外部依赖影响，无法判定收益。本地 HTTP 错误、独立脚本异常和预算超限仍判失败。请用当前版本重测旧基线。

## 异步页面和离线模拟

只需在 `vite.config.ts` 配置。没有稳定挂载标记时，可设置 `quietMs`（500–5,000 毫秒）延长资源与布局的静默窗口。默认滚动前 500 毫秒，滚动后 350 毫秒。滚动后出现新内容时，最多补滚一次。页面长时间不发请求再挂载正文时，建议使用明确的 `readySelector`。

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

`mocks` 仅用于可信的本地验证。按完整 HTTPS 地址（含查询参数）、方法和类型精确匹配，默认为 GET。支持 `json`、`text`、`script`、`css`、`svg`，前两种还可模拟 POST。可设置 `delayMs`（0–5,000）及 `status`（200 或 400–599），上限 32 条、正文合计 1 MiB。其余外部请求继续拦截。浏览器会执行提供的脚本。请勿使用真实密钥或敏感数据，页面内容可能出现在截图中。

模拟报告带有 `environment.simulation` 指纹和样本的 `mocked` 命中记录。模拟响应不计入同源流量。模拟环境仅能和相同规则、相同命中次数的基线比较。模拟 HTTP 错误或外部阻断会使结果无法判定，独立错误和超出预算仍判失败。

## 如何判断结果可信度

`pages[].reliability` 列出每项指标的范围、中位数和中位绝对偏差（MAD）。`limited` 表示少于三轮，`incomplete` 表示观测不完整，`variable` 表示波动过大，`repeatable` 表示本次重复观测较一致。这些是经验判断，不代表统计置信区间。

- 下载量极差超过 4 KiB 且超过中位数 5%，或模拟命中情况不一致时，保留原始值，取消收益对比。
- `comparison` 单独判断各项变化。FCP/LCP 极差超过 100 ms 且超过中位数 25%，或 CLS 极差超过 0.05 时，该指标标为 `uncertain`。两组区间需要分离，且绘制时间间隔大于 50 ms、CLS 间隔大于 0.01，才判改善或回退。请结合 `delta` 查看实测差值。

## 读懂构建摘要

`Image files` 显示生成图片减去被移除的原图和公开副本节省量后的字节变化。正值表示图片文件占用增加，手机实际下载量仍可能下降。`build window` 包含 Vite 构建时间。用 `report: 'detailed'` 查看明细，按需开启浏览器验证来测量下载量。

`report: 'detailed'` 写入项目根目录的 `.assettally/build.json`，记录引用位置、规则、跳过原因、文件体积、变体、保留的 public 原件、重复字体、入口依赖和缓存命中。可将 `.assettally/` 加入本地忽略列表。

在 `impact` 中分别查看文件变化和构建成本。

- `netImageBytes` 按生成文件路径去重，再扣除 `prunedBytes` 和 `publicBytesSaved`。内联图片、HTML、JS 和 CSS 的变化均不计入。整站部署体积应比较两份产物目录。 磁盘统计取自 Vite 的 writeBundle 阶段，其他插件后续写入的文件可能改变目录总大小。
- `cost` 记录构建窗口、至少一项跟踪任务运行的时间、耗时最长的阶段、编码和缓存命中次数。各阶段含等待且可能重叠。要测插件额外开销，请交替运行普通 Vite 和启用插件的构建，分别比较冷、热构建中位数。
- `runtime.sassHits` 和 `runtime.sassProbes` 记录缩略图布局的复用和额外编译次数。查阅 `timings.stages` 下的 `runtimeCatalog`、`runtimeLayouts`、`runtimeSass`，了解 JSON 资源发现、布局分析和 Sass 编译耗时。未执行的阶段不出现。每次构建都重新检查本地 JSON，复用布局前校验 Sass 依赖和编译配置，应用样式仍由 Vite 编译。

`componentImages.traced` 记录跨组件引用数，`componentImages.responsive` 记录实际生成响应式候选的调用数。查看 `references[].via` 可追踪经过的组件文件，`pruned` 和 `prunedBytes` 显示从构建中排除的文件及字节。未通过体积或画质门槛的编码结果也会缓存，`cachedRejections` 表示本次复用次数。

同宽文件差额、部署目录体积和实际下载量分别统计。Vite 仍会复制 public 原图，浏览器下载量下降时部署目录可能变大。插件不会改写字体文件，也不会注入运行时调度脚本。

计时、分析范围与内存指标详见[构建原理](build-internals.md)。
