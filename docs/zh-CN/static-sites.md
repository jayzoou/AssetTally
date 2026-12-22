# 静态生成与水合

[AssetTally](README.md) · [English](../en/static-sites.md)

先确认 HTML 的生成时机。自定义 SSR 项目建议使用 `mode: 'audit'`，并避免在服务端模板中添加只在客户端生效的忽略标记。

自动检测会沿本地模块中的具名转导、别名和 `export *` 追踪实际调用。例如，入口通过 `export { hydrateRoot as boot } from 'react-dom/client'` 调用 `boot(...)` 时会保护客户端标记。只转导、未调用该方法不会触发这项保护。动态加载器或外部渲染器仍需显式配置。请对照服务端 HTML、接管后的 DOM 和首次重新挂载后的图片 URL。

## SidePages 与 Vite 8

SidePages 1.1.0 配合 Vite 8 时，只需在 Vite 插件中注册 `assetTally()`，沿用站点的构建命令。无需浏览器或手填路由。插件保护客户端模块图，等 SidePages 组装完 HTML 后再逐页检查。支持多入口、Vite manifest、子路径部署和混合路由。

- 页面独占的阻塞样式可在原位置替换为 `<style>`。每页 CSS 预算为 gzip 估算 4 KiB，计入 HTML 的预计传输量不得增加。共享样式、脚本仍引用的样式、带加载条件或依赖相对路径的样式保留外链。保留原文件供导航使用，无脚本页不新增脚本。
- 确认由 `#sidepages-root` 接管，且入口脚本前的 HTML 经 gzip 估算至少为 14 KiB 时，插件可在 head 提前加载入口和最多两个仍有深层静态依赖的小模块。不会预取动态路由。这会增加少量 HTML，可能缩短等待交互的时间。请按实际网络复测。可通过 Vite 的 `build.modulePreload: false` 或插件的 `images.coordinateEntry: false` 关闭。
- SPA 回退页、边界不明和局部水合页面保持原样。保留正文、图片属性及字体加载策略。服务端标记不要使用仅客户端生效的忽略属性。若服务器或 CDN 下发 CSP，请设置 `inlineCss: false`。用 `renderBlocking: false` 关闭两项 head 优化，或用 `mode: 'audit'` 只读审计静态站。

## 查看逐页决策

- 设置 `report: 'detailed'`，在 `.assettally/build.json` 查看 `staticPages.pages[].decisions`。旧字段 `buildTier: 'disabled'` 只描述客户端变换。请另查 `finalHtml`、`applied`、`htmlDelta` 和 `estimatedRequestDelta`。后续站点脚本还可能改变结果。
- SidePages 详细报告中的 `staticPages.cssMapping` 比对改写前的页面样式和客户端构建图。`composites` 列出能按顺序匹配到多份客户端 CSS 的静态文件，`adjacent` 记录相邻样式在其他页面和动态依赖中的复用情况。依赖次数不等于下载次数。此项诊断不改写链接或加载器，设置 `analyze: { css: false }` 可关闭。详见[共享映射实测](../css-mapping.zh-CN.md)。

## Vite 构建后生成的 HTML

**Vite 之后才生成 HTML** 时，先注册 `assetTally({ ssg: 'external' })`，即使 Vite 看不到渲染器也能保护客户端。在构建脚本完成渲染后、计算哈希、预压缩或导出索引之前调用同一个页面优化器。

```js
import { optimizeStaticPages } from 'assettally'

const report = await optimizeStaticPages('dist', { base: '/' })
console.log(report.applied, report.failed)
```

后处理接受 `mode`、`inlineCss`、`renderBlocking` 和 `base`。两处应传入相同的开关。仅处理无脚本页面中符合条件的本地绝对路径样式，拒绝符号链接。请使用独立产物目录。所有站点脚本结束后运行 `npx assettally verify dist --runs 3`。详见[架构、兼容性与博客实测](../ssg.zh-CN.md)。

对照[验证指南](verification.md)，用部署前的最终产物与基线比较。
