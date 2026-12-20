# AssetTally

[![npm 版本](https://img.shields.io/npm/v/assettally.svg)](https://www.npmjs.com/package/assettally)
[![构建与测试](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml/badge.svg?branch=main&event=push)](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml?query=branch%3Amain)
[![Node.js 22.12+](https://img.shields.io/badge/Node.js-22.12%2B-43853d)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![Vite 7 / 8](https://img.shields.io/badge/Vite-7%20%7C%208-646CFF)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)

[English](https://github.com/jayzoou/AssetTally/blob/main/README.md) · 简体中文 · [更新日志](https://github.com/jayzoou/AssetTally/blob/main/CHANGELOG.md) · [问题反馈](https://github.com/jayzoou/AssetTally/issues)

[官网](https://jayzoou.github.io/AssetTally/zh/) · [快速开始](https://jayzoou.github.io/AssetTally/zh/docs/) · [性能实测](https://jayzoou.github.io/AssetTally/zh/benchmarks/) · [HooBank 对比报告](https://jayzoou.github.io/AssetTally/zh/reports/hoobank/)

**一次 `vite build`，优化图片和首屏加载。**

在 React、Vue 3 或原生 HTML 项目中，只需修改 `vite.config.ts`。AssetTally 自动生成响应式图片，减少 CSS 渲染阻塞，协调首屏图片、入口脚本和关键字体的加载顺序。保留原有入口、路由和输出目录，纯 HTML 页面不额外注入脚本。

使用 SidePages 和 Vite 8 时，AssetTally 还会按页判断能否内联独占样式、提前加载水合模块。详见下文的静态生成与水合说明，包含 CSP 配置和适用边界。

构建摘要显示产物体积变化。按需启用 Chromium 验证，还能在本地 HTML 报告中对比实际下载量、FCP、LCP 和 CLS。

## 接入

需要 **Node.js 22.12+** 和 **Vite 7 或 8**。

```sh
npm install -D assettally
```

请保留可选依赖以安装 Sharp。Sharp 不可用时，插件会保留原图并报告处理失败。

只需编辑应用的 `vite.config.ts`。保留其他插件和配置。

```ts
import { defineConfig } from 'vite'
import assetTally from 'assettally/vite'

export default defineConfig({
  plugins: [assetTally()],
})
```

React 项目用 `plugins: [react(), assetTally()]`，Vue 项目用 `plugins: [vue(), assetTally()]`。继续执行原来的 `vite build` 和 `vite preview`。开发时显示原图，构建时按引用位置选择资源。插件保留源码和 `public` 原件，无需额外运行时依赖，纯 HTML 不增加脚本。

### 静态生成与水合

SidePages 1.1.0 配合 Vite 8 时，只需在 Vite 插件中注册 `assetTally()`，沿用站点的构建命令。无需浏览器或手填路由。插件保护客户端模块图，等 SidePages 组装完 HTML 后再逐页检查。支持多入口、Vite manifest、子路径部署和混合路由。

- 页面独占的阻塞样式可在原位置替换为 `<style>`。每页 CSS 预算为 gzip 估算 4 KiB，计入 HTML 的预计传输量不得增加。共享样式、脚本仍引用的样式、带加载条件或依赖相对路径的样式保留外链。保留原文件供导航使用，无脚本页不新增脚本。
- 确认由 `#sidepages-root` 接管，且入口脚本前的 HTML 经 gzip 估算至少为 14 KiB 时，插件可在 head 提前加载入口和最多两个仍有深层静态依赖的小模块。不会预取动态路由。这会增加少量 HTML，可能缩短等待交互的时间。请按实际网络复测。可通过 Vite 的 `build.modulePreload: false` 或插件的 `images.coordinateEntry: false` 关闭。
- SPA 回退页、边界不明和局部水合页面保持原样。保留正文、图片属性及字体加载策略。服务端标记不要使用仅客户端生效的忽略属性。若服务器或 CDN 下发 CSP，请设置 `inlineCss: false`。用 `renderBlocking: false` 关闭两项 head 优化，或用 `mode: 'audit'` 只读审计静态站。
- 设置 `report: 'detailed'`，在 `.assettally/build.json` 查看 `staticPages.pages[].decisions`。旧字段 `buildTier: 'disabled'` 只描述客户端变换。请另查 `finalHtml`、`applied`、`htmlDelta` 和 `estimatedRequestDelta`。后续站点脚本还可能改变结果。
- SidePages 详细报告中的 `staticPages.cssMapping` 比对改写前的页面样式和客户端构建图。`composites` 列出能按顺序匹配到多份客户端 CSS 的静态文件，`adjacent` 记录相邻样式在其他页面和动态依赖中的复用情况。依赖次数不等于下载次数。此项诊断不改写链接或加载器，设置 `analyze: { css: false }` 可关闭。详见[共享映射实测](https://github.com/jayzoou/AssetTally/blob/main/docs/css-mapping.zh-CN.md)。

**Vite 之后才生成 HTML** 时，先注册 `assetTally({ ssg: 'external' })`，即使 Vite 看不到渲染器也能保护客户端。在构建脚本完成渲染后、计算哈希、预压缩或导出索引之前调用同一个页面优化器。

```js
import { optimizeStaticPages } from 'assettally'

const report = await optimizeStaticPages('dist', { base: '/' })
console.log(report.applied, report.failed)
```

后处理接受 `mode`、`inlineCss`、`renderBlocking` 和 `base`。两处应传入相同的开关。仅处理无脚本页面中符合条件的本地绝对路径样式，拒绝符号链接。请使用独立产物目录。所有站点脚本结束后运行 `npx assettally verify dist --runs 3`。详见[架构、兼容性与博客实测](https://github.com/jayzoou/AssetTally/blob/main/docs/ssg.zh-CN.md)。

**看懂构建摘要。** `Image files` 显示生成图片减去被移除的原图和公开副本节省量后的字节变化。正值表示图片文件占用增加，手机实际下载量仍可能下降。`build window` 包含 Vite 构建时间。用 `report: 'detailed'` 查看明细，按需开启浏览器验证来测量下载量。

## 默认行为

- 识别原生 `img`、静态图片导入、明确的 `public` 路径，以及 CSS、HTML 样式和 Vue 样式中的本地背景图。支持 JSX / TSX、Vue 3 单文件组件及 Vite 处理的多入口 HTML。
- 识别静态对象属性、React `map` 和 Vue `v-for` 中的数组图片，以及本地 JS / TS 数据导入。原始链接和详情数据可以继续使用原图。
- 跟踪最多三层本地组件传参，例如 `<Card image={photo} />` → `<Avatar src={image} />` → `<img src={src} />`。支持 React 函数组件和 Vue 3 `<script setup>`。能确认布局时自动把选图信息传到最终的 `img`，图片参数仍为字符串。组件内部的原生 `img` 忽略标记和链路上匹配的配置规则仍然有效。
- 在 Vite 写出文件前排除确认冗余的带哈希原图，并同步更新 manifest。保留仍被 HTML、CSS、脚本、动态分块或其他使用点引用的文件，以及原图回退、固定文件名和公开资源。
- 按显示宽度、原始尺寸和预期节省量筛选本地 PNG / JPEG。PNG 尝试无损重压，现代浏览器目标还可选择 WebP。JPEG 有损候选经过局部画质检查。同宽文件至少减少 8 KiB 且达到 10% 才替换。
- 默认从原生 `img` 的静态样式推导 `sizes`，按需生成 `srcset`。浏览器按视口与设备像素比选图，保留原尺寸候选。
- 保留已有 `picture`、`srcset`、`sizes`、加载策略、事件和尺寸。跳过无法确认的动态表达式、无法确定内容的属性展开、用途不明确的组件参数、远程资源、动画、不支持的色彩配置、需要 EXIF 旋转的图片和已识别的预载冲突。
- 带 RGB ICC 配置的 8 位 PNG 默认只做等宽无损优化。已确认方形容器及方形原图时，允许尝试缩小版。必须保留 ICC 原始字节，且颜色管理前后的可见像素和透明度均与同尺寸参考图一致。
- 仅适配纯客户端构建。已识别的水合、预渲染和冲突插件会关闭图片改写。自定义 SSR 请使用 `mode: 'audit'` 并避免在模板中使用忽略标记。库、服务端、监听构建及复杂预处理器不在首版改写范围内。

## 智能小图门槛

`assetTally()` 默认使用 `images.minBytes: 'auto'`，无需启动浏览器。

- 小于 8 KiB 直接跳过。64 KiB 及以上沿用常规优化策略。
- 中间区间根据静态样式和容器推导显示宽度，手机参考视口为 416px。自动缩图只尝试一档，通常为 2 倍。如果原图宽度至少是显示宽度的 5 倍，默认优先尝试 3 倍。例如，192px 原图用于 32px 头像时可生成 96px 候选。
- 自动缩图默认至少省 8 KiB 和 20%。无法可靠估算宽度或缩图空间不足时，只有预计收益够高才尝试同宽优化。实际节省量与画质检查均通过才写入产物。
- 显式设置 `widths` 可指定候选档位。需要固定门槛时使用 `assetTally({ images: { minBytes: 65536 } })` 恢复原默认策略，或用 `8192` 覆盖更多低倍屏场景。

用 `report: 'detailed'` 查看 `references[].threshold` 的判断依据、预计宽度和节省量。最终是否采用请看 `status`、`replacementBytes` 和 `variants`。实际选图和下载量可通过下方的浏览器验证确认。

## 自动响应式图片

例如，已有 CSS 让图片在窄屏占满视口，在 720px 起占一半。直接使用 `assetTally()`，构建时会尝试生成 `sizes="(min-width: 720px) 50vw, 100vw"`。图片本身无需加标记。确认样式控制高度且原来没有尺寸时，插件会补上原始宽高以提前预留空间。

| 布局来源 | 识别范围 |
| --- | --- |
| HTML、React、Vue | 静态行内样式、React 样式对象和 Vue 字面量绑定 |
| 项目 CSS | HTML 内嵌和链接样式、入口或当前模块直接导入的 CSS、Vue 单文件组件样式。支持简单选择器、`px`、`vw`、百分比、像素宽度上限和简单宽度媒体查询 |
| Tailwind | 已识别的工具类入口、静态宽度和明确声明的断点。JSX 还可识别部分由纵向切换成两列等宽的 `flex-1` 布局 |
| 父容器 | 嵌套宽度、像素上限、盒模型、左右内外边距、边框和列间距。支持 px 和 rem |
| 多列布局 | 等宽 Grid、最小宽度明确且不换行的等分 Flex、简单像素断点，以及部分静态 Tailwind 间距和列数工具类 |

例如，两列网格左右各留 16px，列间距 12px，每列可用宽度为 `calc(50vw - 22px)`。在 390px 的手机上，图片显示宽度为 173px，2 倍屏需要至少 346 个图像像素。插件根据已有样式生成 `sizes` 和候选文件，浏览器自行选图，无需额外脚本。

典型布局包括 `repeat(2, minmax(0, 1fr))` 和设置了 `min-width: 0` 的等分 `flex: 1` 子项。遇到动态子元素、跨列、换行、样式冲突或无法确认的宽度，插件会保留原有视口估计或仅做同宽优化。百分比估计假设容器不宽于视口。滚动画布和脚本控制的布局建议用规则指定 `sizes` 或禁用 `responsive`。

### 高 DPR 和构建预算

插件会在 368、416 和 430px 处分别推导可识别的容器宽度。3 倍屏优先使用覆盖多个手机宽度的同一档。对于符合条件的大型懒加载卡片，会尝试 1120w，可满足约 373 CSS px 的 3 倍显示。带悬停缩放的卡片会预留放大空间。超出候选范围或预算不足时，仍可能下载高清原图。

默认由浏览器通过 `sizes` 和 `srcset` 选图，无需读取设备信息或增加选图脚本。插件会根据可用宽度、原图分辨率和字节预算，选择是否增加 3 倍候选。对于复制到部署目录的较大卡片，优先复用合适的尺寸，并根据已编码文件的大小预判下一档是否值得生成。超出候选范围的设备仍可选择高清回退。

```ts
// 可选，在 vite.config.ts 限制每组缩图的成本
assetTally({
  images: {
    maxVariantPixels: 1_000_000,
    maxVariantBytes: 512 * 1024,
    maxPublicBytes: 'auto',
  },
})
```

`maxVariantPixels` 在编码前按候选宽高计算，`maxVariantBytes` 按实际编码结果检查。这两项都按单个图片处理方案生效，同一张图在不同布局或规则下可有多个方案。它们不限制整个站点的大小、原图解码或同宽替换。用详细报告的 `variantPixels`、`budgetSkips` 和 `highDprVariants` 查看参与处理的缩图像素、因预算跳过的档数及通过编码检查的高清候选方案数。缓存命中也计入方案像素。运行时 URL 表还会应用独立的 512 KiB 总上限，最终宽度以 `references[].widths` 为准。

Vite 会把 `public` 中的原图复制到产物目录。`maxPublicBytes` 限制每张这类图片在同一布局和规则下新增的同宽替换图与全部缩图的合计字节，不计原图，也不限制模块导入的图片。默认 `'auto'` 在 `balanced` 自动选档时以原图体积为限。为避免多档布局的双倍屏退回大图，启用高清响应式选图时可多用原图的 10%，最多 8 KiB。手动指定 `widths`、`sizes` 或选用 `lossless` 时不套用自动上限。

可设置非负整数字节数作为硬上限，手动指定的候选也受约束。设为 `0` 保留复制的原图，不衍生新文件。设为 `false` 关闭这一项限制。过小的上限可能增加移动端下载量。详细报告中的 `references[].publicBudget`、`publicBudgetSkips`、`adjustedWidths` 分别记录预算、因此跳过的文件次数和调整宽度的次数。`generatedImageBytes` 按实际生成的图片路径去重汇总，整站体积变化要和普通 Vite 的产物比较。

### 保留公共图片 URL

默认开启 `images.recompressPublic`。对已优化且由 Vite 复制的静态小图，AssetTally 可以无损重压输出目录中的 PNG，保留路径、格式、尺寸、像素和元数据。项目源文件不变。插件只处理 16–512 KiB、不超过 262,144 像素的非交错 8 位 RGB 或 RGBA 图片，每次构建最多检查 32 张。至少节省 1 KiB 和 3% 才采用结果。

动画、含内容凭证或未知数据块的图片、运行时 JSON 引用以及明确跳过的图片保留原文件。需要精确文件哈希、外部签名或按字节校验时，在 `vite.config.ts` 里使用 `assetTally({ images: { recompressPublic: false } })`。禁用 `prune` 或 `compress`、将 `maxPublicBytes` 设为 0 也会关闭这项处理。报告中的 `publicCopies`、`publicBytesSaved`、`publicCacheHits` 分别记录重压路径与前后大小、节省字节和缓存命中次数。

### 解码与任务调度

无 ICC 的 PNG 支持多个宽度共享一次解码。常规上限为 300 万像素，部分自动选档的公共封面图上限为 450 万像素。同时最多执行三个处理方案，其中大型解码最多两个。缓存完全命中时跳过解码。报告中的 `peakPlans`、`lightPlans`、`sharedDecodes` 和 `decodeReuses` 分别记录并发峰值、轻量任务、共享解码和复用次数。

每个编码器为共享 PNG 像素最多预留 24 MiB。空间不足时，Sharp 按宽度从原图直接缩放。符合条件的大图会逐像素检查透明度，整张图完全不透明时才移除冗余透明通道。`peakSharedBytes` 记录预留峰值，`streamedDecodes` 统计因预算不足改用直接缩放的方案，`opaqueDecodes` 统计移除冗余通道的次数。

可用 CPU 至少为 4 个时，中等尺寸 PNG 卡片可以使用第三个并行名额。单张图的解码像素须能放入共享预算的三分之一，每个输出不超过 72 万像素。大封面保留原有并发限制。`mediumCards` 记录满足条件的方案数，包含缓存命中。

编码与校验共用 2,000 万像素的估算预算，超大候选单独执行。`peakSurfacePixels` 和 `surfaceWaits` 记录估算峰值与排队次数。整个进程的内存还包括 Sharp 内部缓冲区、Vite 和框架编译器。带 ICC 的原图生成不超过 100 万像素的 WebP 缩图时，编码和显示校验共用带配置的无损缩放结果，另行核对 ICC 和关闭色彩管理后的像素。

默认最多增加三档，绝不放大。自动选档时，每档相对同宽回退至少减少 1 KiB 和 10%，新增总量不超过同宽回退体积和 1 MiB 中较小值。PNG 与同尺寸缩放参考图逐像素核对可见颜色和透明度。不同宽度仍可能增加部署体积。用 `report: 'detailed'` 查看 `layouts.inferred`、`layouts.applied` 和各引用的 `layout`、`sizes`、`variants`。容器影响推导结果时，`layout.geometry` 会记录布局类型和手机宽度估计。

已设置 `loading="lazy"`、`w-full object-cover` 且没有高度或裁切约束的 Tailwind 图片，可使用 `sizes="auto, 100vw"`。支持的浏览器按实际布局选图，其余按视口宽度选择。默认最多生成两档，`public` 内的原图用作高清回退。检测到区块重排、隐式网格列或对齐冲突时，插件会放弃相应的延迟加载或精确列宽推导。

对于没有固定高度、使用 `w-full max-h-80 object-cover` 这类样式的非懒加载卡片，还会考虑最大高度和最高 1.1 倍的悬停缩放。可识别 React 直接挂载节点上的简单 Tailwind v4 分数宽度。对于静态列表，当调用方及内部容器的水平内边距都能确认时，还会扣除相应间距。上述两类卡片满足条件时会复用 `public` 高清原图。默认优先编码 WebP，PNG 保留无损像素验证。原图达到 512 KiB 时，两个基础候选合计最多为原图的三分之一，且不超过 512 KiB。空间不足时可能只保留高清档。

对于能确定水平间距的大型非懒加载封面，插件会评估 360、390、393、412、430px 五种三倍屏宽度。小屏每次至少节省 8 KiB，且按五档等权估算，12 次访问的节省量能覆盖额外文件时，才会增加小屏候选。编码后按实际大小复核。额外文件不超过 416 KiB 和原图的 10%，包含它的整组候选不超过原图的 20% 和 1 MiB。`maxVariants`、`maxVariantPixels`、`maxVariantBytes` 始终生效。`compactVariants`、`compactSkips` 分别统计增加和跳过的小屏候选。可显式设置 `widths` 或 `sizes` 自定义选档。

带 ICC 配置的 JPEG 封面增加中间档位时，还要求五档屏幕的平均下载节省量达到 8 KiB。如果 `minSavingsBytes` 更高则取该值。`marginalSkips` 记录编码前因预期收益不足而跳过的候选数。低档和高 DPR 档的预算、画质校验保持不变。减少候选后，部分小屏会下载高一档的图片。

静态列表按原始顺序写入属性。面对混合图片列表，插件允许有高度限制的公共封面提前读取元数据。确认解码尺寸和候选满足限制后，小图可以利用第三个处理位置。空闲队列最多等待 2 ms，合并最多 6 个自动封面任务，优先启动其中最多两张大 PNG。已开始的任务不受影响。对于每像素字节数较高、预计难以放下两档的 PNG，插件先测量第一档体积，再决定是否编码下一档。

### CSS 背景图

独立 CSS、HTML 的 `<style>` 和 Vue 的普通或 scoped 样式都支持单张本地图叠加静态渐变。可直接使用现有的 `background` 简写和后续的 `background-size`。收益足够时，插件在原规则旁追加移动端媒体查询，保留图层顺序和桌面回退，无需运行时脚本。

```css
.hero {
  max-height: 320px;
  background: linear-gradient(#0003, #0009), url("./banner.jpg") no-repeat center center;
  background-size: cover;
}
```

- HTML 的静态 `style="background-image: url('./banner.jpg')"` 仅做同尺寸替换。可在元素上用 `no-assettally` 跳过。JSX 样式对象、Vue 动态绑定不在此范围内。

- `no-repeat` 配合 `contain`、`100% auto`，或以像素声明 `height` / `max-height` 的 `cover`，可为宽度不超过 480px、DPR 不超过 2 的设备生成缩小版。`cover` 同时考虑容器宽高和原图比例。内容决定高度时保留原尺寸。
- 居中、不重复、保持自然尺寸的 PNG，在可判断宽度的容器中可裁掉手机端不可见的左右两侧。保留像素密度和中心对齐。背景候选要求原图至少 64 KiB，使用独立媒体条件，不受标签的 `sizes` 和 `widths` 配置影响。
- 对多张位图、动态渐变、精灵图、已有 `image-set()`、选择器冲突或动态布局采取保守处理。跨样式表覆盖和脚本动态调整无法完整推导，横向滚动或超宽容器可使用 `rules` 禁用对应资源的 `responsive`。

未指定 `quality` 时，部分高密度 JPEG 背景会先用中心小块预测 WebP 质量。最终仍校验整图像素和实际节省量。设置 `images.quality` 或匹配到规则中的 `quality` 即固定质量。`strategy: 'lossless'` 不启用此预测。

详细报告中，`skippedPrepass` 说明为何跳过组件预分析，`predictedSkips` 统计省去的编码决策，`photoProbes` 统计小块试编码，`references[].webpQuality` 给出自动选择并采用的同尺寸质量。`encoded` 只统计完整候选的编码次数。

### 首屏图片、入口脚本与字体

单 HTML 入口下，插件会从明显的 Hero、Masthead 或 Banner 标记中选择唯一的首屏候选。预加载使用最终产物 URL。响应式标签复用 `imagesrcset` 和 `imagesizes`，响应式背景使用互斥的 `media` 条件。共享背景的最终文件不一致、已有图片预加载、显式加载策略、条件渲染或候选冲突时跳过。识别到路由时避免全局预加载路由组件的图片，部分 Vue Hero 组件在挂载时设置 `fetchpriority="high"`。

当 Vue Router 首页的首个 Hero 可静态识别，且组件只在图片加载后才将它显示出来时，插件可在入口模块执行时发起原生图片预加载。仅在当前路径匹配部署根路径、没有 URL 哈希且未开启省流量模式时触发。预加载使用构建后的 URL，实际挂载的图片设置 `decoding="async"`。仅处理不超过 32 KiB、262,144 像素、无响应式候选和显式加载策略的单张替换图。详细报告以 `route-decode` 标记。设置 `images.coordinateEntry: false` 可关闭入口协调。纯 HTML 不会增加运行时脚本。

对结构明确的 React 和 Vue 单页，插件会优先加载入口模块，在挂载时给主图设置高优先级。这要求单个同步挂载的应用、靠前的 Hero 或 Masthead 和可追踪的静态区块顺序。跳过主图之后紧邻的两个区块，再检查后面两个区块。每个区块至多为一张原图 ≥ 128 KiB、已有响应式候选且能预留尺寸的图片添加 `loading="lazy"`。浏览器决定实际下载时机。路由页或结构不明时跳过这项协调。

插件根据 HTML 或同步加载的 App、Hero 等组件中的静态文字，以及最终 CSS 的简单选择器和字重，预加载至多一个本地 WOFF2 文件。优先选择正文常规字重，默认上限 32 KiB。已有字体预加载、远程字体、图标字体、分段字库、动态样式及无法确认的候选会跳过。仅添加带 `crossorigin` 的链接，保留字体和 `font-display`。

字体响应带有 `Vary: Origin` 时，WebKit 可能分别下载预加载和 CSS 请求的字体。如果 `preview.headers` 或随站点部署的 `_headers` 声明了 `Vary: Origin` 或 `Vary: *`，插件会跳过自动字体预加载，详细报告记录 `fontSkipped: 'vary-origin'`。已有标签保持原样。

CDN、反向代理或 `vite preview` 的 CORS 中间件可能只在请求时添加这个头。构建时无法探测这类响应，确认后在 `vite.config.ts` 使用 `assetTally({ fonts: { varyOrigin: true } })`。插件对 `_headers` 采用全站判断。如果规则仅用于 API，且字体不受影响，可设 `varyOrigin: false`。

原生 HTML 的首屏和后续区块共用同一张背景时，只有最终 URL 唯一、主视觉之后至少隔了两个内容区块，且评价或团队区块有两张以上可安全延迟的方形头像，才会协调加载。CSS 之后添加首图预加载，头像保留或补齐尺寸并设置 `loading="lazy"`。这可以减少首屏下载，滚动到底仍会加载头像。

开启 `images.deferSections` 后，插件会识别首屏主视觉之后、至少隔了一个区块的作品、团队和画廊图片，以及 React、Vue 中类似 `Hero → Features → Highlights` 的静态组件顺序。确认能预留尺寸后才添加原生懒加载，同一文件在隐藏弹窗中的副本也可一起延迟。大幅本地 SVG 需要明确的宽高和匹配的 viewBox，内容与 URL 保持不变。已有加载设置、条件图片或 `no-assettally` 时跳过。

### 入口样式

普通客户端构建默认 `inlineCss: 'auto'`。仅当单个 HTML 入口引用一份独占的、带内容哈希的 Vite 样式表时，插件才考虑原位内联整份 CSS。浏览器可少发一次阻塞请求，构建目录也不会多留一份相同的样式。图片与字体 URL 保持原样。

- 纯 HTML 的 gzip 估算范围为 12–32 KiB。入口模块在样式前声明时，上限为 64 KiB。原始 CSS 最多 384 KiB。
- 对于 gzip 估算在 1.5 KiB 至 12 KiB 之间的小样式，只有单个入口脚本直接依赖它、没有嵌套 `@import`、其他静态模块或竞争的关键请求，且 HTML 原始字节与 CSS 的 gzip 估算之和不超过 14 KiB 时，才考虑内联。可在 `renderBlocking.entryDependency` 查看依赖关系。这个预算用于估算首次访问，实际网络与重复访问的缓存收益会有差异。
- 对较大的样式，自动模式按三档网络估算传输成本。后续单张高优先级图片、普通急加载图片、正文里的延迟执行脚本、入口静态分块、达到 384 KiB 的入口脚本或达到 16 KiB 的前置 HTML，都可能把预算降至 30,000 字节。后续预加载或头部脚本会把预算降至 15,000 字节。三个及以上紧急请求均分 30,000 字节。若样式后有紧急请求，还会扣除样式前 HTML 超出 14 KiB 的部分。
- 只有插件自己生成、紧邻样式且位于视口声明之后的图片预加载才可能前移。可在 `renderBlocking.styleDecision` 查看决策、有效预算和请求数，`estimates` 给出各档网络的 CSS 传输时间估算和对照预算。所有访客共用同一份构建结果，无需浏览器运行检测脚本。
- 内联小样式时，插件也会判断浏览器能否更早发现入口脚本。对于至少 384 KiB 的单个本地入口，若从视口声明到脚本之间的 HTML 经 gzip 估算仍有至少 1.5 KiB，且加入提示后仍在 14 KiB 预算内，插件可在视口声明后插入 `modulepreload`。脚本位置保持不变，已有加载策略和 Vite 的 `modulePreload: false` 优先。详细报告的 `renderBlocking.entryDiscovery` 记录判断结果。设置 `images.coordinateEntry: false` 可以关闭入口协调。
- `inlineCss: true` 跳过收益预判及最低体积门槛，仍执行原始上限和兼容性检查。`inlineCss: false` 单独关闭。详细报告的 `renderBlocking.inlinedStyle` 记录文件名、原始字节数、gzip 估算和估算缓存命中情况。
- 多入口、共享样式、相对资源路径、显式 `include` 或 `exclude`、构建清单、源码映射及可识别的 CSP 配置会跳过。设置 `renderBlocking: false` 可关闭整组优化。

**部署前请检查响应头**。构建无法推断 CDN 动态下发的 CSP。如果线上禁止内联样式、脚本依赖原有 `<link>`，或希望浏览器跨访问缓存独立 CSS，请设置 `assetTally({ inlineCss: false })`。

### 首屏渲染阻塞

默认检查入口和挂载阶段的本地 JSON 读取。连续 2–6 个独立的 `const x = await fetch(...)` 可以并行发出。仅处理同一站点 `public` 目录中可确认的静态文件，每个最多 32 KiB，合计最多 64 KiB。支持绝对路径、`import.meta.env.BASE_URL + 'data/a.json'` 和可追溯到默认 GET 请求的部分 `loadJSON` 封装。

处理后保留各变量对应的结果和按声明顺序遇到的第一个错误。后续请求会提前发出，即使首个请求失败也会执行。这组固定读取不接受请求选项、动态路径或依赖前一个结果的调用。如果站点用静态路径提供动态接口、自定义了全局 `fetch`，或请求顺序会影响 Cookie，请通过 `exclude` 排除模块或设置 `renderBlocking: false`。

**清单驱动的区块**也能分批加载。例如，入口先读取 `/list.json`，再用 `for (const item of list.parts)` 执行 `item.data = await (await fetch(item.jsonPath)).json()`。插件核对本地清单和文件，默认每批最多 4 个，按原顺序写入。每批内的其他请求可能在报错前就已发出。支持部分 `loadJSON` 封装和逐项空对象回退。

清单上限 32 KiB，包含 2–16 个互不重复的本地 JSON 路径，每项最多 48 KiB，合计最多 256 KiB。含额外副作用的循环保持原样。运行时路径、数量或顺序不符时，仍执行原循环。用 `assetTally({ manifestConcurrency: 1 })` 单独关闭分批加载。详细报告的 `renderBlocking.manifestReads` 列出清单、区块路径、字节数和并发上限。

若加载界面明确等待徽标，且同一小型本地 SVG 也声明为 favicon，插件可以提前请求该图片。该项还受 `images.priority` 控制。不会给无脚本 HTML 添加脚本，也不会重写全局 `fetch`。用 `report: 'detailed'` 查看 `renderBlocking.parallelReads` 和 `renderBlocking.loadingLogo`。

### 布局稳定性

对于固定全屏、居中显示的 Canvas 背景，插件会核对元素 ID，以及脚本是否连续用 `window.innerWidth` 和 `window.innerHeight` 设置画布像素尺寸。仅在 Canvas 为唯一子元素且没有宽、高或内联样式属性时，使用 CSS 预留初始宽度。应用接管尺寸后该规则自动失效，绘制和缩放逻辑保持不变。

构建时默认检查全屏固定加载遮罩。对于明确的退出类和单一 `top` 过渡，插件将位移换算为 `translateY`，保留起点、时长和缓动。支持普通 CSS、HTML 内联样式表以及能确认同一根元素绑定的 Vue scoped CSS 或 SCSS。已有变换、关键帧或定位冲突时跳过。依赖 `transitionend.propertyName === 'top'`、运行时读写位置或有固定定位子元素时，建议用 `exclude` 排除对应样式文件或设置 `layoutStability: false`。不注入运行时代码。

用 `report: 'detailed'` 查看 `reservedCanvases`、`sectionHints`、`stabilizedOverlays`、`entryBoosted`、`deferredImages`、`criticalFont`、`priorityImages`、`responsiveBackgrounds` 和逐条引用。静态分析无法确认实际首屏边界或 LCP 元素。建议在手机上比较 FCP、LCP、CLS 和滚动前后的下载量，尤其是 CSS 会重排区块时。

### 跨组件图片

沿用现有的组件接口即可。构建时，插件从入口的静态导入和字面量动态导入追踪本地组件，读取最终图片的样式和可判定的容器宽度。Vue 方形头像还支持部分 `aspect-ratio`、媒体查询和外层插槽组件声明的 CSS 变量。项目已有 Sass 时可复用 Vite 的 SCSS 预处理配置。

对于同一组件的多个调用，只有命中规则且生成更小候选的调用才传入额外的选图参数。浏览器负责选择图片。框架产物会多出少量属性和资源 URL，纯 HTML 不增加脚本。

动态数据、复杂选择器和无法确定用途的参数可能无法推导。仅需要同宽替换时可设 `images: { componentResponsive: false }`。如果其他前置插件会重写同一组件，请将 AssetTally 放在它们之前。普通构建不需要额外命令。

### 列表和卡片中的图片

只需在 Vite 配置中启用插件。以下是能自动识别的现有写法，图片可来自本地 PNG / JPEG 导入或以 `/` 开头的公开资源路径。

| 场景 | 已有代码示例 |
| --- | --- |
| React | `cards.map(({image}) => <img src={image} />)` |
| Vue | `<Thumb v-for="card in cards" :image="card.image" />` |
| 对象遍历 | `Object.entries(cards).map(([id, item]) => <img key={id} src={item.IMAGE} />)` |
| Vue 对象遍历 | `<img v-for="(card, id) in cards" :key="id" :src="card.image" />` |
| 静态对象 | `<img src={page.hero.cover} />` |
| 整条记录传参 | `<Card item={card} />`，组件内使用 `<img src={item.image} />` |

支持最多 128 项的字面量数组或对象、`Object.entries`、`Object.values`、嵌套解构、固定索引，以及从 React 导入的 `useState` 和从 Vue 导入的 `ref`、`shallowRef`、`reactive` 的静态初始值。还可识别简单的 React `memo` 封装，以及只有一个图片字段、结构明确的单次记录展开。遇到嵌套循环、任意函数返回值、属性冲突或无法确认用途的封装，会保留原有行为。

也可以把集合整体传给直接导入的本地组件，如 `<Grid data={DB.projects} />`。插件会追踪默认导出的 React 函数组件或 Vue `<script setup>` 中直接遍历该参数的图片。依赖 `dataSources` 和 `componentResponsive`，两者默认开启。

框架组件编译后会增加少量按当前 URL 选取候选的代码。列表重排仍能匹配，未知值原样传递，原始记录保持不变。无需浏览器扫描或新增运行时依赖，纯 HTML 沿用原来的静态处理。

开启 `report: 'detailed'` 后查看 `dataImages.traced`、`optimized`、`responsive` 和每条引用的 `dataSource`。同一渲染位置按来源 URL 去重。`imageAssets.identified`、`optimized`、`responsive` 按整个项目的源文件路径去重。已识别的图片仍须满足 `images.minBytes`、画质和节省量条件。

### 运行时加载的本地 JSON

当应用使用 `fetch(import.meta.env.BASE_URL + 'data/cards.json')` 等固定路径读取 `public` 下的 JSON 时，插件会查找 `image`、`src`、`avatar` 等字段中的 PNG 和 JPEG，也会跟踪 `jsonPath` 等本地链接。支持 React 的 `<img src={row.image} />`、Vue `<script setup>` 的 `:src` 和原生 ES 模块中为新建图片设置的 `img.src`。

构建时生成候选，运行时按最终 URL 精确匹配。能从 CSS、静态行内样式或原生脚本在设置 `src` 前写入的固定 `img.width` 推导显示宽度时，浏览器会通过 `srcset` 和 `sizes` 选图。也可以用 `images.sizes` 和 `images.widths` 指定候选。缺少可靠宽度时仅尝试同尺寸优化。

当 JSON 通过 `component` 指定 React 组件，且该组件为 `items` 中的图片声明了明确的方形头像样式时，插件可以为隐藏预加载和展示组件复用相同候选。同一选择器在有序的 `max-width` 断点中用像素值逐级缩小 CSS 变量时，按断点生成 `sizes`。条件不明确时采用已知的最大边长。

原图和 JSON 保留，部署体积可能增加。若部署后会在同一 URL 更新图片，请重新构建或关闭 `images.runtimeSources`。远程地址、带参数的地址、未知值和已有 `srcset` 的图片保持原样。可在标签上使用 `no-assettally` 跳过。仅适用于单 HTML 入口、站内绝对路径 `base` 和启用 `public` 复制的项目。每次最多读取 32 份 JSON、识别 64 张图。

详细报告中的 `runtimeImages` 统计文件、绑定位置、候选图和已优化的源图。生成响应式候选时，`runtimeImages.responsive` 记录对应的源图数。候选数包含尚未渲染的内容，实际下载请用浏览器验证。

## 按项目或组件配置

下面的规则保护品牌图，为卡片设置布局宽度，并保留文章配图的原格式。

```ts
assetTally({
  report: 'detailed',
  exclude: ['public/brand/**'],
  images: { quality: 88, maxVariants: 3 },
  rules: [
    {
      name: 'cards',
      match: { importer: 'src/**/Card.{tsx,vue}', kind: 'img' },
      widths: [320, 640, 960],
      sizes: '(max-width: 640px) 100vw, 320px',
    },
    {
      name: 'editorial',
      match: { asset: 'src/articles/**' },
      ignore: ['webp'],
    },
  ],
})
```

| 选项 | 用途 |
| --- | --- |
| `ssg` | 默认 `'auto'`，用 `'external'` 在外部渲染前保护客户端 |
| `mode` | 默认 `'optimize'`，`'audit'` 只统计 |
| `images` | 设为 `false` 停用图片优化。`elements`、`backgrounds`、`public` 分别控制标签、CSS 背景和 public 来源 |
| `images.dataSources` | 默认开启。关闭后跳过列表、对象属性分析及复用字段的选图信息传递 |
| `images.runtimeSources` | 默认开启。设为 `false` 关闭本地 JSON 图片匹配。依赖 `dataSources`、`elements` 和 `public` |
| `images.runtimeResponsive` | 默认开启。设为 `false` 仅关闭运行时图片的响应式选图。受 `runtimeSources`、`responsive` 和画质策略控制 |
| `images.components` | 默认开启，设为 `false` 可单独关闭跨组件识别 |
| `images.componentResponsive` | 默认开启。关闭后，组件传参保留同宽优化，直接引用的图片仍可生成响应式候选 |
| `images.recompressPublic` | 默认开启。无损重压符合条件的公共 PNG 副本，原 URL 保持可用 |
| `images.prune` | 默认开启。如果外部系统直接按原图键读取 Vite manifest，可设为 `false` 保留 Vite 原有输出 |
| `images.compress / webp / responsive` | 独立控制同格式同尺寸重压、WebP 择优、响应式变体，默认均开启 |
| `images.strategy` | 默认 `'balanced'`。`'lossless'` 要求解码 RGBA 完全一致并禁用缩放，仍可选无损 WebP |
| `images.backgroundResponsive` | 默认 `true`。关闭后背景只做同宽优化。关闭 `responsive` 也会禁用背景候选 |
| `images.priority` | 默认 `true`。设为 `false` 停用图片优先级提示、预加载和关联的延迟加载 |
| `images.deferSections` | 默认 `true`，依赖 `images.priority`。控制后续区块与隐藏弹窗图片的延迟加载 |
| `inlineCss` | 默认 `'auto'`。可选 `true` 或 `false`，控制单入口和静态页面样式内联 |
| `manifestConcurrency` | 默认 `4`，可选 `1`–`4`。仅控制清单读取后的区块请求，受 `renderBlocking` 总开关控制 |
| `renderBlocking` | 默认 `true`。控制启动阶段的小型 JSON 并行读取与加载界面徽标预加载 |
| `layoutStability` | 默认 `true`。设为 `false` 关闭遮罩过渡和 Canvas 占位优化。审计模式不改写样式 |
| `images.coordinateEntry` | 默认 `true`。设为 `false` 只关闭入口协调和关联的延迟加载。关闭 `images.priority` 也会关闭它 |
| `fonts` | 默认 `{ preload: true, maxBytes: 32768 }`。用 `fonts: false` 关闭预加载。与 `images` 和 `analyze.fonts` 独立 |
| `images.autoSizes` | 默认 `true`。设为 `false` 关闭自动推导，仍可显式配置 `sizes`。单设 `widths` 只改变候选档位 |
| `images.containerSizes` | 默认 `true`。设为 `false` 跳过父容器间距和多列推导，保留基础 `autoSizes` |
| `images.highDpr` | 默认开启。设为 `false` 使用原来的自动选档策略。显式 `widths` 或 `sizes` 优先 |
| `images.maxVariantPixels` | 每组缩图的总像素上限，默认不额外限制，设为 0 关闭缩图 |
| `images.maxVariantBytes` | 每次选图的新增候选文件合计上限，单位为字节，默认 1 MiB。设为 0 不增加缩小版。预算不包含原图或同宽替换文件 |
| `images.maxPublicBytes` | 每个复制的公共图片方案新增的同宽和缩图文件总字节。默认 `'auto'`，支持非负整数或 `false` |
| `images.quality / widths / sizes / maxVariants` | 有损编码质量 1–100、候选像素宽度、布局声明和新增档数上限 1–6 |
| `images.minBytes / minSavingsBytes / minSavingsPercent` | 默认 `'auto'`、8192、10。节省量限制用于同宽替换和智能门槛下的小图候选 |
| `include / exclude` | 按解析后的源文件匹配相对项目根目录的 glob，包含 `public/` 前缀。排除优先 |
| `rules` | 按 `asset`、`importer`、`kind` 组合匹配。`kind` 可为 `img` 或 `background`。`ignore: true` 完全保护，方法数组仅禁止所列操作 |
| `analyze` | `fonts`、`css`、`js` 控制专项统计，默认均开启 |
| `report / cache` | 默认 `'summary'` 和持久缓存。`'detailed'` 输出 JSON，`false` 关闭常规报告。`cache: false` 仅使用临时文件 |
| `verify` | 默认关闭。可设为 `true` 或配置验证选项 |

同一规则的条件必须同时满足。路径数组命中任一项即可。按声明顺序累计禁用项，`quality`、`widths`、`sizes` 按字段使用最后一个匹配值。全局禁用、排除和无损约束不能被放宽。

### 可选的页面例外

```html
<img src="/hero.png" alt="首页" />
<img src="/hero.png" alt="原图" no-assettally />
<img src="/gallery.png" alt="画廊" no-assettally="webp responsive" />
```

三种模板的原生 `img` 都支持。只影响当前引用。兼容拼写 `no-assettaiiy`。无值、空字符串或 `all` 表示完全跳过。可用空格组合 `compress`、`webp` 和 `responsive`。未知值会警告并保护该引用。显式动态标记会报错，请改用配置规则。标记在开发、生产和只统计模式都会被消费。移除插件时也应移除可选标记。

## 查看效果

`report: 'detailed'` 写入项目根目录的 `.assettally/build.json`，记录引用位置、规则、跳过原因、文件体积、变体、保留的 public 原件、重复字体、入口依赖和缓存命中。可将 `.assettally/` 加入本地忽略列表。

在 `impact` 中分别查看文件变化和构建成本。

- `netImageBytes` 按生成文件路径去重，再扣除 `prunedBytes` 和 `publicBytesSaved`。内联图片、HTML、JS 和 CSS 的变化均不计入。整站部署体积应比较两份产物目录。 磁盘统计取自 Vite 的 writeBundle 阶段，其他插件后续写入的文件可能改变目录总大小。
- `cost` 记录构建窗口、至少一项跟踪任务运行的时间、耗时最长的阶段、编码和缓存命中次数。各阶段含等待且可能重叠。要测插件额外开销，请交替运行普通 Vite 和启用插件的构建，分别比较冷、热构建中位数。
- `runtime.sassHits` 和 `runtime.sassProbes` 记录缩略图布局的复用和额外编译次数。查阅 `timings.stages` 下的 `runtimeCatalog`、`runtimeLayouts`、`runtimeSass`，了解 JSON 资源发现、布局分析和 Sass 编译耗时。未执行的阶段不出现。每次构建都重新检查本地 JSON，复用布局前校验 Sass 依赖和编译配置，应用样式仍由 Vite 编译。

默认摘要只统计产物体积，省去详细报告所需的逐文件内容哈希和依赖图分析。结构简单、挂载节点为空的 Vite 页面可走快速解析路径，其他页面使用完整 HTML 解析器。两种报告模式采用相同的优化策略。

轻量构建中，只有静态远程图片的 JSX 可跳过导入分析，简单 Vue 模板可直接使用模板解析器。本地图片和动态来源仍会执行相应的资源检查。组件属性同时用于其他逻辑、需要保留原地址时，插件按原图体积计算候选预算，跳过不会使用的等宽替换图。

报告的 `buildTier` 显示本次分析范围。插件会在每次构建时重新判断，无需新增配置。

- `light` 跳过跨组件预扫描。`skippedPrepass` 区分没有 PNG/JPEG、全部低于门槛、仅有顶层大图且未发现使用位置。正常转换仍会处理页面标记与原生图片。 插件每批最多并行读取 8 个目录，遇到可处理的本地图片或运行时绑定时才读取模块布局样式。`fastModules` 统计可以跳过 `script setup` 属性转发分析的 Vue 模块数。
- `direct` 直接处理模块。例如，较大的 Vue 项目只有公共目录大图，扫描能排除跨组件图片和运行时 JSON 时，可省掉完整依赖图遍历。若只有一个可预处理的首图组件，会沿静态或字面量动态导入反查入口。只有 Vite 确认路径后才提前编码，未确认的图片留到正常转换时处理。重复构建可跳过同一模板的预编码准备，实际转换仍会检查图片内容。
- `graph` 追踪模块、图片参数和数据依赖。遇到符号链接、扫描超出预算或证据不足时保留完整分析。`disabled` 表示本次构建未启用优化。

对于可推导布局的公共目录 PNG，自动模式会根据首档实测字节和剩余预算跳过预期装不下的大尺寸候选。`skippedVariants` 记录这类跳过次数。首档和同宽回退仍需通过画质校验，显式 `widths` 和 `sizes` 不使用这个预判。

React 和 Vue 会复用已确认没有图片传递任务的模块分析结果。组件布局推导和图片处理可与无关模块并行。调用方和转发图片的组件等待对应任务完成后再转换。只含模板的 Vue 首屏组件最多提前处理一张符合条件的公共目录图片，实际转换仍会重新核对输入、布局和规则。详细报告的 `moduleAnalysisSkips`、`concurrentPlans` 和 `earlyImages` 分别记录跳过分析的模块数、排入并行处理的跨组件任务数和提前处理的图片数。

兼容的 macOS 和 Linux 预编译 Sharp 安装可在完整命中时跳过原生编码器加载。`codecCacheHit` 表示复用了相同安装的版本信息，`codecLoaded` 表示本次调用了 Sharp。缓存文件仍逐项校验，缺失或损坏时重新编码。不支持的安装方式按原流程加载 Sharp。

默认缓存位于 Vite 的 `cacheDir/assettally`。已有有效索引时，大于 512 KiB 的原图分块校验，只有缺少分析信息或需要编码时才整张读取。`streamedSources` 记录分块校验的原图数。分析索引最多 1,024 条、2 MiB。图片构建通常每小时最多清理一次，移除 30 天前生成且本次未使用的缓存，以及残留的临时文件。超过 256 MiB 时优先回收旧文件。当前命中和最近一小时写入的文件受保护，实际占用可能暂时超出预算。

React 和 Vue 原生图片的分析结果按源码内容、语法和分析模式复用。`moduleAnalysisSkips` 包含确认没有集合或对象绑定任务而跳过的次数。已发现绑定但尚未找到匹配图片时，仍会重新检查，以便识别导入数据或公共文件的独立变化。

每次构建都会检查输入内容，重新解析导入目标、布局和规则。`analysisCacheHits` 汇总复用的图片元数据、试编码判断、模块导入关系和样式分析。`vueCacheHits` 记录复用 Vue 导入关系的文件数，`vueEmptyComponents` 记录无需再次检查图片参数的组件数。`scssCacheHits` 只计算可核对编译器、选项和静态依赖内容的布局分析，每次构建只分析一次共用的 Sass 依赖。伪元素的 `content` 仅含空字符串或空白时可复用布局分析，含实际文案时仍跳过缓存。页面样式仍由 Vite 编译。索引损坏时重新分析。`cache: false` 关闭持久分析缓存和编码缓存。

Vue 项目中，多个样式块可以共享同一个根路径 SCSS 导入。每次构建都会重新核对主题、编译器和传递依赖。只有导入结果为空白或注释时才复用。`sharedThemes` 记录简单复用次数，`verifiedThemes` 记录提前验证的次数。

对包含至少 8 个 SCSS 组件的依赖图，插件还会尝试合并同时到达、引用同一主题的独立规则。每批 3–64 个样式块，支持部分变量和混入。插件只在本次构建内拆分和检查编译结果，Vite 继续处理各组件的样式和作用域。选择器扩展、全局写入、自定义导入器、源码映射或无法验证的结果将沿用原有编译流程。设置 `cache: false` 可关闭这两项优化。详细报告中的 `themeBatches` 和 `batchedStyles` 分别统计成功批次和复用的样式块数。

插件会根据项目内容调整分析范围。预检已排除图片透传的模块如果没有其他待处理的图片或样式，可以提前结束分析。React 列表的组件追踪可以和其他模块分析并行，同一图片组件的布局只在本次构建内复用。详细报告用 `bypassedModules`、`scheduledCollections` 和 `sharedLayouts` 分别记录提前结束分析的模块数、并行调度的列表调用模块数和布局复用次数。

在路由应用中，`routedSkips` 统计预检后可直接跳过的模块。缓存按当前内容核验，前置插件改写的代码仍会重新检查。

启用缓存、至少有 4 个可用逻辑处理器且内存充足时，以下冷构建可在首次图片请求前启动一个编码工作线程。

- React 组件透传场景中，`map` 引用了至少 4 个不同的 PNG 或 JPEG 路径，且至少一张通过响应式布局和策略检查的图片达到 256 KiB。
- React 列表直接渲染 `<img>` 时，若能确定 Tailwind 封面布局和父容器间距，可提前处理 4 张至少 1 MiB 的公共目录图片，其中至少 2 张是达到 2 MiB 的 PNG。`earlyCovers` 记录提前调度数。正式转换会重新核对文件、布局和规则。
- Vue 依赖图有至少 8 个包含 SCSS 的组件和至少 8 个待处理的图片任务。

轻量分析 Vue 组件时，插件会检查组件所在项目已经加载的模板和单文件组件编译器。两者版本都与插件依赖一致时才复用。未加载或版本不匹配时使用插件自己的依赖，各项目独立判断。

编码器初始化时，若 Node 报告可用内存低于 512 MiB，或进程内存上限不超过 1 GiB，插件会关闭新工作线程和封面预处理，将并发方案上限减至 2 个，其中最多 1 个大型任务。共享 PNG 缓冲区和像素预算分别减至 12 MiB 和 1,000 万像素。详见 `limitedMemory`。预算约束插件排队行为，进程实际内存还受框架和原生库影响。

每张未命中缓存的候选图都会按压缩文件大小、原图通道数、目标尺寸和色彩配置校验估算内存。队列同时检查像素和字节预算，超预算的单张图可独占执行。字节预算范围为 16–96 MiB，低内存模式上限为 48 MiB。较小的卡片图在低内存模式下也可以并行处理。

每次准备解码或唤醒排队任务时，插件都会检查进程常驻内存（RSS）和当前可用内存。内存压力上升时会收紧后续任务的预算，压力缓解后逐步恢复。已经运行的任务会继续执行。缓存命中无需采样。

在常规环境中，如果构建途中的可用内存突然下降，调度器允许小任务在安全余量内并行。额外并行时，解码总预算最多 64 MiB，最多使用可用内存的三分之一，保留至少 128 MiB，并且不会放宽已知的进程限额约束。低内存启动时继续使用保守策略。

在详细报告中，`decodeBudgetBytes` 和 `minDecodeBudgetBytes` 表示初始预算和反馈策略给出的最低参考值。实际准入下限见 `memory.minAdmissionBytes`。`memory.overlaps` 统计超过参考值后允许并行的次数，`memory.surfaceWaitMs` 累计等待解码资源的毫秒数。`peakDecodeBytes` 是并行任务的估算峰值。`memorySamples`、`feedbackWaits`、`decodeWaits`、`oversizedDecodes` 分别统计调度采样、收紧后额外等待、字节不足等待和超过初始预算的次数。

`peakSampledRss` 是调度时采到的进程 RSS 峰值。`memory.atPeak` 单独记录解码前后采样中 RSS 最高时的快照，包含当前线程的 JS 堆、外部内存、ArrayBuffer、Sharp 缓存读数和解码预算占用。ArrayBuffer 已包含在外部内存中。Sharp 缓存只覆盖部分原生内存。这些读数不能直接相加，也可能错过构建峰值。

已有缓存目录或编码已开始时沿用原队列。线程不可用时自动回退。详见报告中的 `imageWorker` 和 `workerFallbacks`。

大型 JSX 项目同时使用本地 JSON 和多个运行时图片布局、并通过 Sass 推导尺寸时，冷构建可能用短生命周期的 Node 子进程编码，在 Vite 渲染前释放原生内存。已有缓存、资源不足或调试等环境沿用原队列。详细报告的 `imageProcess` 表示使用过子进程，`encoderPeakRss` 记录其最后回复时的峰值，`encodingRssBound` 是编码期间父子进程各自高水位之和（字节）。两者均不代表整次构建的同时驻留内存。

`report: 'detailed'` 会在 `imagePipeline` 下记录排队、准备、编码、校验和写盘的累计毫秒数。`sharedDecodeMs` 单列共享解码耗时，可能与准备阶段重叠。并行任务的累计时间可能大于构建耗时。用 `cardProbes`、`cardWaits`、`coverPromotions` 查看封面元数据探测、等待大图处理位置及队列调整次数。

### 构建计时与增量分析

默认启用增量分析。需要查看计时时，在插件选项中设置 `report: 'detailed'`，构建后打开 `.assettally/build.json`。

- `timings.attribution` 将每个阶段的墙钟时间分到互斥的时间段。图片、Sass、目录或缓存等任务同时进行的部分只计入一次 `concurrent`。其余已计时钩子记为 `otherTracked`，未覆盖部分记为 `untracked`。这些时间包含等待，不能直接当作插件增加的耗时或 CPU 用量。
- 大型 JSX 项目使用本地 JSON 和 Sass 缩略图时，`runtimeSchedule` 记录是否命中分析缓存、是否允许并行布局探测以及复用的样式数。满足依赖和二次编译检查时，插件可在本次构建内复用重复的 Sass 主题，并为每个文件保留主题输出。自定义预处理、源码映射或无法验证的依赖等场景会沿用常规编译。
- `timings.phases` 按顺序记录准备、模块构建、等待剩余任务、渲染、处理产物、输出和报告分析的耗时，单位为毫秒。计时从插件开始构建持续到生成报告快照，排除 CLI 启动、报告写盘、关闭时的缓存清理和浏览器验证。
- `timings.stages` 细分钩子和操作。`totalMs` 累加所有调用，`wallMs` 合并同类调用的重叠区间，`peak` 表示并发峰值。跨类别的 `trackedWallMs` 对覆盖时间去重，`overlappingMs` 统计至少两个计时区间同时存在的时间。计时包含等待和其他插件同期执行的工作。评估插件自身开销时，请对照普通 Vite 的完整 CLI 耗时。
- `projectCache` 记录模块检查数、摘要变化数、预检命中、依赖图命中以及跳过的原生图片分析。只有源码未变且确认无可处理图片的模块才能复用诊断位置。构建仍检查当前目录、导入解析、可变数据源和本地资源。设置 `cache: false` 可关闭复用。索引与原分析缓存共享 1,024 条、2 MiB 上限。
- React 项目可通过 `projectCache.parentSkips` 和 `projectCache.slotHits` 查看跳过的父布局分析次数和复用的缩略图绑定次数。只缓存源码中的静态信息。插件仍会检查当前别名、转发模块、样式文件和同名组件。

大型 CSS 文件可以复用布局分析结果和背景图位置。插件会检查当前内容和解析器版本，重新读取 URL，并重新解析生成响应式样式所需的规则。布局缓存跳过依赖外部配置的 Tailwind 样式。详细报告用 `layoutCacheHits` 和 `backgroundCacheHits` 分别统计命中次数。设置 `cache: false` 可关闭跨构建复用。


`componentImages.traced` 记录跨组件引用数，`componentImages.responsive` 记录实际生成响应式候选的调用数。查看 `references[].via` 可追踪经过的组件文件，`pruned` 和 `prunedBytes` 显示从构建中排除的文件及字节。未通过体积或画质门槛的编码结果也会缓存，`cachedRejections` 表示本次复用次数。

同宽文件差额、部署目录体积和实际下载量分别统计。Vite 仍会复制 public 原图，浏览器下载量下降时部署目录可能变大。插件不会改写字体文件，也不会注入运行时调度脚本。

### 可选的只读验证

仅验证可信的本地站点。浏览器不会随默认构建启动或下载。可以通过 `verify.executablePath` 指向兼容的 Chromium，或用 `npx playwright-core@1.65.1 install chromium` 安装对应浏览器。

每次验证会在 `.assettally/report.html` 生成可离线打开的单文件报告，包含首屏截图、各轮指标、最大的初始请求和异常原因。报告留在构建目录外。共享前请检查截图和资源路径是否包含敏感信息。

已有普通 Vite 基线时，在 `vite.config.ts` 中配置一次，之后直接运行 `vite build`。没有基线时去掉 `baseline` 即可查看本次数据。

```ts
assetTally({
  report: 'detailed',
  verify: { runs: 3, baseline: '.assettally/before/verify.json' },
})
```

报告按页面和视口列出基线、本次中位数和变化。负值表示下降。只有样本和环境可比时才显示变化。区间重叠或波动过大时会标注 `Uncertain`。截图取首轮，哈希不匹配、缺失或过大时省略。截图变化不等同于画质回退。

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

先对普通 Vite 产物执行第一条命令。保持代码和浏览器参数一致，启用插件重新构建后执行第二条。也可以在插件里把 `verify.baseline` 设为第一份报告路径，并设置 `verify.runs: 3`。

```sh
npx assettally verify dist --runs 3 --report .assettally/before
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

终端按页面和视口显示对比。`verify.json` 的 `pages[].impact` 分别记录滚动前总下载量 `initial`、其中的图片下载量 `images` 和滚动后累计下载量 `afterScroll`。`savedBytes`、`savedPercent` 为正代表节省，基线为零时百分比为 `null`。`delta` 按本次减基线计算，FCP、LCP 和 CLS 改善时为负。需要基线通过、环境匹配、双方各测至少三次且页面观测完整，才显示对比。布局和截图变化还需单独检查。

查看 `verify.json` 中的 `pages[].samples[].before.renderBlocking`，可见浏览器标记的同源阻塞资源、LCP 前的连续 JSON 请求和主线程长任务。连续请求按时间间隔推断，只用于定位候选问题。异步页面可配置 `readySelector` 等待正文挂载。

查看 `verify.json` 中的 `pages[].samples[].before.layoutShifts` 和 `after.layoutShifts`，可定位滚动前后 CLS 最高时间窗口中贡献最大的 8 次偏移。记录包含时间、分值、受影响元素及前后矩形。Canvas 的 `canvas` 字段最多记录最近三次 CSS 显示尺寸与画布像素尺寸，`canvas-resize` 表示偏移发生前后出现了尺寸变化。即使浏览器将前后矩形裁剪为相同的视口大小，也可以对照这两组尺寸。元素可能只是被其他内容挤动，诊断提示需要结合页面确认。

有启动遮罩或延迟挂载时，可以配置 `verify.readySelector` 或传入 `--ready-selector '#content img'`，等指定元素挂载后再采样。等待超过 20 秒会标记为观测不完整。

默认先等待 LCP、可见加载遮罩消失、本地请求和字体稳定，滚动后再次检查。每阶段最多等待约 15 秒。指定选择器会替代遮罩推断，适合延迟较长或没有加载提示的页面。检查 `pages[].reasons` 和样本的 `readiness`、`external`、`interference`。离线拦截后紧接着发生的 fetch 错误或匹配外部脚本名的缺失变量会标为可能受外部依赖影响，无法判定收益。本地 HTTP 错误、独立脚本异常和预算超限仍判失败。请用当前版本重测旧基线。

默认检查首页的手机与桌面视口。用 `--base /store/` 设置部署前缀，`--path /about` 可重复传入，`--spa` 开启导航回退。输出 `.assettally/verify.json` 和截图，记录滚动前后请求、选图、尺寸、异常及 FCP / LCP / CLS。预算按滚动前本地编码响应体字节、LCP 毫秒和 CLS 计算。对比要求环境一致且两次各至少 3 轮。

外部请求会被拦截。观测不完整时显示 `inconclusive`。CLI 退出码 0、1、2 分别表示通过、失败和证据不足或配置错误。构建验证默认只提示，`strict: true` 要求验证通过。报告目录必须位于部署目录外。

#### 异步页面和离线模拟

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

#### 如何判断结果可信度

`pages[].reliability` 列出每项指标的范围、中位数和中位绝对偏差（MAD）。`limited` 表示少于三轮，`incomplete` 表示观测不完整，`variable` 表示波动过大，`repeatable` 表示本次重复观测较一致。这些是经验判断，不代表统计置信区间。

- 下载量极差超过 4 KiB 且超过中位数 5%，或模拟命中情况不一致时，保留原始值，取消收益对比。
- `comparison` 单独判断各项变化。FCP/LCP 极差超过 100 ms 且超过中位数 25%，或 CLS 极差超过 0.05 时，该指标标为 `uncertain`。两组区间需要分离，且绘制时间间隔大于 50 ms、CLS 间隔大于 0.01，才判改善或回退。请结合 `delta` 查看实测差值。

## 开发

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

[MIT](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)
