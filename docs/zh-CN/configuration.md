# 配置参考

[AssetTally](README.md) · [English](../en/configuration.md)

从 `assettally/vite` 导入 `assetTally`，在 Vite 的 `plugins` 数组中向 `assetTally()` 传入配置。所有选项均可省略。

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

同一规则的条件必须同时满足。路径数组命中任一项即可。按声明顺序累计禁用项，`quality`、`widths`、`sizes` 按字段使用最后一个匹配值。全局禁用、排除和无损约束不能被放宽。

每条规则需要唯一的 `name`、至少一个 `match` 条件和一项操作。可以在规则中指定 `strategy: 'lossless'`。显式设置 `include` 或 `exclude` 也会关闭入口 CSS 自动内联。

| 选项 | 用途 |
| --- | --- |
| `mode` | 默认 `'optimize'`，`'audit'` 在优化关闭时统计可识别的引用，仍消费客户端忽略标记，无法预测节省量 |
| `ssg` | 默认 `'auto'`，用 `'external'` 在外部渲染前保护客户端 |
| `include / exclude` | 按解析后的源文件匹配相对项目根目录的 glob，包含 `public/` 前缀。排除优先 |
| `rules` | 按 `asset`、`importer`、`kind` 组合匹配。`kind` 可为 `img` 或 `background`。`ignore: true` 完全保护，方法数组仅禁止所列操作 |

## 图片来源与格式

| 选项 | 用途 |
| --- | --- |
| `images` | 设为 `false` 停用图片优化。`elements`、`backgrounds`、`public` 分别控制标签、CSS 背景和 public 来源 |
| `images.dataSources` | 默认开启。关闭后跳过列表、对象属性分析及复用字段的选图信息传递 |
| `images.components` | 默认开启，设为 `false` 可单独关闭跨组件识别 |
| `images.runtimeSources` | 默认开启。设为 `false` 关闭本地 JSON 图片匹配和脚本换图的后续图片匹配。依赖 `dataSources`、`elements` 和 `public` |
| `images.prune` | 默认开启，替换后可能没有原图键。后端依赖原图时设为 `false`，即使唯一引用已被替换，也让 Vite 输出非 public 原文件。启用 `build.manifest` 时保留原图键。页面继续用优化图，部署需额外空间 |
| `images.recompressPublic` | 默认开启。无损重压符合条件的公共 PNG 副本，原 URL 保持可用 |
| `images.compress / webp / responsive` | 独立控制同格式同尺寸重压、WebP 择优、响应式变体，默认均开启 |
| `images.strategy` | 默认 `'balanced'`。`'lossless'` 要求解码 RGBA 完全一致并禁用缩放，仍可选无损 WebP |

## 响应式图片与预算

| 选项 | 用途 |
| --- | --- |
| `images.autoSizes` | 默认 `true`。设为 `false` 关闭自动推导，仍可显式配置 `sizes`。单设 `widths` 只改变候选档位 |
| `images.containerSizes` | 默认 `true`。设为 `false` 跳过父容器间距和多列推导，保留基础 `autoSizes` |
| `images.componentResponsive` | 默认开启。关闭后，组件传参保留同宽优化，直接引用的图片仍可生成响应式候选 |
| `images.runtimeResponsive` | 默认开启。设为 `false` 关闭运行时图片的响应式选图和图库后续图片的候选生成，首图仍可响应式选图。受 `runtimeSources`、`responsive` 和画质策略控制 |
| `images.backgroundResponsive` | 默认 `true`。关闭后背景只做同宽优化。关闭 `responsive` 也会禁用背景候选 |
| `images.highDpr` | 默认开启。设为 `false` 使用原来的自动选档策略。显式 `widths` 或 `sizes` 优先 |
| `images.quality / widths / sizes / maxVariants` | 有损编码质量 1–100、候选像素宽度、布局声明和新增档数上限 1–6 |
| `images.minBytes / minSavingsBytes / minSavingsPercent` | 默认 `'auto'`、8192、10。节省量限制用于同宽替换和智能门槛下的小图候选 |
| `images.maxVariantPixels` | 每组缩图的总像素上限，默认不额外限制，设为 0 关闭缩图 |
| `images.maxVariantBytes` | 每次选图的新增候选文件合计上限，单位为字节，默认 1 MiB。设为 0 不增加缩小版。预算不包含原图或同宽替换文件 |
| `images.maxPublicBytes` | 每个复制的公共图片方案新增的同宽和缩图文件总字节。默认 `'auto'`，支持非负整数或 `false` |

布局支持、画质校验和公共文件的体积预算见[响应式图片](images.md)。

## 首屏加载

| 选项 | 用途 |
| --- | --- |
| `images.priority` | 默认 `true`。设为 `false` 停用图片优先级提示、预加载和关联的延迟加载 |
| `images.coordinateEntry` | 默认 `true`。设为 `false` 只关闭入口协调和关联的延迟加载。关闭 `images.priority` 也会关闭它 |
| `images.deferSections` | 默认 `true`，依赖 `images.priority`。控制后续区块、隐藏弹窗和符合条件的轮播图片的延迟加载 |
| `inlineCss` | 默认 `'auto'`。可选 `true` 或 `false`，控制单入口和静态页面样式内联 |
| `renderBlocking` | 默认 `true`。控制入口 CSS 内联、静态页面加载提示、启动阶段的小型 JSON 并行读取与加载界面徽标预加载 |
| `manifestConcurrency` | 默认 `4`，可选 `1`–`4`。仅控制清单读取后的区块请求，受 `renderBlocking` 总开关控制 |
| `layoutStability` | 默认 `true`。设为 `false` 关闭遮罩过渡和 Canvas 占位优化。审计模式不改写样式 |
| `fonts` | 默认 `{ preload: true, maxBytes: 32768 }`。用 `fonts: false` 关闭预加载。与 `images` 和 `analyze.fonts` 独立 |

如果 CDN 为字体响应添加 `Vary: Origin`，请设置 `fonts: { varyOrigin: true }`。CSP 和预加载条件见[首屏加载](first-paint.md)与[静态站点](static-sites.md)。

## 报告、缓存与验证

| 选项 | 用途 |
| --- | --- |
| `report / cache` | 默认 `'summary'` 和持久缓存。`'detailed'` 输出 JSON，`false` 关闭常规报告。`cache: false` 仅使用临时文件 |
| `analyze` | `fonts`、`css`、`js` 控制专项统计，默认均开启 |
| `verify` | 默认关闭。可设为 `true` 或配置验证选项 |

`verify` 选项见[浏览器验证](verification.md)，缓存与计时字段见[构建原理](build-internals.md)。

## 可选的页面例外

```html
<img src="/hero.png" alt="首页" />
<img src="/hero.png" alt="原图" no-assettally />
<img src="/gallery.png" alt="画廊" no-assettally="webp responsive" />
```

三种模板的原生 `img` 都支持。只影响当前引用。兼容拼写 `no-assettaiiy`。无值、空字符串或 `all` 表示完全跳过。可用空格组合 `compress`、`webp` 和 `responsive`。未知值会警告并保护该引用。显式动态标记会报错，请改用配置规则。标记在开发、生产和只统计模式都会被消费。移除插件时也应移除可选标记。
