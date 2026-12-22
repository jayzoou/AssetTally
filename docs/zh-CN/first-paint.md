# 首屏加载与布局稳定性

[AssetTally](README.md) · [English](../en/first-paint.md)

以下优化适用于客户端构建。预渲染项目请参阅[静态站点](static-sites.md)。如果服务器或 CDN 禁止内联样式，部署前请设置 `assetTally({ inlineCss: false })`。

## 首屏图片、入口脚本与字体

单 HTML 入口下，插件会从明显的 Hero、Masthead 或 Banner 标记中选择唯一的首屏候选。预加载使用最终产物 URL。响应式标签复用 `imagesrcset` 和 `imagesizes`，响应式背景使用互斥的 `media` 条件。共享背景的最终文件不一致、已有图片预加载、显式加载策略、条件渲染或候选冲突时跳过。识别到路由时避免全局预加载路由组件的图片，部分 Vue Hero 组件在挂载时设置 `fetchpriority="high"`。

当 Vue Router 首页的首个 Hero 可静态识别，且组件只在图片加载后才将它显示出来时，插件可在入口模块执行时发起原生图片预加载。仅在当前路径匹配部署根路径、没有 URL 哈希且未开启省流量模式时触发。预加载使用构建后的 URL，实际挂载的图片设置 `decoding="async"`。仅处理不超过 32 KiB、262,144 像素、无响应式候选和显式加载策略的单张替换图。详细报告以 `route-decode` 标记。设置 `images.coordinateEntry: false` 可关闭入口协调。纯 HTML 不会增加运行时脚本。

对结构明确的 React 和 Vue 单页，插件会优先加载入口模块，在挂载时给主图设置高优先级。这要求单个同步挂载的应用、靠前的 Hero 或 Masthead 和可追踪的静态区块顺序。跳过主图之后紧邻的两个区块，再检查后面两个区块。每个区块至多为一张原图 ≥ 128 KiB、已有响应式候选且能预留尺寸的图片添加 `loading="lazy"`。浏览器决定实际下载时机。路由页或结构不明时跳过这项协调。

插件根据 HTML 或同步加载的 App、Hero 等组件中的静态文字，以及最终 CSS 的简单选择器和字重，预加载至多一个本地 WOFF2 文件。优先选择正文常规字重，默认上限 32 KiB。已有字体预加载、远程字体、图标字体、分段字库、动态样式及无法确认的候选会跳过。仅添加带 `crossorigin` 的链接，保留字体和 `font-display`。

字体响应带有 `Vary: Origin` 时，WebKit 可能分别下载预加载和 CSS 请求的字体。如果 `preview.headers` 或随站点部署的 `_headers` 声明了 `Vary: Origin` 或 `Vary: *`，插件会跳过自动字体预加载，详细报告记录 `fontSkipped: 'vary-origin'`。已有标签保持原样。

CDN、反向代理或 `vite preview` 的 CORS 中间件可能只在请求时添加这个头。构建时无法探测这类响应，确认后在 `vite.config.ts` 使用 `assetTally({ fonts: { varyOrigin: true } })`。插件对 `_headers` 采用全站判断。如果规则仅用于 API，且字体不受影响，可设 `varyOrigin: false`。

## 延迟加载非首屏图片

原生 HTML 的首屏和后续区块共用同一张背景时，只有最终 URL 唯一、主视觉之后至少隔了两个内容区块，且评价或团队区块有两张以上可安全延迟的方形头像，才会协调加载。CSS 之后添加首图预加载，头像保留或补齐尺寸并设置 `loading="lazy"`。这可以减少首屏下载，滚动到底仍会加载头像。

开启 `images.deferSections` 后，插件会识别首屏主视觉之后、至少隔了一个区块的作品、团队和画廊图片，以及 React、Vue 中类似 `Hero → Features → Highlights` 的静态组件顺序。确认能预留尺寸后才添加原生懒加载，同一文件在隐藏弹窗中的副本也可一起延迟。大幅本地 SVG 需要明确的宽高和匹配的 viewBox，内容与 URL 保持不变。已有加载设置、条件图片或 `no-assettally` 时跳过。

同一选项还控制[隐藏轮播图的加载时机](images.md#隐藏轮播图的加载时机)。首图保留原加载方式。符合条件的轮播提前准备相邻图片，更多图片按浏览顺序请求。

## 入口样式

普通客户端构建默认 `inlineCss: 'auto'`。仅当单个 HTML 入口引用一份独占的、带内容哈希的 Vite 样式表时，插件才考虑原位内联整份 CSS。浏览器可少发一次阻塞请求，构建目录也不会多留一份相同的样式。图片与字体 URL 保持原样。

- 纯 HTML 的 gzip 估算范围为 12–32 KiB。入口模块在样式前声明时，上限为 64 KiB。原始 CSS 最多 384 KiB。
- 对于 gzip 估算在 1.5 KiB 至 12 KiB 之间的小样式，只有单个入口脚本直接依赖它、没有嵌套 `@import`、其他静态模块或竞争的关键请求，且 HTML 原始字节与 CSS 的 gzip 估算之和不超过 14 KiB 时，才考虑内联。可在 `renderBlocking.entryDependency` 查看依赖关系。这个预算用于估算首次访问，实际网络与重复访问的缓存收益会有差异。
- 对较大的样式，自动模式按三档网络估算传输成本。后续单张高优先级图片、普通急加载图片、正文里的延迟执行脚本、入口静态分块、达到 384 KiB 的入口脚本或达到 16 KiB 的前置 HTML，都可能把预算降至 30,000 字节。后续预加载或头部脚本会把预算降至 15,000 字节。三个及以上紧急请求均分 30,000 字节。若样式后有紧急请求，还会扣除样式前 HTML 超出 14 KiB 的部分。
- 只有插件自己生成、紧邻样式且位于视口声明之后的图片预加载才可能前移。可在 `renderBlocking.styleDecision` 查看决策、有效预算和请求数，`estimates` 给出各档网络的 CSS 传输时间估算和对照预算。所有访客共用同一份构建结果，无需浏览器运行检测脚本。
- 内联小样式时，插件也会判断浏览器能否更早发现入口脚本。对于至少 384 KiB 的单个本地入口，若从视口声明到脚本之间的 HTML 经 gzip 估算仍有至少 1.5 KiB，且加入提示后仍在 14 KiB 预算内，插件可在视口声明后插入 `modulepreload`。脚本位置保持不变，已有加载策略和 Vite 的 `modulePreload: false` 优先。详细报告的 `renderBlocking.entryDiscovery` 记录判断结果。设置 `images.coordinateEntry: false` 可以关闭入口协调。
- `inlineCss: true` 跳过收益预判及最低体积门槛，仍执行原始上限和兼容性检查。`inlineCss: false` 单独关闭。详细报告的 `renderBlocking.inlinedStyle` 记录文件名、原始字节数、gzip 估算和估算缓存命中情况。
- 多入口、共享样式、相对资源路径、显式 `include` 或 `exclude`、构建清单、源码映射及可识别的 CSP 配置会跳过。设置 `renderBlocking: false` 可关闭整组优化。

**部署前请检查响应头**。构建无法推断 CDN 动态下发的 CSP。如果线上禁止内联样式、脚本依赖原有 `<link>`，或希望浏览器跨访问缓存独立 CSS，请设置 `assetTally({ inlineCss: false })`。

## 首屏渲染阻塞

默认检查入口和挂载阶段的本地 JSON 读取。连续 2–6 个独立的 `const x = await fetch(...)` 可以并行发出。仅处理同一站点 `public` 目录中可确认的静态文件，每个最多 32 KiB，合计最多 64 KiB。支持绝对路径、`import.meta.env.BASE_URL + 'data/a.json'` 和可追溯到默认 GET 请求的部分 `loadJSON` 封装。

处理后保留各变量对应的结果和按声明顺序遇到的第一个错误。前一个请求完成后，对应变量会按原顺序初始化，即使后面的请求挂起，点击事件也能读取已就绪的结果。固定读取和清单批次均按顺序处理结果。轮到失败项时立即进入原错误处理流程，无需等更靠后的慢请求。后续请求会提前发出，即使首个请求失败也会执行。这组固定读取不接受请求选项、动态路径或依赖前一个结果的调用。如果站点用静态路径提供动态接口、自定义了全局 `fetch`，或请求顺序会影响 Cookie，请通过 `exclude` 排除模块或设置 `renderBlocking: false`。

**清单驱动的区块**也能分批加载。例如，入口先读取 `/list.json`，再用 `for (const item of list.parts)` 执行 `item.data = await (await fetch(item.jsonPath)).json()`。插件核对本地清单和文件，默认每批最多 4 个，按原顺序写入。每批内的其他请求可能在报错前就已发出。支持部分 `loadJSON` 封装和逐项空对象回退。

清单上限 32 KiB，包含 2–16 个互不重复的本地 JSON 路径，每项最多 48 KiB，合计最多 256 KiB。含额外副作用的循环保持原样。运行时路径、数量或顺序不符时，仍执行原循环。用 `assetTally({ manifestConcurrency: 1 })` 单独关闭分批加载。详细报告的 `renderBlocking.manifestReads` 列出清单、区块路径、字节数和并发上限。

若加载界面明确等待徽标，且同一小型本地 SVG 也声明为 favicon，插件可以提前请求该图片。该项还受 `images.priority` 控制。不会给无脚本 HTML 添加脚本，也不会重写全局 `fetch`。用 `report: 'detailed'` 查看 `renderBlocking.parallelReads` 和 `renderBlocking.loadingLogo`。

## 布局稳定性

对于固定全屏、居中显示的 Canvas 背景，插件会核对元素 ID，以及脚本是否连续用 `window.innerWidth` 和 `window.innerHeight` 设置画布像素尺寸。仅在 Canvas 为唯一子元素且没有宽、高或内联样式属性时，使用 CSS 预留初始宽度。应用接管尺寸后该规则自动失效，绘制和缩放逻辑保持不变。

构建时默认检查全屏固定加载遮罩。对于明确的退出类和单一 `top` 过渡，插件将位移换算为 `translateY`，保留起点、时长和缓动。支持普通 CSS、HTML 内联样式表以及能确认同一根元素绑定的 Vue scoped CSS 或 SCSS。已有变换、关键帧或定位冲突时跳过。识别到过渡事件与 `propertyName` 依赖、遮罩的计算样式 `top` 或 `offsetTop` 读取，或能确定 HTML 遮罩内有固定定位子元素时，保留对应的 `top` 动画。详细报告的 `protectedOverlays` 记录原因。若外部脚本依赖 `transitionend.propertyName === 'top'`、运行时读写位置或有固定定位子元素时，建议用 `exclude` 排除对应样式文件或设置 `layoutStability: false`。不注入运行时代码。

用 `report: 'detailed'` 查看 `reservedCanvases`、`sectionHints`、`stabilizedOverlays`、`entryBoosted`、`deferredImages`、`criticalFont`、`priorityImages`、`responsiveBackgrounds` 和逐条引用。静态分析无法确认实际首屏边界或 LCP 元素。建议在手机上比较 FCP、LCP、CLS 和滚动前后的下载量，尤其是 CSS 会重排区块时。

通过[浏览器验证](verification.md)对比 LCP 元素、布局偏移和阻塞渲染的请求。各项优化的开关见[配置参考](configuration.md)。
