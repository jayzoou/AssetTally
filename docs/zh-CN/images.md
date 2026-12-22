# 响应式图片

[AssetTally](README.md) · [English](../en/images.md)

保留现有 `img` 标签，先用 `assetTally()` 构建。布局由 JavaScript 决定时，可以[用规则指定 `sizes` 和 `widths`](configuration.md)，也可以跳过单张图片。通过[浏览器报告](verification.md)确认浏览器实际选择了哪个文件。

## 默认行为

- 识别原生 `img`、静态图片导入、明确的 `public` 路径，以及 CSS、HTML 样式和 Vue 样式中的本地背景图。支持 JSX / TSX、Vue 3 单文件组件及 Vite 处理的多入口 HTML。
- 识别静态对象属性、React `map` 和 Vue `v-for` 中的数组图片，以及本地 JS / TS 数据导入。原始链接和详情数据可以继续使用原图。
- 跟踪最多三层本地组件传参，例如 `<Card image={photo} />` → `<Avatar src={image} />` → `<img src={src} />`。支持 React 函数组件和 Vue 3 `<script setup>`。能确认布局时自动把选图信息传到最终的 `img`，图片参数仍为字符串。组件内部的原生 `img` 忽略标记和链路上匹配的配置规则仍然有效。
- 在 Vite 写出文件前排除确认冗余的带哈希原图，并同步更新 manifest。保留仍被 HTML、CSS、脚本、动态分块或其他使用点引用的文件，以及原图回退、固定文件名和公开资源。
- 按显示宽度、原始尺寸和预期节省量筛选本地 PNG / JPEG。PNG 尝试无损重压，现代浏览器目标还可选择 WebP。JPEG 有损候选经过局部画质检查。同宽文件至少减少 8 KiB 且达到 10% 才替换。
- 默认从原生 `img` 的静态样式推导 `sizes`，按需生成 `srcset`。浏览器按视口与设备像素比选图，保留原尺寸候选。
- 保留已有 `picture`、`srcset`、`sizes`、加载策略、事件和尺寸。跳过无法确认的动态表达式、无法确定内容的属性展开、用途不明确的组件参数、远程资源、动画、不支持的色彩配置、需要 EXIF 旋转的图片和已识别的预载冲突。
- 带 RGB ICC 配置的 8 位 PNG 默认只做等宽无损优化。已确认方形容器及方形原图时，允许尝试缩小版。必须保留 ICC 原始字节，且颜色管理前后的可见像素和透明度均与同尺寸参考图一致。
- 图片改写仅适用于客户端构建。已识别的水合、预渲染和冲突插件会关闭图片改写。自定义 SSR 请使用 `mode: 'audit'` 并避免在模板中使用忽略标记。库、服务端、监听构建及复杂预处理器不在改写范围内。

## 脚本换图和 URL 选择器

例如，点击颜色按钮后执行 `document.getElementById('product').src = '/blue.png'`。如果仍有上一次的宽度候选，浏览器可能继续显示旧图。插件检查本地入口和依赖中可追踪的 ID、简单选择器、变量别名和 `setAttribute('src', …)`，也会保护图片上的 `ref` 和失败回退。同一张原图在其他静态位置仍可生成响应式候选。

单页 HTML 只有一个本地 JS 或 TS 模块入口，能追踪到入口中的直接赋值或 `setAttribute` 时，插件保留业务写入的 `src`。构建可为首图和后续图片生成不同的 `srcset`。入口内的局部代码按实际 URL 切换候选，浏览器按需选图。遇到未知地址、跨域地址、查询参数或片段时撤下生成的候选，切回已知图片时恢复。页面自行改写 `srcset` 后，插件停止管理该节点。没有全局 DOM 监听或原型修改。

后续图片需为项目内复制到产物的 `public` JPEG 或 PNG，使用站内绝对路径 `base`。支持直接写入的字符串、简单数组或对象数组的字段、与数字 `data-image`、`data-slide` 或 `data-index` 对应的编号模板，以及可识别的缩略图点击赋值。每个节点最多考虑 16 个地址，整个构建最多探测 24 个后续文件，后续候选去重后合计最多 8 MiB。生成的文件会增加构建时间和部署体积。若上线后同一 URL 的内容经常变化，应重新构建或设置 `images.runtimeResponsive: false` 停止生成后续候选。该选项也影响运行时 JSON 图片，首图仍可响应式选图。

默认策略可为流式图库生成覆盖 3× 手机的宽度。若主图和等分网格处于同一个有明确宽度上限的容器，首个同源缩略图可共用主图文件，其余缩略图按列宽选图。宽度为 100%、`aspect-ratio: 1` 且 `object-fit: cover` 的换图位，在原图为正方形且没有尺寸冲突时，可按视口上界选图。默认质量下未通过像素校验的 JPEG 可重试更高质量。带 ICC 的图库照片还要通过应用色彩配置后的校验。显式质量和体积预算仍生效。手填 `sizes` 会影响图片的固有尺寸，尤其要检查只设了 `max-width` 的 Flex 布局。

构建可以识别两种共享素材的布局。一种是手机单列、桌面横排的 Flex 商品页，手机主图按固定高度裁剪正方形原图，同一张图还可用作固定宽度的灯箱。另一种是同一断点下交替显示的手机轮播和桌面图库。移动端选图要覆盖裁剪高度和共用的灯箱宽度，桌面端保留图片的固有宽度，避免只设了 `max-width` 的 Flex 子项发生收缩。样式有冲突或断点不一致时放弃这项推断。`references[].layout.galleryLayout` 记录 `flex` 或 `carousel`。

如果常规同宽编码未命中，默认高 DPR 策略还会对部分紧凑的公开 JPEG 图库照片尝试同宽 JPEG。原图至少宽 640 px，至少 64 KiB，最多 200 万像素，不带 ICC，文件字节数小于像素数的 20%。自动模式依次尝试 mozjpeg 质量 76 和 79。候选必须通过原有的局部相似度校验，整图 RGB PSNR 至少为 42 dB，相邻像素差的均方根相对原图变化不超过 3%。JPEG 仍有损。显式指定 `quality` 或关闭 `compress`、`highDpr` 可跳过该尝试。`references[].jpegQuality` 和后续图片条目中的 `jpegQuality` 记录实际选用的编码参数。

无法可靠地改写已识别的换图语句时，插件仍会尝试同宽优化。若其他插件替换了入口，构建会撤回失去配套代码的候选。报告中的 `changes.responsiveSwaps` 统计换图节点，`changes.swapSources` 统计去重后的后续源文件。`references[].swapSources` 列出源文件、缩图宽度和候选文件字节数，宽度列表为空表示只生成了同宽文件。实际下载量见[商品页实测](../product-gallery.zh-CN.md)。

若样式或脚本通过 `img[src="/hero.png"]` 匹配图片，插件保留原始属性。符合条件的 public 图片仍能用 `srcset` 传递更小的文件。该节点还会换图、已有选图策略或用户禁用响应式时，保留原有引用。详细报告的 `references[].protection` 会记录写入（`src-write`）、选择器依赖（`src-selector`）或直接读取（`src-read`）。

应用用 `img.src` 或 `getAttribute('src')` 推导大图地址、下载链接或商品键时，插件会尽量保留该属性。只读图片仍可参与共享图库尺寸推断。识别到列表循环或 `forEach` 中的换图操作时，插件会追踪对应的图片。遇到无法安全改写的 `Object.assign` 字面量写入或命名空间属性操作时，目标图片不生成响应式候选。

静态分析看不到所有动态拼接、跨函数传递、外部脚本或运行时创建的节点。只需保留脚本换图时可加 `no-assettally="responsive"`。必须保留 URL 时用 `no-assettally` 或按文件设 `ignore: true`。上线前检查点击后的 `currentSrc` 和实际画面。

## 隐藏轮播图的加载时机

单页 HTML 使用一个本地模块入口时，默认策略会检查由 4 至 16 张本地 public 图片组成的轮播。目前支持部分绝对定位、通过切换 class 改变透明度的图片，以及单张图片独占一个容器、脚本循环切换容器 `display` 的轮播。已有加载属性、选图策略、冲突的状态读取或动画监听会使整组保留原调度。横向平移、动态创建节点和单个 `img` 修改 `src` 的轮播沿用已有图片策略。

首图照常加载。轮播有布局框时，脚本以低优先级准备下一张，循环轮播也会准备末张。第三张较小且仍能留下至少一张未请求的图片时，可额外预取第三张。连续切换时只显示最后选中的目标，原图保留到新图可显示再触发原有 CSS 动画。预取使用原来的 `img` 和响应式候选。没有额外计时器，也不替换节点。较远的图片首次访问仍可能等待网络。控件按应用的逻辑立即更新。预取失败的图片被选中时，脚本会在原节点上用同一组候选重试一次。直接跳到未预取的图片时，如果首次下载失败，要再次选中才会重试。如果仍然失败，画面保留上一张，后续可切换到其他可用图片。

详细报告的 `changes.deferredSlides` 和 `references[].deferredSlide` 标识加入调度的非首图，包含运行时预取的图片。实际下载量受浏览器和访问顺序影响。要保留原加载时机，可给组内任一图片添加 `no-assettally="responsive"` 或关闭 `images.deferSections`。关闭内联 CSS 或设置 `renderBlocking: false` 会保留轮播原有调度。脚本通过其他变量读取当前图片的 class 或容器的 `display` 时，构建会尽量跳过调度，以便同步读取最新状态。复杂的间接访问仍需接入测试。本功能也依赖 `images.priority`、`images.runtimeSources` 和 `images.runtimeResponsive`。上线前请在目标浏览器验证连点、返回、直达远图和自动播放，尤其是自定义控件依赖当前 class 的页面。

## 如何从布局推导 `sizes`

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

## 智能小图门槛

`assetTally()` 默认使用 `images.minBytes: 'auto'`，无需启动浏览器。

- 小于 8 KiB 直接跳过。64 KiB 及以上沿用常规优化策略。
- 中间区间根据静态样式和容器推导显示宽度，手机参考视口为 416px。自动缩图只尝试一档，通常为 2 倍。如果原图宽度至少是显示宽度的 5 倍，默认优先尝试 3 倍。例如，192px 原图用于 32px 头像时可生成 96px 候选。
- 自动缩图默认至少省 8 KiB 和 20%。无法可靠估算宽度或缩图空间不足时，只有预计收益够高才尝试同宽优化。实际节省量与画质检查均通过才写入产物。
- 显式设置 `widths` 可指定候选档位。需要固定门槛时使用 `assetTally({ images: { minBytes: 65536 } })` 恢复原默认策略，或用 `8192` 覆盖更多低倍屏场景。

用 `report: 'detailed'` 查看 `references[].threshold` 的判断依据、预计宽度和节省量。最终是否采用请看 `status`、`replacementBytes` 和 `variants`。实际选图和下载量可通过下方的浏览器验证确认。

## 高 DPR 和构建预算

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

Vite 会把 `public` 中的原图复制到产物目录。`maxPublicBytes` 限制每张这类图片在同一布局和规则下新增的同宽替换图与全部缩图的合计字节，不计原图，也不限制模块导入的图片。默认 `'auto'` 在 `balanced` 自动选档时以原图体积为基准。为避免多档布局的双倍屏退回大图，启用高清响应式选图时可多用原图的 10%，最多 8 KiB。图库已有缩图时，新增经校验的同宽 JPEG 可额外使用原图的 50%，最多 48 KiB，避免挤掉已有的小图。显式数字上限不会放宽。手动指定 `widths`、`sizes` 或选用 `lossless` 时不套用自动上限。

可设置非负整数字节数作为硬上限，手动指定的候选也受约束。设为 `0` 保留复制的原图，不衍生新文件。设为 `false` 关闭这一项限制。过小的上限可能增加移动端下载量。详细报告中的 `references[].publicBudget`、`publicBudgetSkips`、`adjustedWidths` 分别记录预算、因此跳过的文件次数和调整宽度的次数。`generatedImageBytes` 按实际生成的图片路径去重汇总，整站体积变化要和普通 Vite 的产物比较。

## 卡片与封面的候选尺寸

默认最多增加三档，绝不放大。自动选档时，每档相对同宽回退至少减少 1 KiB 和 10%，新增总量不超过同宽回退体积和 1 MiB 中较小值。PNG 与同尺寸缩放参考图逐像素核对可见颜色和透明度。不同宽度仍可能增加部署体积。用 `report: 'detailed'` 查看 `layouts.inferred`、`layouts.applied` 和各引用的 `layout`、`sizes`、`variants`。容器影响推导结果时，`layout.geometry` 会记录布局类型和手机宽度估计。

已设置 `loading="lazy"`、`w-full object-cover` 且没有高度或裁切约束的 Tailwind 图片，可使用 `sizes="auto, 100vw"`。支持的浏览器按实际布局选图，其余按视口宽度选择。默认最多生成两档，`public` 内的原图用作高清回退。检测到区块重排、隐式网格列或对齐冲突时，插件会放弃相应的延迟加载或精确列宽推导。

对于没有固定高度、使用 `w-full max-h-80 object-cover` 这类样式的非懒加载卡片，还会考虑最大高度和最高 1.1 倍的悬停缩放。可识别 React 直接挂载节点上的简单 Tailwind v4 分数宽度。对于静态列表，当调用方及内部容器的水平内边距都能确认时，还会扣除相应间距。上述两类卡片满足条件时会复用 `public` 高清原图。默认优先编码 WebP，PNG 保留无损像素验证。原图达到 512 KiB 时，两个基础候选合计最多为原图的三分之一，且不超过 512 KiB。空间不足时可能只保留高清档。

对于能确定水平间距的大型非懒加载封面，插件会评估 360、390、393、412、430px 五种三倍屏宽度。小屏每次至少节省 8 KiB，且按五档等权估算，12 次访问的节省量能覆盖额外文件时，才会增加小屏候选。编码后按实际大小复核。额外文件不超过 416 KiB 和原图的 10%，包含它的整组候选不超过原图的 20% 和 1 MiB。`maxVariants`、`maxVariantPixels`、`maxVariantBytes` 始终生效。`compactVariants`、`compactSkips` 分别统计增加和跳过的小屏候选。可显式设置 `widths` 或 `sizes` 自定义选档。

带 ICC 配置的 JPEG 封面增加中间档位时，还要求五档屏幕的平均下载节省量达到 8 KiB。如果 `minSavingsBytes` 更高则取该值。`marginalSkips` 记录编码前因预期收益不足而跳过的候选数。低档和高 DPR 档的预算、画质校验保持不变。减少候选后，部分小屏会下载高一档的图片。

## 保留公共图片 URL

默认开启 `images.recompressPublic`。对已优化且由 Vite 复制的静态小图，AssetTally 可以无损重压输出目录中的 PNG，保留路径、格式、尺寸、像素和元数据。项目源文件不变。插件只处理 16–512 KiB、不超过 262,144 像素的非交错 8 位 RGB 或 RGBA 图片，每次构建最多检查 32 张。至少节省 1 KiB 和 3% 才采用结果。

动画、含内容凭证或未知数据块的图片、运行时 JSON 引用以及明确跳过的图片保留原文件。需要精确文件哈希、外部签名或按字节校验时，在 `vite.config.ts` 里使用 `assetTally({ images: { recompressPublic: false } })`。禁用 `prune` 或 `compress`、将 `maxPublicBytes` 设为 0 也会关闭这项处理。报告中的 `publicCopies`、`publicBytesSaved`、`publicCacheHits` 分别记录重压路径与前后大小、节省字节和缓存命中次数。

## CSS 背景图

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

## 跨组件图片

沿用现有的组件接口即可。构建时，插件从入口的静态导入和字面量动态导入追踪本地组件，读取最终图片的样式和可判定的容器宽度。Vue 方形头像还支持部分 `aspect-ratio`、媒体查询和外层插槽组件声明的 CSS 变量。项目已有 Sass 时可复用 Vite 的 SCSS 预处理配置。

对于同一组件的多个调用，只有命中规则且生成更小候选的调用才传入额外的选图参数。浏览器负责选择图片。框架产物会多出少量属性和资源 URL，纯 HTML 不增加脚本。

动态数据、复杂选择器和无法确定用途的参数可能无法推导。仅需要同宽替换时可设 `images: { componentResponsive: false }`。如果其他前置插件会重写同一组件，请将 AssetTally 放在它们之前。普通构建不需要额外命令。

## 列表和卡片中的图片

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

## 运行时加载的本地 JSON

当应用使用 `fetch(import.meta.env.BASE_URL + 'data/cards.json')` 等固定路径读取 `public` 下的 JSON 时，插件会查找 `image`、`src`、`avatar` 等字段中的 PNG 和 JPEG，也会跟踪 `jsonPath` 等本地链接。支持 React 的 `<img src={row.image} />`、Vue `<script setup>` 的 `:src` 和原生 ES 模块中为新建图片设置的 `img.src`。

构建时生成候选，运行时按最终 URL 精确匹配。能从 CSS、静态行内样式或原生脚本在设置 `src` 前写入的固定 `img.width` 推导显示宽度时，浏览器会通过 `srcset` 和 `sizes` 选图。也可以用 `images.sizes` 和 `images.widths` 指定候选。缺少可靠宽度时仅尝试同尺寸优化。

当 JSON 通过 `component` 指定 React 组件，且该组件为 `items` 中的图片声明了明确的方形头像样式时，插件可以为隐藏预加载和展示组件复用相同候选。同一选择器在有序的 `max-width` 断点中用像素值逐级缩小 CSS 变量时，按断点生成 `sizes`。条件不明确时采用已知的最大边长。

原图和 JSON 保留，部署体积可能增加。若部署后会在同一 URL 更新图片，请重新构建或关闭 `images.runtimeSources`。远程地址、带参数的地址、未知值和已有 `srcset` 的图片保持原样。可在标签上使用 `no-assettally` 跳过。仅适用于单 HTML 入口、站内绝对路径 `base` 和启用 `public` 复制的项目。每次最多读取 32 份 JSON、识别 64 张图。

详细报告中的 `runtimeImages` 统计文件、绑定位置、候选图和已优化的源图。生成响应式候选时，`runtimeImages.responsive` 记录对应的源图数。候选数包含尚未渲染的内容，实际下载请用浏览器验证。

编码并发、内存上限和缓存统计见[构建原理](build-internals.md)。
