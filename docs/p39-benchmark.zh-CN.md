# AssetTally P39 原生内存诊断与 React 增量分析

沿用 P38 的 20 个固定版本开源项目，覆盖 React 6 站、Vue 6 站和原生 HTML 8 站。HooBank 为额外对照，不计入汇总。[逐轮数据、仓库版本和源码指纹](./p39-samples.json)

接入仍只需在 `vite.config.ts` 中注册 `assetTally()`。下面的三项对比按 **普通 Vite / P38 / P39** 排列。两项对比按 **P38 → P39** 排列。时间单位为 ms。MB 使用十进制，MiB 使用二进制。

## 主要发现

- 模拟构建途中内存骤降，Portfolio V2 冷构建中位数下降 29.4%，Charan 下降 36.6%，各 5 轮都更快。Portfolio V2 的峰值 RSS 减少 8.8 MiB，Charan 增加 44.8 MiB。启动时就处于低内存模式的两站变化都在 1% 以内。
- 20 站主测按站点中位数汇总，冷构建减少 51 ms，热构建减少 62 ms。三个热构建轮次分别节省 107、98、35 ms。单站差异可能大于整体变化。
- shadcn 的依赖图命中从 1 增至 29。独立复测时，shadcn 和 React Portfolio 热构建分别减少 15、104 ms。React Portfolio 在三轮主测中冷、热构建反而增加 42、25 ms，速度收益不稳定。Foxy 主测热构建比普通 Vite 少 1,263 ms。Vuefolio 独立复测比普通 Vite 多 30 ms。
- 390 px 三倍屏下，P38 与 P39 的图片传输量相同，相对普通 Vite 降低 73.9%。FCP 和 LCP 的站点中位数分别相差 2、4 ms。没有证据表明本次改动改变了页面加载性能。

## 默认配置下的 20 站结果

每站三轮独立 CLI 构建，每轮先用空缓存，再复用同一缓存目录。逐站取中位数，再对时间求和。冷构建变化 -0.4%，12 站更快。热构建变化 -0.6%，12 站更快。每轮合计用于检查方向是否稳定。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 9685 / 14239 / 14188 | 9607 / 9619 / 9557 |
| 站点峰值 RSS 中位数 MiB | 208.2 / 314.6 / 315.0 | 207.3 / 212.4 / 210.1 |
| 站点峰值 RSS 最大值 MiB | 835.4 / 667.8 / 654.7 | 861.4 / 438.8 / 439.3 |
| 第 1 轮合计 | 9753 / 14215 / 14060 | 9549 / 9681 / 9574 |
| 第 2 轮合计 | 9586 / 14210 / 14094 | 9582 / 9634 / 9536 |
| 第 3 轮合计 | 9787 / 14421 / 14508 | 9984 / 9727 / 9692 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 348 / 1046 / 1034 | 355 / 487 / 462 | 328.2 / 667.8 / 654.7 | 326.5 / 355.7 / 351.3 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 420 / 876 / 850 | 415 / 583 / 570 | 392.3 / 635.4 / 630.6 | 391.7 / 410.8 / 406.2 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 178 / 606 / 614 | 180 / 241 / 251 | 129.6 / 259.8 / 262.0 | 129.7 / 149.8 / 149.6 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 179 / 696 / 689 | 194 / 250 / 243 | 134.1 / 319.7 / 318.7 | 135.0 / 180.1 / 180.2 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 424 / 565 / 561 | 419 / 516 / 488 | 266.5 / 309.5 / 311.4 | 271.0 / 288.0 / 281.7 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 374 / 380 / 367 | 353 / 371 / 369 | 234.2 / 235.6 / 237.3 | 235.2 / 234.3 / 237.4 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 236 / 263 / 273 | 239 / 258 / 257 | 157.7 / 165.0 / 163.6 | 160.1 / 163.6 / 163.7 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 808 / 1156 / 1198 | 729 / 923 / 948 | 329.4 / 432.9 / 424.4 | 329.0 / 354.2 / 353.3 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 494 / 622 / 599 | 496 / 597 / 599 | 359.6 / 382.8 / 387.0 | 360.4 / 383.9 / 380.5 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 473 / 496 / 492 | 498 / 494 / 491 | 226.4 / 228.5 / 227.6 | 226.3 / 228.3 / 229.5 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 367 / 406 / 396 | 355 / 378 / 367 | 189.9 / 196.8 / 190.9 | 188.3 / 196.6 / 190.8 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 374 / 382 / 398 | 372 / 377 / 381 | 248.0 / 250.3 / 248.5 | 248.9 / 250.2 / 251.4 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3125 / 2427 / 2420 | 3128 / 1883 / 1865 | 835.4 / 533.2 / 541.4 | 861.4 / 438.8 / 439.3 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 748 / 860 / 832 | 750 / 758 / 771 | 421.0 / 483.4 / 475.0 | 422.9 / 435.6 / 439.0 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 236 / 609 / 619 | 225 / 333 / 325 | 152.5 / 216.5 / 218.1 | 152.0 / 174.0 / 173.1 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 189 / 802 / 805 | 184 / 224 / 224 | 107.1 / 324.6 / 325.0 | 107.2 / 118.4 / 118.8 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 159 / 211 / 213 | 157 / 193 / 194 | 114.1 / 136.6 / 135.9 | 114.1 / 125.6 / 125.1 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 191 / 859 / 863 | 185 / 279 / 283 | 134.4 / 331.6 / 328.5 | 134.0 / 179.1 / 187.0 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 180 / 281 / 273 | 180 / 229 / 227 | 128.9 / 173.0 / 173.1 | 128.8 / 141.8 / 141.5 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 182 / 696 / 692 | 193 / 245 / 242 | 131.5 / 321.6 / 321.1 | 132.0 / 177.8 / 178.9 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 322 / 2889 / 2906 | 324 / 441 / 417 | 192.6 / 561.3 / 557.6 | 191.0 / 217.3 / 214.2 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P39 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

React 四站使用三轮主测加四轮额外冷构建。热构建另开缓存，预热一次后测 6 至 7 次。按站点与轮次轮换版本顺序，配对差为同一轮 P39 减 P38 后取中位数。Vuefolio 和 Foxy 冷构建只使用三轮主测。

| 项目 | 中位数 | 变化 | 配对差 | P39 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| shadcn 冷 | 593 → 579 | -2.4% | -10.0 | 6/7 | 309.9 → 306.4 |
| shadcn 热 | 524 → 509 | -2.9% | -23.0 | 5/7 | 283.3 → 284.6 |
| React Portfolio 冷 | 1236 → 1198 | -3.1% | -8.0 | 4/7 | 433.9 → 429.5 |
| React Portfolio 热 | 1017 → 913 | -10.2% | -59.0 | 6/7 | 352.6 → 352.2 |
| Portfolio V2 冷 | 1054 → 1048 | -0.6% | -3.0 | 5/7 | 671.4 → 667.9 |
| Portfolio V2 热 | 521 → 482.5 | -7.4% | -30.0 | 6/6 | 358.7 → 349.6 |
| Charan 冷 | 891 → 860 | -3.5% | -16.0 | 6/7 | 635.4 → 633.1 |
| Charan 热 | 595.5 → 588 | -1.3% | -10.5 | 4/6 | 414.0 → 408.9 |
| Vuefolio 冷 | 496 → 492 | -0.8% | -1.0 | 2/3 | 228.5 → 227.6 |
| Vuefolio 热 | 537 → 533 | -0.7% | -12.0 | 5/7 | 230.2 → 228.9 |
| Foxy 冷 | 2427 → 2420 | -0.3% | -7.0 | 3/3 | 533.2 → 541.4 |
| Foxy 热 | 1970.5 → 1885 | -4.3% | -79.0 | 6/6 | 438.7 → 436.0 |

| 预热后性能 | 普通 Vite | P38 | P39 | P39 相对 Vite |
|---|---|---|---|---|
| React Portfolio | 794 | 1017 | 913 | +119 |
| shadcn | 435 | 524 | 509 | +74 |
| Vuefolio | 503 | 537 | 533 | +30 |

## React 增量分析

按源文件完整内容和分析模式复用结果。只有不影响父布局的 JSX 模块才可以跳过父布局扫描。命中后仍按当前 Vite 配置解析依赖，具名导入改指 JS 或 TS 再导出模块时重新分析。缩略图绑定只保存相对样式路径、静态字段和选择器，重新判断同名冲突并读取当前样式。JSON 文件和图片元数据继续从当前项目读取。保留原来的缓存容量和组件分析上限。

插件构建时预打包 Babel 的三个公开访问器，保留第三方许可。组件转发和 JSON 分析模块按需加载。本地 npm 压缩包从 211.1 增至 261.2 KiB，其中预构建文件约 253 KiB（未压缩）。网站产物无需加载这些依赖。

详细报告单独运行一轮。初始化与依赖图的单位为 ms，依赖图计时包含在初始化中。Vite 同期加载 Tailwind、Sass 等依赖，不能把整段耗时归给插件。

| 项目 | 缓存 | 初始化 | 依赖图 | 图命中 | P39 跳过父级扫描 | P39 绑定复用 |
|---|---|---|---|---|---|---|
| React Portfolio | 冷 | 122.1 → 115.1 | 69.1 → 71.5 | 0 → 0 | 0 | 0 |
| React Portfolio | 热 | 104.6 → 90.7 | 50.3 → 48.4 | 83 → 84 | 0 | 1 |
| shadcn | 冷 | 143.9 → 137.9 | 36.9 → 38.1 | 0 → 0 | 0 | 0 |
| shadcn | 热 | 81.0 → 125.1 | 36.4 → 20.6 | 1 → 29 | 26 | 2 |
| Portfolio V2 | 冷 | 112.5 → 96.3 | 61.8 → 60.6 | 0 → 0 | 0 | 0 |
| Portfolio V2 | 热 | 105.5 → 76.5 | 55.9 → 40.5 | 2 → 15 | 9 | 0 |
| Charan | 冷 | 153.9 → 210.5 | 133.0 → 185.7 | 0 → 0 | 0 | 0 |
| Charan | 热 | 141.4 → 125.9 | 120.2 → 102.9 | 9 → 32 | 18 | 1 |

另做 5 轮 React Portfolio 交错对照。P38、P39、同时分析两份 Sass 的实验版冷构建中位数分别为 1,192、1,163、1,223 ms，热构建分别为 965、936、933 ms。实验版冷构建变慢且峰值 RSS 从 423.9 升至 433.5 MiB，未采用。

## 内存压力调度

调度器继续同时控制像素数和估算解码字节。初始预算大于 48 MiB 且有实时可用内存读数时，允许在参考值以上有限并行。允许的总量取初始预算、64 MiB、可用量的三分之一、可用量减去 128 MiB、已知容器剩余空间的八分之一中的最小值。若该值不高于保守参考值，保持原策略。已开始的工作不撤销，超大任务可独占队列。

两版各跑 5 轮中途压力和 3 轮低内存启动，每轮一次冷构建和一次热构建。中途压力由相同的测试脚本注入，当进程 RSS ≥ 440 MiB 时让 Node 报告可用量 192 MiB。低内存启动时始终报告可用量 384 MiB。**没有设置操作系统内存硬限制**。RSS 为实际进程峰值，不能据此推断在 192 MiB 容器中可以构建。

| 项目 | 信号 | 冷构建 | 变化 | 配对差 | P39 更快 | 冷峰值 RSS MiB | 热构建 | 热峰值 RSS MiB |
|---|---|---|---|---|---|---|---|---|
| Portfolio V2 | 中途收紧 | 1723 → 1217 | -29.4% | -511.0 | 5/5 | 662.9 → 654.1 | 515 → 486 | 357.7 → 354.9 |
| Charan | 中途收紧 | 1383 → 877 | -36.6% | -503.0 | 5/5 | 591.4 → 636.2 | 612 → 576 | 413.9 → 409.5 |
| Portfolio V2 | 低内存启动 | 2104 → 2123 | +0.9% | +20.0 | 0/3 | 577.4 → 575.4 | 515 → 483 | 359.9 → 352.7 |
| Charan | 低内存启动 | 1112 → 1109 | -0.3% | -9.0 | 2/3 | 639.9 → 632.2 | 606 → 585 | 418.4 → 406.1 |

### 压力实验中的内存来源

在每次实际编码前后采样，取 RSS 最大的那个采样点记录快照。下表为 5 轮中途压力冷构建中位数，容量为 MiB。RSS 覆盖整个进程，堆、外部内存和 ArrayBuffer 只对应编码线程。ArrayBuffer 属于外部内存，Sharp 缓存仅覆盖部分原生分配。解码预留是估算值。这些列存在重叠，不能相加或用 RSS 减堆内存估算 Sharp 的占用。

| 项目 | 采样 RSS | JS 堆 | 外部 | ArrayBuffer | Sharp 缓存 | 解码预留 | 共享缓冲区 |
|---|---|---|---|---|---|---|---|
| Portfolio V2 | 612.5 | 7.0 | 59.3 | 18.3 | 32.0 | 8.9 | 4.5 |
| Charan | 574.9 | 7.3 | 59.0 | 10.8 | 39.0 | 3.9 | 0.0 |

| 项目 | 最低参考 → 有效预算 MiB | 反馈等待次数 P38 → P39 | P39 额外并行次数 | 累计资源等待 ms |
|---|---|---|---|---|
| Portfolio V2 | 24 → 64 | 7 → 6 | 7 | 536.0 |
| Charan | 24 → 64 | 6 → 0 | 8 | 0.0 |

等待时间按任务累计，可能大于实际构建耗时。缓存命中无需采样。调度策略不能保证 RSS 一定降低。

另做 3 轮中途压力对照。将参考预算以上的任务限制为最多两个后，Charan 从 885 增至 1,070 ms，峰值 RSS 从 639.8 降至 623.8 MiB。Portfolio V2 从 1,265 增至 1,357 ms，峰值 RSS 从 654.8 升至 670.4 MiB。因此 P39 保留按解码量限制并发的方案。两项实验只涉及临时副本，原始数据位于 `experiments`。

### Linux 实际内存上限

在本地 Linux ARM64 虚拟机内，为每组单独设置 cgroup v2 的 `memory.max`。用 Vite 构建两个原生 HTML 样例，分别引用 Charan 的 6 张 PNG 和 Portfolio V2 的 3 张 PNG、2 张 JPEG。仅在插件中指定 `sizes: "100vw"` 及候选宽度 640/1120、608/1072。原始项目使用的图片策略不同。两张 JPEG 在这个 HTML 配置下保留原图。结果只适用于这组材料与配置。

各组冷、热构建各一次。缓存目录放在项目内，按项目、Node 和内存档位分隔。试跑时项目外的路径触发了 `.assettally/cache` 回退，第二个档位误用前一档缓存，已剔除并重跑。正式结果每组均命中低内存策略，冷热产物 ID 一致，热构建重新编码和 OOM kill 都是 0。cgroup 峰值覆盖同组冷热构建，与进程 RSS 的记账口径不同。

| Node | 样例图片 | 上限 MiB | 组峰值 MiB | 冷 RSS MiB | 热 RSS MiB | 优化图片 |
|---|---|---|---|---|---|---|
| v22.22.2 | Charan | 768 | 415.9 | 468.9 | 140.5 | 6 |
| v22.22.2 | Portfolio V2 | 768 | 421.8 | 462.9 | 159.7 | 3 |
| v22.22.2 | Charan | 512 | 387.0 | 441.6 | 131.2 | 6 |
| v22.22.2 | Portfolio V2 | 512 | 425.2 | 465.5 | 155.1 | 3 |
| v24.24.0 | Charan | 768 | 394.0 | 447.0 | 142.6 | 6 |
| v24.24.0 | Portfolio V2 | 768 | 400.4 | 452.1 | 164.0 | 3 |
| v24.24.0 | Charan | 512 | 388.0 | 444.8 | 134.1 | 6 |
| v24.24.0 | Portfolio V2 | 512 | 454.5 | 494.7 | 156.9 | 3 |

## 产物与缓存一致性

- 21 个项目均通过 P38 与 P39 的引用清单比对，复用 P38 缓存时重新编码 0 次，命中 132 个候选。P39 详细报告热构建加载 Sharp 0 次，调度采样 0 次。
- 第一轮冷构建的 19 个项目两版产物摘要完全相同。Portfolio V2 的 sitemap 时间戳和 Foxy 的 Vue 作用域 ID 及关联脚本文件名规范化后再逐文件核对。20 站共 433 份图片文件按路径和内容比对一致。
- 主测 378 次 CLI 构建，另有 32 次补充冷构建、114 次预热与重复构建、84 次详细报告构建、21 次旧缓存验证及 64 次内存压力构建。主测串行执行，计时不含后续比对和浏览器回放。详细报告中 部分构建与短时单测有重叠，详细计时只作为定位参考。

## 移动端

390 px 三倍屏每站每个版本各测三次，其他五个档位各做一次冒烟测试。分别计算每个站点的中位数后，对下载总字节数、图片字节数求和，对 FCP、LCP 和 CLS 取站点中位数。下载量在滚动前采集。P38 和 P39 的页面及图片内容一致，渲染时序差异不能解释为构建调度对页面速度有直接影响。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 610 / 614 / 626 | 740 / 684 / 696 | 0.00000 / 0.00000 / 0.00000 | 0.85963 / 0.02403 / 0.02403 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 632 / 610 / 612 | 820 / 758 / 762 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 630 / 628 / 628 | 838 / 774 / 774 | 0.00000 / 0.00000 / 0.00000 | 0.85969 / 0.03431 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 650 / 634 / 626 | 838 / 774 / 788 | 0.00000 / 0.00000 / 0.00000 | 0.85942 / 0.31031 / 0.03638 |
| 390 ×3 慢网 | 31.049 / 10.645 / 10.645 | 28.000 / 7.587 / 7.587 | 1240 / 1214 / 1204 | 1630 / 1544 / 1532 | 0.00000 / 0.00000 / 0.00000 | 0.85952 / 0.03157 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 660 / 622 / 634 | 838 / 780 / 780 | 0.00000 / 0.00000 / 0.00000 | 0.85972 / 0.03431 / 0.03431 |

traintocode 在 430 px 下首次测得 P38 的 CLS 为 0.310，P39 为 0。单独补测两轮，三版均为 0。390 px 慢网下 P39 首次为 0.257，补测两轮三版均为 0.257。这是可复现的慢网偏移，现有调度改动未消除该问题。补测只用于核实波动，单独保存在 `experiments.r8Repeat`，未替换上述读数。

390 px 主测的 20 个站点中，三种配置均有相同的 9 站离线报错。未发现 P39 新增错误。以下包含所有站点的实际读数，包括有错误或无法判定的样本。

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P39 离线检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 804 / 776 / 792 | 804 / 776 / 792 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 988 / 984 / 964 | 1236 / 1232 / 1216 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 836 / 740 / 732 | 836 / 740 / 732 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 468 / 196 / 196 | 4432 / 1380 / 1384 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 684 / 660 / 648 | 684 / 660 / 648 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 692 / 644 / 644 | 692 / 644 / 644 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 372 / 376 / 372 | 372 / 376 / 372 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1836 / 1768 / 1780 | 3236 / 2368 / 2372 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 988 / 896 / 916 | 988 / 896 / 916 | 0.00039 / 0.00038 / 0.00038 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 568 / 560 / 544 | 568 / 560 / 544 | 0.01158 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 312 / 308 / 308 | 312 / 308 / 308 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1104 / 1140 / 1120 | 1104 / 1140 / 1120 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1516 / 1420 / 1436 | 2428 / 1868 / 1868 | 0.85960 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 784 / 744 / 736 | 1368 / 972 / 972 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 580 / 576 / 580 | 1448 / 1392 / 1392 | 0.03166 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 564 / 532 / 524 | 564 / 532 / 524 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 444 / 356 / 360 | 444 / 356 / 360 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 520 / 212 / 212 | 1940 / 944 / 944 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 544 / 192 / 192 | 544 / 272 / 272 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 532 / 220 / 216 | 532 / 220 / 216 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 504 / 524 / 520 | 5284 / 524 / 520 | 0.00236 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p38 | 6 | 27 | 27 |
| p39 | 6 | 27 | 27 |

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
- Chromium、Firefox、WebKit 对 P38 与 P39 进行了 126 次页面访问，核对样式、节点、图片、页面错误和本地资源问题。HooBank 和 Charan 另有 12 次 Firefox 懒加载图片解码复核。详见 `lazyDecode`。
- macOS ARM64 通过类型检查、格式检查、386 项单元与构建测试，以及 Chromium 119 项、Firefox 106 项、WebKit 106 项浏览器测试。Linux ARM64 本地虚拟机在 Node 22.22.2 和 24.24.0 各通过 156 项回归。
- 从本地 tgz 离线安装，验证 Vite 7.3.8 与 8.4.4 下 React、Vue、原生 HTML 项目，以及 Sharp 缺失与恢复。Vite 8 旧式 CommonJS 项目夹具在缺少 `type: "module"` 时发出原生配置加载器兼容性警告，当前默认配置加载正常。未验证远程 CI、Linux x64、Windows、真机或线上流量。

## 测量边界

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用已适配 Vite 的同一批项目副本。只改 `vite.config.ts` 接入，保留业务代码。冷构建各用新的 Vite 和插件缓存目录，保留操作系统文件缓存。热构建是新进程复用磁盘缓存。完整 CLI 耗时包括 Node 启动、Vite、插件、写盘和进程退出。RSS 取 `process.resourceUsage().maxRSS`，不包括独立子进程。
- 默认构建按站点、轮次和冷热阶段轮换版本顺序，串行计时。详细报告使用独立缓存。Bootstrap、Tailwind、Sass 和 Vite 的初始化可与插件计时重叠。时间差小于重复测试波动时，仅作方向参考。
- Chromium 159 本地离线回放，每次新建浏览器上下文，模拟 4 倍 CPU 降速。标准网络为下行 500 KB/s、上行 125 KB/s、延迟 80 ms，慢网为 200 KB/s、75 KB/s、150 ms。视口高度 823 px。页面内脚本、过渡、异步加载和外部请求拦截可能影响绘制及布局数据。主屏测试并发 8 个浏览器，部分时间与单元测试重叠。其余档位并发 7 个浏览器，与兼容性测试重叠，结果仅用于回归对照。离线错误纳入统计，不推断线上 Core Web Vitals。
