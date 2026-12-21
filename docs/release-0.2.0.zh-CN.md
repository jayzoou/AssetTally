# AssetTally 0.2.0

使用 `npm install -D assettally@0.2.0` 升级。要求 Node.js 22.12 或更新版本，插件支持 Vite 7 和 8。SidePages 的自动优化验证环境为 SidePages 1.1.0 和 Vite 8.4.4。

## 升级前检查

- SidePages 在 0.1.0 中整站只读。现在使用 `assetTally()` 即可按页检查最终 HTML。插件保留客户端组件和图片标记，符合条件时内联小型独占样式，或提前加载发现较晚的水合模块。
- 通过服务器或 CDN 设置限制内联样式的 CSP 时，请配置 `inlineCss: false`。使用 `mode: 'audit'` 可保留只读行为。发布前检查站点后处理结束后的最终目录。
- 详细报告的 `staticPages` 包含逐页决策。共享 CSS 映射仅用于诊断。原始链接、动态加载器和 JS 文件名保持原有策略。
- 独立生成 HTML 的构建脚本可以使用 `ssg: 'external'` 保护客户端，在静态 HTML 生成后调用 `optimizeStaticPages()`。未识别的水合边界保持保守处理。

## 如何判断效果

[初始实测](ssg.zh-CN.md)中，两篇长教程的手机端接管时间缩短。五个页面合计多传 89 B，请求数不变，未观察到稳定的 FCP、LCP 提升。请以自己站点的实测为准。

[共享 CSS 实验](css-fuse.zh-CN.md)验证了特定导航下复用缓存的可行性，也发现无缓存时的导航回退和版本升级时的 JS 缓存成本。实验代码、测试数据和本机报告不进入 npm 安装包。官网既有 21 个项目的历史基准仍标记为 0.1.0。

更多信息见[快速接入](zh-CN/README.md)、[完整配置](zh-CN/configuration.md)、[变更记录](../CHANGELOG.md)和[发布检查流程](release-0.1.0.zh-CN.md#复核流程)。
