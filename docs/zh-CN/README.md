# AssetTally

[![npm 版本](https://img.shields.io/npm/v/assettally.svg)](https://www.npmjs.com/package/assettally)
[![构建与测试](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml/badge.svg?branch=main&event=push)](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml?query=branch%3Amain)
[![Node.js 22.12+](https://img.shields.io/badge/Node.js-22.12%2B-43853d)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![Vite 7 / 8](https://img.shields.io/badge/Vite-7%20%7C%208-646CFF)](https://github.com/jayzoou/AssetTally/blob/main/package.json)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)

[English](https://github.com/jayzoou/AssetTally/blob/main/README.md) · 简体中文 · [官网](https://jayzoou.github.io/AssetTally/zh/) · [使用指南](https://jayzoou.github.io/AssetTally/zh/docs/) · [性能实测](https://jayzoou.github.io/AssetTally/zh/benchmarks/)

**一个 Vite 插件，自动优化图片和首屏加载。**

在 React、Vue 3 或原生 HTML 项目的 `vite.config.ts` 中加入 `assetTally()`，沿用现有 `<img>` 标签、组件和构建命令。

- **按布局自动选图。** 从已有 CSS 推导显示宽度，为符合条件的本地 PNG 和 JPEG 生成 `srcset` 和 `sizes`，并按画质和体积筛选 WebP 版本。
- **优先加载首屏内容。** 协调首图与入口脚本的加载顺序，按需内联阻塞渲染的 CSS、预加载关键本地字体。
- **用浏览器验证效果。** 在本地 Chromium 报告中对比下载量、首屏截图、FCP、LCP 和 CLS。

## HooBank 移动端实测

| 滚动前下载量 | Vite | Vite + AssetTally |
| --- | ---: | ---: |
| 全部资源 | 2.44 MB | **916 kB** |
| 其中的图片 | 2.33 MB | **808 kB** |

这个 React 页面首屏下载量**减少了 62.5%**。测试使用 AssetTally 0.1.0，视口宽 390 px，设备像素比 3×，两组各测 5 次取中位数。实际收益因项目而异。

[查看完整报告](https://jayzoou.github.io/AssetTally/zh/reports/hoobank/) · [查看全部 21 个项目的记录](https://jayzoou.github.io/AssetTally/zh/benchmarks/)

## 快速开始

需要 **Node.js 22.12+** 和 **Vite 7 或 8**。安装时请保留可选依赖 Sharp。缺少 Sharp 时，插件会保留原图并报告处理失败。

```sh
npm install -D assettally
```

如需对比优化前后效果，请先在未启用插件时[保存基线](https://jayzoou.github.io/AssetTally/zh/docs/#verify)。

在 React 项目的 `vite.config.ts` 中，把 `assetTally()` 加到 `react()` 后面。

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import assetTally from 'assettally/vite'

export default defineConfig({
  plugins: [react(), assetTally()],
})
```

Vue 3 用 `[vue(), assetTally()]`，原生 HTML 用 `[assetTally()]`。然后照常构建。

```sh
npx vite build
```

开发时继续使用原图，生产构建结束后可在终端查看摘要。多尺寸图片可能增加磁盘占用，同时减少手机下载量。

## 从 0.2.1 升级

运行 `npm install -D assettally@0.2.2`，沿用原配置重新构建。Node.js 和 Vite 的版本要求不变。若项目有图库或加载遮罩，请在生产构建中实测连续换图、遮罩退出动画和加载完成后的首次点击。验证工具不会代替你执行这些操作。

## 验证效果（可选）

仅验证可信的本地产物。首次使用时安装 Chromium，再验证构建目录（默认为 `dist`）。

```sh
npx playwright-core@1.65.1 install chromium
npx assettally verify dist --runs 3
```

打开 `.assettally/report.html` 查看手机和桌面结果。验证时会拦截外部请求。已有基线时，用下面的命令生成对比报告。

```sh
npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
```

## 常用配置

开启详细报告后，可在 `.assettally/build.json` 查看图片被跳过的原因。用 `maxVariants` 限制额外生成的图片尺寸数量。

```ts
assetTally({
  report: 'detailed',
  images: { maxVariants: 2 },
})
```

只分析、暂不优化时使用 `assetTally({ mode: 'audit' })`。客户端构建中，也可以单独跳过某张图片。

```html
<img src="/cover.jpg" alt="书籍封面" no-assettally />
```

## 兼容性

- 保留已有 `picture`、`srcset`、`sizes` 和加载提示，跳过远程图片及无法确定的动态绑定。
- 上线前请用生产构建实测换图和点击。插件会保护能静态识别的 `src` 写入和 URL 选择器，外部脚本控制的图片可加 `no-assettally`。验证通过只表示加载和已配置的预算通过，未测试业务交互。
- 后端依赖 Vite manifest 原图键时，请设置 `images.prune: false`。保留原图会增加部署体积。
- 如果服务器或 CDN 禁止内联样式，请设置 `inlineCss: false`。
- SidePages 1.1 搭配 Vite 8 时，可按页内联独占样式、提前加载水合模块，并保留服务端生成的图片标记。
- 自定义 SSR 请使用 `mode: 'audit'`。如果在 Vite 构建后另行生成 HTML，请参阅[静态站点指南](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/static-sites.md)。

## 详细文档

[完整配置](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/configuration.md) · [响应式图片](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/images.md) · [首屏加载](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/first-paint.md) · [静态站点](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/static-sites.md) · [效果验证](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/verification.md) · [构建原理](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/build-internals.md)

[更新日志](https://github.com/jayzoou/AssetTally/blob/main/CHANGELOG.md) · [参与开发](https://github.com/jayzoou/AssetTally/blob/main/docs/zh-CN/CONTRIBUTING.md) · [问题反馈](https://github.com/jayzoou/AssetTally/issues) · [MIT](https://github.com/jayzoou/AssetTally/blob/main/LICENSE)
