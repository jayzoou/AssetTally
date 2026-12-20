# AssetTally P38 热构建缓存与内存反馈调度

沿用 P37 的 20 个固定版本开源项目，覆盖 React 6 站、Vue 6 站和原生 HTML 8 站。HooBank 为额外对照，不计入汇总。[逐轮数据、仓库版本和源码指纹](./p38-samples.json)

接入仍只需在 `vite.config.ts` 中注册 `assetTally()`。下面的三项对比按 **普通 Vite / P37 / P38** 排列。两项对比按 **P37 → P38** 排列。时间单位为 ms。MB 使用十进制，MiB 使用二进制。

## 主要发现

- 20 站热构建耗时合计减少 196 ms。三个轮次分别减少 189、126 ms 和增加 44 ms。8 个 HTML 站点贡献了其中 156 ms，热构建从 2,266 降至 2,110 ms。其余 12 个 React、Vue 站点从 8,104 降至 8,064 ms。React Portfolio 与 shadcn 的热构建中位数分别增加 75、77 ms，未命中本次 CSS 快捷路径。
- 常规冷构建方面，Portfolio V2 与 Charan 的峰值 RSS 中位数小幅下降。前者 8 轮只有 4 轮更快，冷构建速度视为持平。Sakai 冷构建增加 13 ms，热构建变化很小。Foxy 在主测中冷、热构建仍明显快于普通 Vite。
- 压力实验显示了减少并发的代价。内存信号突然收紧时，Charan 降低了进程峰值但构建更慢，Portfolio V2 的内存和耗时同时上涨。调度能限制并行任务的估算解码量，无法保证整个进程 RSS 一定下降。
- 390 px 三倍屏下，图片下载量比普通 Vite 减少 73.9%，与 P37 一致。两版 FCP 620 → 608 ms、LCP 770 → 778 ms。慢网下 traintocode 的 CLS 仍为 0.257。三种配置各有相同的 9 站报错，以离线 API、脚本或资源缺失为主，未观察到 P38 新增的错误路径。

## 默认配置下的 20 站结果

每站三轮独立 CLI 构建，每轮先用空缓存，再复用同一缓存目录。逐站取中位数，再对时间求和。冷构建变化 -1.7%，12 站更快。热构建变化 -1.9%，15 站更快。每轮合计用于检查方向是否稳定。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 10269 / 15230 / 14973 | 9954 / 10370 / 10174 |
| 站点峰值 RSS 中位数 MiB | 209.2 / 310.2 / 313.2 | 208.0 / 212.2 / 211.9 |
| 站点峰值 RSS 最大值 MiB | 848.1 / 673.2 / 677.6 | 874.7 / 436.4 / 440.5 |
| 第 1 轮合计 | 10384 / 15174 / 15057 | 9981 / 10305 / 10116 |
| 第 2 轮合计 | 11821 / 17572 / 17723 | 11370 / 12352 / 12226 |
| 第 3 轮合计 | 10015 / 14680 / 14434 | 9689 / 10087 / 10131 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 355 / 1063 / 1057 | 358 / 519 / 502 | 325.1 / 673.2 / 677.6 | 324.0 / 356.2 / 355.0 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 426 / 894 / 901 | 430 / 623 / 593 | 392.6 / 639.9 / 635.8 | 392.6 / 410.8 / 414.6 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 188 / 653 / 673 | 185 / 302 / 258 | 130.0 / 262.7 / 263.2 | 131.6 / 157.5 / 149.7 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 180 / 715 / 690 | 179 / 276 / 259 | 134.2 / 318.9 / 319.7 | 134.8 / 193.3 / 180.7 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 424 / 569 / 589 | 452 / 526 / 603 | 270.7 / 301.5 / 306.6 | 268.1 / 281.3 / 290.5 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 396 / 418 / 394 | 382 / 390 / 377 | 236.2 / 233.9 / 234.4 | 233.6 / 240.3 / 236.0 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 258 / 276 / 304 | 252 / 340 / 311 | 159.6 / 165.3 / 165.3 | 158.9 / 165.6 / 167.8 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 876 / 1278 / 1277 | 812 / 918 / 993 | 330.5 / 436.3 / 432.3 | 330.0 / 353.1 / 354.3 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 513 / 664 / 644 | 546 / 633 / 650 | 358.4 / 389.8 / 383.7 | 357.8 / 384.8 / 385.8 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 518 / 551 / 611 | 536 / 545 / 534 | 227.6 / 231.6 / 231.8 | 226.2 / 228.4 / 227.7 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 407 / 421 / 409 | 388 / 402 / 400 | 190.9 / 198.3 / 191.1 | 189.7 / 192.1 / 196.2 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 423 / 406 / 393 | 403 / 421 / 411 | 251.2 / 248.6 / 253.4 | 250.6 / 248.9 / 249.3 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3338 / 2782 / 2579 | 3112 / 2017 / 1917 | 848.1 / 532.6 / 529.1 | 874.7 / 436.4 / 440.5 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 752 / 816 / 880 | 770 / 770 / 773 | 424.0 / 482.4 / 478.2 | 422.8 / 433.6 / 433.4 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 235 / 627 / 632 | 229 / 349 / 350 | 152.3 / 214.6 / 216.4 | 152.3 / 187.0 / 173.7 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 221 / 877 / 823 | 197 / 251 / 244 | 107.5 / 325.5 / 326.0 | 106.7 / 122.2 / 118.9 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 161 / 221 / 221 | 159 / 210 / 197 | 114.5 / 135.7 / 137.0 | 114.4 / 135.5 / 125.6 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 190 / 973 / 900 | 191 / 322 / 304 | 134.5 / 324.4 / 334.4 | 134.1 / 196.0 / 188.7 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 213 / 296 / 294 | 187 / 264 / 238 | 128.9 / 178.7 / 174.0 | 128.9 / 162.7 / 142.2 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 195 / 730 / 702 | 186 / 292 / 260 | 132.0 / 322.0 / 324.1 | 131.9 / 191.1 / 178.8 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 353 / 2944 / 2907 | 333 / 465 / 460 | 188.2 / 565.1 / 558.6 | 190.0 / 216.8 / 216.4 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P38 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

冷构建为三轮主测加五轮独立补测。热构建另开缓存，Vuefolio 和 Sakai 各预热一次后测 12 次，其余项目各预热一次后测 6 次。轮换两版执行顺序。配对差按每轮 P38 减 P37 后取中位数，与分别取中位数后相减的结果可能不同。

| 项目 | 中位数 | 变化 | 配对差 | P38 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| Vuefolio 冷 | 512 → 513.5 | +0.3% | +3.5 | 2/8 | 230.7 → 228.9 |
| Vuefolio 热 | 505 → 502.5 | -0.5% | -7.0 | 7/12 | 229.4 → 228.6 |
| Sakai 冷 | 808.5 → 821.5 | +1.6% | +26.0 | 2/8 | 481.6 → 481.0 |
| Sakai 热 | 775 → 773.5 | -0.2% | -2.5 | 8/12 | 437.3 → 437.2 |
| Portfolio V2 冷 | 1051.5 → 1053.5 | +0.2% | +12.5 | 4/8 | 673.7 → 667.8 |
| Portfolio V2 热 | 540.5 → 529.5 | -2.0% | -19.5 | 4/6 | 356.0 → 354.8 |
| Charan 冷 | 892 → 881 | -1.2% | -13.5 | 5/8 | 639.7 → 631.0 |
| Charan 热 | 921.5 → 927.5 | +0.7% | +16.0 | 3/6 | 416.2 → 416.7 |
| Foxy 冷 | 2495 → 2433 | -2.5% | -93.5 | 6/8 | 535.6 → 529.9 |
| Foxy 热 | 3614 → 3524.5 | -2.5% | -111.5 | 4/6 | 439.7 → 439.0 |

| 固定开销 | 普通 Vite 热构建 | P37 额外耗时 | P38 额外耗时 | P38 提前跳过的模块 |
|---|---|---|---|---|
| Vuefolio | 479 | +26 | +23.5 | 10 |
| Sakai | 757.5 | +17.5 | +16 | 25 |

额外耗时是各自中位数与普通 Vite 的差值，包含 Vite 自身的波动。Vuefolio 依旧复用已加载且版本匹配的 Vue 编译器，Foxy 继续保留 Sass 主题复用。

## 大型样式表

P38 在单次构建中最多保留两个可复用的 PostCSS 语法树。仅当 Vite 提供的内容仍与原始文件相同时使用。跨构建保留压缩后的布局信息和背景图位置，继续使用原有 2 MiB、1,024 条的分析索引。单条布局记录不超过 64 KiB，解压上限为 512 KiB。依赖 Tailwind 的布局仍实时解析。背景图读取当前 URL 和规则，保留完整样式表中其他选择器造成的限制。源码指纹、解析器版本或相关页面元素发生变化时重新分析。

以下是详细报告独立测量的热构建。初始化指插件 setup 阶段，转换为 transform 钩子实际覆盖的时间，可能与其他工作重叠，不能直接相加。

| 项目 | 布局命中 | 背景命中 | 初始化 ms | 转换 ms |
|---|---|---|---|---|
| marynganga/Restaurant-Website-Template | 1 | 1 | 38.9 → 31.9 | 35.1 → 26.6 |
| StartBootstrap/startbootstrap-landing-page | 1 | 1 | 46.1 → 23.3 | 27.5 → 16.8 |
| uideck/play-bootstrap | 2 | 2 | 49.0 → 36.3 | 33.2 → 25.8 |
| faizmalkani/appsite | 1 | 0 | 26.7 → 21.7 | 4.8 → 4.8 |
| JastinXyz/discord-bot-landing-page-web | 1 | 0 | 39.5 → 23.3 | 3.0 → 3.0 |
| StartBootstrap/startbootstrap-agency | 1 | 1 | 45.5 → 26.1 | 29.3 → 16.3 |
| StartBootstrap/startbootstrap-freelancer | 1 | 1 | 44.9 → 23.9 | 16.8 → 3.7 |
| StartBootstrap/startbootstrap-grayscale | 1 | 1 | 40.6 → 20.9 | 31.8 → 18.1 |

## 内存反馈

未命中图片缓存时，编码器在申请解码资源和重新检查等待队列时采集当前进程 RSS 和可用内存。RSS 增量超过两倍初始字节预算后，常规 96 MiB 预算逐步降至最低 64 MiB。初始预算已经不超过 64 MiB 时，不会仅因 RSS 增长继续收紧。若进程限额剩余空间或可用内存不足，还会进一步收紧至已知剩余量的八分之一，最低 16 MiB。预算恢复有 4 MiB 的缓冲，完全恢复时立即放开。已经启动的任务不会中断。单张超出预算的候选可独占执行。

下表是详细报告模式的一轮冷构建。调度采样覆盖 Node、框架和原生内存，可能错过渲染阶段或两个采样点之间的峰值。全文其他 RSS 列均使用完整进程峰值。

| 项目 | 初始 → 最低预算 MiB | 解码预估峰值 MiB | 采样最高 RSS MiB | 采样次数 | 收紧后额外等待 | 热构建采样 |
|---|---|---|---|---|---|---|
| Vuefolio | 96.0 → 96.0 | 0.0 | 0.0 | 0 | 0 | 0 |
| Sakai | 96.0 → 96.0 | 4.0 | 391.0 | 2 | 0 | 0 |
| Portfolio V2 | 96.0 → 64.0 | 83.5 | 585.5 | 10 | 0 | 0 |
| Charan | 96.0 → 64.0 | 63.5 | 566.9 | 13 | 0 | 0 |
| Foxy | 96.0 → 96.0 | 18.3 | 483.3 | 31 | 0 | 0 |

### 低内存对照

单独模拟 `process.availableMemory()` 返回 384 MiB，每站各版三组冷热构建。两版均施加相同信号。未对操作系统设置实际内存硬上限，不能将结果解释为可在 384 MiB 容器完成构建。

| 项目 | 冷构建 | 变化 | 配对差 | P38 更快 | 冷峰值 RSS MiB | 热构建 | 热峰值 RSS MiB | P38 并行方案峰值 |
|---|---|---|---|---|---|---|---|---|
| Sakai | 813 → 849 | +4.4% | +34.0 | 1/3 | 483.5 → 483.3 | 769 → 777 | 438.0 → 437.3 | 1 |
| Portfolio V2 | 2112 → 2101 | -0.5% | -5.0 | 2/3 | 577.7 → 585.9 | 529 → 563 | 356.2 → 356.6 | 2 |
| Charan | 1130 → 1171 | +3.6% | +1.0 | 1/3 | 635.9 → 645.8 | 657 → 643 | 414.6 → 415.5 | 2 |
| Foxy | 2902 → 3004 | +3.5% | +55.0 | 0/3 | 523.1 → 538.1 | 2056 → 1929 | 441.9 → 442.4 | 2 |

初版反馈机制在初始预算只有 48 MiB 时仍会因进程 RSS 增长而再次收紧至 32 MiB。Charan 在相同信号下三轮均慢于 P37，中位数从 1,621 升至 1,985 ms。峰值 RSS 中位数从 607.9 升至 623.1 MiB。表中使用修正后重跑的成对结果，旧数据保存在 `initialLimited`。两组的机器负载不同，应在组内比较。

### 构建中途内存压力

另做 24 次构建。RSS 达到 440 MiB 后，实验脚本将 Node 可用内存信号调为 192 MiB，低于该值则沿用真实读数。两版使用同一脚本。该实验只模拟可用内存，表中 RSS 仍取实际进程峰值。每个项目每版三轮冷、热构建，列出冷构建中位数和 P38 各轮反馈等待次数。

| 项目 | 冷构建 | 变化 | 配对差 | P38 更快 | 冷峰值 RSS MiB | 额外等待次数 |
|---|---|---|---|---|---|---|
| Portfolio V2 | 1180 → 1863 | +57.9% | +679.0 | 0/3 | 663.7 → 697.8 | 7 / 7 / 7 |
| Charan | 1157 → 1798 | +55.4% | +508.0 | 0/3 | 640.0 → 607.3 | 4 / 5 / 6 |

## 缓存与构建一致性

- 含额外对照的 21 站，详细报告模式热构建共重新编码 0 次，加载 Sharp 0 次。原有 P37 缓存直接交给 P38 构建，重新编码 0 次，命中 132 个候选。旧索引缺少通道信息时采用四通道保守估算。
- Sakai 和 Foxy 各在独立副本改一处 Vue 图片引用，Foxy 再改一次 Sass 主题色，保持源码长度和修改时间不变。每次修改后，复用缓存的产物和引用记录与独立冷构建相符，还原后与初始构建相符。
- 19 个项目的 P37 与 P38 完整目录 SHA-256 相同。另两站只对 Portfolio V2 的 sitemap 更新时间、Foxy 的 Vue 作用域 ID 与关联入口文件名做规范化，随后逐文件校验通过。20 站共 433 个图片文件的相对路径及 SHA-256 完全一致。所有被测构建均与各自用于浏览器测试的版本核对。
- 默认配置主测计入 378 次 CLI 构建，另有 78 次固定开销热构建组、42 次热构建组、50 次补充冷构建。详细报告对照 84 次，低内存模式对照 48 次，旧版缓存升级 21 次。版本对照采用串行计时，轮换执行顺序。文件搬移、校验和跨浏览器测试不计入 CLI 耗时。

常规环境与中途压力实验启动预算为 96 MiB。最后修正只改变初始预算低于 96 MiB 时的反馈上限。主测与中途压力实验保留原始配对计时，另用最终代码完整重跑 21 站详细模式冷、热构建及 P37 缓存升级，核对产物与引用记录。移动端测量使用经核对的首轮产物。

## 移动端

下载量指滚动前 20 站合计的压缩传输量。每个站点和设备取三次中位数，再求各站 FCP、LCP、CLS 的中位数。最后一列另列出最高站点 CLS。

- 在 360、412、430 px 三倍屏及 412 px 低 DPR 档，逐站图片下载量中位数一致。Foxy 的总下载量相差 3 字节，该站构建间的 Vue 作用域 ID 不固定。
- 390 px 慢网下 React Portfolio 的首屏图片下载量为 352,463 → 369,039 字节。有几张图片的完成时间跨过采样点。两版 6 次访问在滚动并等待加载后均为 369,039 字节，见 `afterImageBytes`。
- 360 px 下 traintocode 项目的 P37 三次 CLS 为 0.216、0、0.216，P38 为 0、0、0。该站产物哈希完全一致，不能认为本次构建优化修复了页面偏移。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 674 / 642 / 624 | 772 / 730 / 706 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.21595 / 0.02395 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 626 / 620 / 608 | 826 / 770 / 778 | 0.00000 / 0.00000 / 0.00000 | 0.85954 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 652 / 638 / 638 | 862 / 782 / 782 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.03422 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 656 / 646 / 620 | 848 / 780 / 754 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 30.999 / 10.651 / 10.668 | 27.950 / 7.593 / 7.609 | 1240 / 1232 / 1218 | 1646 / 1554 / 1546 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.25696 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 662 / 638 / 628 | 860 / 794 / 772 | 0.00000 / 0.00000 / 0.00000 | 0.85952 / 0.03431 / 0.03422 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P38 离线检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 812 / 800 / 808 | 812 / 800 / 808 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1004 / 976 / 960 | 1252 / 1228 / 1216 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 840 / 740 / 748 | 840 / 740 / 748 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 468 / 196 / 196 | 4432 / 1384 / 1388 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 668 / 664 / 652 | 668 / 664 / 652 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 672 / 660 / 648 | 672 / 660 / 648 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 372 / 372 / 372 | 372 / 372 / 372 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1836 / 1768 / 1784 | 3216 / 2364 / 2376 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 960 / 972 / 908 | 960 / 972 / 908 | 0.00039 / 0.00057 / 0.00039 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 576 / 556 / 556 | 576 / 556 / 556 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 312 / 312 / 308 | 312 / 312 / 308 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1128 / 1132 / 1096 | 1128 / 1132 / 1096 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1500 / 1432 / 1432 | 2388 / 1864 / 1864 | 0.85954 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 792 / 756 / 748 | 1380 / 984 / 980 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 584 / 580 / 568 | 1440 / 1392 / 1388 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 568 / 528 / 524 | 568 / 528 / 524 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 444 / 352 / 348 | 444 / 352 / 360 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 528 / 220 / 212 | 1940 / 948 / 944 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 536 / 196 / 192 | 536 / 268 / 276 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 528 / 212 / 216 | 528 / 212 / 216 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 504 / 520 / 512 | 5280 / 520 / 512 | 0.00236 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p37 | 6 | 27 | 27 |
| p38 | 6 | 27 | 27 |

| 离线报错站点 | 三种配置均出现的问题（最多三项） |
|---|---|
| CharanMunur/Portfolio | `404 /api/github`、`404 /api/visitors` |
| ryanbalieiro/react-portfolio-template | `script error` |
| ryanbalieiro/vue-agency-landing-page-template | `script error` |
| uideck/play-bootstrap | `404 /assets/images/logo/logo-2.svg`、`broken local image` |
| faizmalkani/appsite | `404 /iron-a11y-keys-behavior/iron-a11y-keys-behavior.html`、`404 /iron-flex-layout/classes/iron-flex-layout.html`、`404 /iron-icon/iron-icon.html` |
| JastinXyz/discord-bot-landing-page-web | `script error` |
| StartBootstrap/startbootstrap-agency | `script error` |
| StartBootstrap/startbootstrap-freelancer | `script error` |
| StartBootstrap/startbootstrap-grayscale | `script error` |

## 画质和兼容性

- 54 个衍生图片样本均通过程序校验。其中 50 张 PNG 按目标尺寸比较可见 RGBA，4 张照片通过分块相似度检查，30 份带 ICC 的样本另外检查色彩配置和关闭色彩管理后的输出。最大宽高比相对误差约 0.19%。没有进行主观盲测。
- Chromium、Firefox、WebKit 对 P37 与 P38 进行了 126 次页面访问，核对样式、节点、图片、页面错误和本地资源问题。HooBank 和 Charan 另有 12 次 Firefox 懒加载图片解码复核。详见 `lazyDecode`。
- macOS ARM64 通过类型检查、格式检查、376 项单元和构建测试、119 项 Chromium、106 项 WebKit 和 106 项 Firefox 测试。Firefox 初次运行时发现视口切换时序问题。导航前先验证模拟视口与 DPR 后，保留所有布局和资源请求断言，13 项布局和切换测试通过，完整 Firefox 套件复跑通过。
- Linux ARM64 本地虚拟机的 Node 22.22.2 与 24.24.0 各通过 146 项测试。离线安装本地包验证 Vite 7.3.8、8.4.4、React、Vue、原生 HTML 和可选 Sharp 缺失及恢复。未执行远程 CI、Linux x64、Windows、真机或生产网络验证。

## 测量边界

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用已适配 Vite 的同一批项目副本。接入只改 `vite.config.ts`，性能测量未更改业务代码。冷构建使用新的 Vite 和插件缓存目录，保留操作系统文件缓存。热构建是新进程复用磁盘缓存，并非 HMR。RSS 取 `process.resourceUsage().maxRSS`，包含框架、Node、线程和原生库。
- Chromium 159，本地 gzip，外部请求拦截，视口高 823 px，CPU 降速 4 倍。常规下行 500 KB/s、延迟 80 ms，慢网 200 KB/s、150 ms。六档共独立采样 1,134 次，每档每站每种配置各三次，含额外对照。样本使用首轮冷构建的实际输出。每个样本使用独立的浏览器上下文。390 px 常规网络单独采用 8 路并行。其余五档共享不超过 11 个浏览器进程，部分时段与回归测试重叠。首次高负载试跑的样本整批排除，不计入汇总。慢网的部分大文件通过独立队列测量，其中 3 个普通 Vite 样本被两个队列同时采集，每个样本只纳入最后完成的一份记录。浏览器调度、外部服务不可用和机器负载会影响首屏时间。两版前端产物没有实质变化，不宜将时间差直接归因于构建调度。
