# AssetTally 0.1.0 发布前检查

本次为本地候选包，未向 npm 上传。版本保持 0.1.0，目标运行环境为 Node.js 22.12+ 和 Vite 7、8。详细变更见 [CHANGELOG](../CHANGELOG.md)。

## 使用边界

- 自动改写适用于 React、Vue 3 和原生 HTML 客户端构建。SidePages 静态站与水合入口保留原始标记，可用构建报告和浏览器验证。
- 站点在 Vite 结束后还会改写页面时，使用独立验证器检查最终目录。单独使用验证器无需安装 Vite 或 Sharp，需自备兼容的 Chromium。
- 共享缓存目录的实际路径与原始路径都参与匹配。报告按真实产物计数，清单使用稳定的资源键。
- 浏览器报告包含首屏截图、资源路径和观测结果。保持在站点目录之外，共享前检查内容。

## 首轮本地验证记录（仓库创建前）

| 项目 | 结果 |
|---|---|
| macOS ARM64，Node 22.22.2，npm 10.9.7 | 类型和格式检查通过，416 项测试通过 |
| Chromium / Firefox / WebKit | 分别通过 128 / 109 / 109 项，包含仅加载测试文件的记录 |
| Linux ARM64 本地虚拟机 | Node 22 和 24 各通过 15 项专项回归 |
| 离线消费测试 | Vite 7.3.8、8.4.4 的 React、Vue、HTML 通过，Sharp 缺失降级与恢复通过 |
| 独立验证器 | 不安装 Vite 与 Sharp 的新项目通过 TypeScript 编译和模块导入 |
| SidePages 1.1.0 | 水合验证通过，静态与客户端图片 URL 一致，未额外编码 |
| 包内容 | 核对 107 个文件，含导出声明、CLI、双语说明及许可证，无测试、缓存或本地报告 |

## 远端与打包复核

[首次全绿的候选提交](https://github.com/jayzoou/AssetTally/actions/runs/50618297720) 在 Linux x64、Linux ARM64、Windows x64 和 macOS ARM64 上分别通过 Node 22、24 的构建测试。以实际待发布提交的 CI 结果为准。

- 打包前会检查编译后的模块与声明文件，发现残留或遗漏时停止。请先检查提示的文件，或在干净的工作目录重新构建。
- 安装测试会检查打包清单、CLI、ESM、CommonJS、类型声明及 Sharp 降级。发布前核对双语说明、更新日志、主许可证及打包依赖许可证。
- npm 首次发布后再把双语安装示例切换为注册表安装，确认版本与实际可安装的包一致。

## 复核流程

在干净的候选提交中分别执行以下命令。测试需要已安装的浏览器和对应平台的可选依赖。

```sh
npm ci --include=optional
npm run typecheck
npm run format:check
npm test
ASSETTALLY_BROWSER=all npm run test:browser
ASSETTALLY_VITE=7 npm run test:package
ASSETTALLY_VITE=8 npm run test:package
npm pack --json
```

- 对照候选包的 SHA-512 和文件清单。不要根据同名压缩包判断内容一致。检查 npm 中的双语 README 链接以及安装示例。
- 在 [GitHub Actions](https://github.com/jayzoou/AssetTally/actions/workflows/test.yml) 对照候选提交的完整 SHA，确认 Linux x64、Linux ARM64、Windows 和 macOS 的 Node 22 / 24 构建、三种浏览器以及 Vite 7 / 8 安装测试全部通过。发布前核对仓库地址和包元数据。
- 正式发布前再次检查包名、账号权限和登录状态。公开查询返回 404 不代表已经取得名称。确认发布授权后再执行发布操作，发布后从注册表重新安装验证。
