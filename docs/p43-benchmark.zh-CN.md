# AssetTally P43 构建归因与本地性能报告

沿用 P42 的 20 个固定版本开源项目，React 6 站、Vue 6 站、原生 HTML 8 站。额外对照 HooBank 不计入汇总。[逐轮数据、源码指纹和项目版本](./p43-samples.json)

三项对比均按 **普通 Vite / P42 / P43** 排列，两项对比按 **P42 → P43** 排列。时间单位为 ms。MB 为十进制，MiB 为二进制。

## 结论

- React Portfolio 7 轮默认冷构建全部更快。中位数从 1,013 降至 921 ms（−9.1%），主进程峰值 RSS 中位数从 352.2 增至 359.2 MiB。
- 两组 20 轮热构建的 P95 从 1,030 降到 940 ms、从 1,010 降到 983 ms。两组 MAD 均下降。三模式批次 P43 第 16 次热构建出现 1,281 ms 的慢样本，超过 P42 最慢的 1,047 ms。该轮是默认配置，没有开启细分计时，无法确定单次异常原因。
- 20 站逐站中位数合计，冷构建 14,407 → 14,252 ms（−1.1%），热构建 9,905 → 9,865 ms（−0.4%）。逐轮合计再取中位数时，热构建反而多 45 ms。整体差异较小，收益集中在特定项目。
- P43 与 P42 的图片和站点体积一致，移动端下载量的改善来自此前已有的图片优化。新版报告把运行时下载量和磁盘占用分开展示。390 px 三倍屏的 20 站下载量合计从普通 Vite 的 32.414 MB 降到 10.826 MB，磁盘产物从 72.228 MB 增至 74.435 MB。

## React Portfolio

每批从空缓存开始，多个批次相互独立。连续热 A 在一次预热后取 7 轮，连续热 B 为独立 20 轮。三模式批次再加普通 Vite，每组预热后跑 20 轮。均为新进程。中位绝对偏差（MAD）反映典型波动，P95 按升序第 19 个值计算，仅用于 20 轮复测。

| 批次 | 次数 | 耗时中位数 P42 → P43 | MAD P42 → P43 | 同轮差中位数 | P43 更快 |
|---|---|---|---|---|---|
| 主测热 | 3 | 951 → 928 | 28 → 4 | -19 | 2/3 |
| 连续热 A | 7 | 902 → 872 | 47 → 15 | -63 | 6/7 |
| 连续热 B | 20 | 959 → 903 | 31.5 → 20 | -52 | 17/20 |
| 三模式热 | 20 | 919 → 869.5 | 32 → 16 | -44.5 | 16/20 |
| 详细冷 | 7 | 1095 → 968 | 14 → 38 | -119 | 7/7 |
| 详细热 | 7 | 985 → 880 | 48 → 18 | -109 | 6/7 |

七轮详细冷构建，主进程峰值 RSS 中位数 353.0 → 357.9 MiB。P43 编码子进程在最后一次回复时的峰值中位数为 147.3 MiB。将编码期间父子进程分别记录的高水位相加，再和主进程最终高水位取较大值，逐轮取中位数得到 406.5 MiB。该估算可能重复计算共享内存，未采集子进程最后回复到退出之间的变化，也未计入 Sass 等其他进程。无法据此断言整机峰值降幅。

大规模 JSX、JSON 和 Sass 项目按已有分析命中情况区分冷、热路径。文件元信息检查最多 24 路，布局校验最多三路。仅在冷构建、已核实 sass-embedded、至少 6 路 CPU、主进程 RSS 低于 384 MiB 且可用内存充足时，允许最多两次独立布局探测重叠。热构建修改主题后的多处缓存失效仍按顺序重编译。

该项目 78 个样式文件引用同一主题。插件只在当次构建内复用独立且可验证的样式，保留主题产生的规则，并校验依赖和二次编译输出。7 轮详细冷构建复用样式数的中位数为 35。7 轮详细冷构建的并发探测峰值均从 1 增至 2，冷构建每次执行 3 次缩略图探测，热构建每次命中 3 次，未重编译这些探测。

| 热构建批次 | 版本 | 中位数 | MAD | P95 | 最慢 | 最快 |
|---|---|---|---|---|---|---|
| 两模式 | p42 | 959 | 31.5 | 1030 | 1063 | 907 |
| 两模式 | p43 | 903 | 20 | 940 | 995 | 842 |
| 三模式 | vite | 752 | 22 | 854 | 871 | 728 |
| 三模式 | p42 | 919 | 32 | 1010 | 1047 | 855 |
| 三模式 | p43 | 869.5 | 16 | 983 | 1281 | 800 |

| 详细热构建阶段 | P42 中位数 | P43 中位数 | P42 最大 | P43 最大 |
|---|---|---|---|---|
| graph | 52.6 | 50.7 | 58.5 | 57.6 |
| runtimeCatalog | 95.6 | 94.6 | 109.3 | 101.9 |
| runtimeLayouts | 16.6 | 13.7 | 22.5 | 19.4 |
| imageRequests | 49.3 | 46.2 | 56.4 | 55.8 |
| transform | 156.0 | 338.6 | 174.4 | 380.9 |

上表的阶段包含等待，新增主题复用也在 transform 内执行。下表按 P43 模块阶段的实际时钟区间划分，避免重叠计时。并发列包含两个或更多专项任务同时活动的时间。未计时部分覆盖其他插件、框架与构建工具等活动，不能指定为某一个工具的开销。逐轮各项之和等于阶段总时长，各列单独取中位数后不一定相加相等。

| 详细构建 | CLI 总计 | 模块阶段 | 图片 | Sass | 目录 | 布局 | 并发 | 其他钩子 | 未计时 |
|---|---|---|---|---|---|---|---|---|---|
| 冷 | 968 | 586.5 | 162.3 | 0.8 | 62.7 | 0.0 | 314.2 | 11.6 | 49.4 |
| 热 | 880 | 523.7 | 0.0 | 187.7 | 63.2 | 0.0 | 76.8 | 9.9 | 184.9 |

## 回归检查

运行 `node tests/build-regression.mjs docs/p43-samples.json p42 p43`。监测逐站和合计的冷、热构建配对差。三轮至少两轮变慢且配对差中位数同时超过 20 ms（合计按站点数累加）、基线的 3% 和配对差 MAD 的两倍才报警。连续 20 轮另检 P95。少量波动仍可能被这个规则忽略。

## 默认配置的 20 站对照

冷构建按站点中位数相加，P43 较 P42 变化 -155 ms（-1.1%），11 站更快。

热构建按站点中位数相加，P43 较 P42 变化 -40 ms（-0.4%），12 站更快。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 9940 / 14407 / 14252 | 9957 / 9905 / 9865 |
| 站点主进程峰值 RSS 中位数 MiB | 206.9 / 313.8 / 312.0 | 207.3 / 213.7 / 212.2 |
| 站点主进程峰值 RSS 最大值 MiB | 823.9 / 653.9 / 667.9 | 859.2 / 440.6 / 435.5 |
| 第 1 轮合计 | 10505 / 15074 / 15054 | 10596 / 10357 / 10402 |
| 第 2 轮合计 | 9851 / 14304 / 14262 | 9917 / 9824 / 9869 |
| 第 3 轮合计 | 9800 / 14198 / 13895 | 9882 / 9725 / 9511 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 385 / 1098 / 1097 | 388 / 502 / 521 | 326.6 / 653.9 / 667.9 | 327.2 / 347.6 / 351.5 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 443 / 882 / 950 | 439 / 607 / 602 | 392.9 / 638.3 / 635.5 | 393.7 / 411.5 / 408.2 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 188 / 645 / 648 | 192 / 265 / 264 | 130.4 / 260.6 / 259.7 | 130.6 / 150.5 / 150.0 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 190 / 726 / 726 | 196 / 266 / 269 | 134.0 / 319.1 / 319.8 | 134.1 / 181.2 / 180.9 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 451 / 591 / 617 | 447 / 506 / 520 | 270.3 / 308.4 / 304.2 | 268.4 / 282.6 / 275.5 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 380 / 389 / 391 | 385 / 392 / 388 | 231.7 / 234.2 / 235.9 | 234.4 / 235.6 / 238.2 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 255 / 288 / 283 | 242 / 275 / 258 | 159.7 / 165.1 / 164.1 | 158.9 / 163.2 / 164.9 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 821 / 1013 / 904 | 814 / 951 / 928 | 330.5 / 348.3 / 355.1 | 331.5 / 349.8 / 362.5 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 519 / 604 / 635 | 495 / 625 / 621 | 360.6 / 380.3 / 379.3 | 355.4 / 383.0 / 382.6 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 495 / 501 / 497 | 489 / 527 / 511 | 225.8 / 227.7 / 229.5 | 226.9 / 230.4 / 229.4 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 374 / 393 / 384 | 364 / 424 / 413 | 188.1 / 195.2 / 191.1 | 187.8 / 197.0 / 194.9 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 376 / 401 / 385 | 372 / 386 / 404 | 246.2 / 250.1 / 249.3 | 247.3 / 253.2 / 249.3 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3159 / 2533 / 2409 | 3190 / 1850 / 1868 | 823.9 / 545.1 / 537.3 | 859.2 / 432.4 / 431.8 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 761 / 818 / 803 | 776 / 777 / 766 | 422.9 / 479.0 / 482.9 | 422.9 / 440.6 / 435.5 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 228 / 638 / 632 | 228 / 339 / 325 | 152.6 / 217.6 / 218.1 | 152.9 / 174.3 / 173.6 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 186 / 802 / 810 | 200 / 232 / 230 | 107.2 / 324.7 / 326.4 | 107.3 / 118.7 / 118.6 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 168 / 218 / 214 | 172 / 202 / 196 | 113.7 / 136.3 / 136.0 | 114.6 / 125.2 / 125.7 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 191 / 881 / 869 | 200 / 291 / 292 | 134.0 / 334.9 / 330.6 | 134.9 / 188.9 / 188.0 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 184 / 276 / 286 | 183 / 240 / 240 | 129.1 / 173.8 / 173.6 | 128.9 / 141.6 / 141.1 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 186 / 710 / 712 | 185 / 248 / 249 | 131.5 / 324.0 / 324.9 | 131.8 / 178.2 / 177.7 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 347 / 2995 / 2996 | 369 / 462 / 488 | 190.1 / 554.2 / 568.4 | 191.0 / 213.9 / 214.8 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P43 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

React 四站使用三轮主测加四轮额外冷构建。热构建另开缓存，预热一次后测 6 至 7 次。每轮交替先后执行两版，配对差为同一轮 P43 减 P42 后取中位数。Vuefolio 和 Foxy 冷构建只使用三轮主测。

| 项目 | 中位数 | 变化 | 配对差 | P43 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| shadcn 冷 | 583 → 588 | +0.9% | -11.0 | 4/7 | 304.8 → 304.2 |
| shadcn 热 | 510 → 498 | -2.4% | -14.0 | 5/7 | 278.8 → 279.6 |
| React Portfolio 冷 | 1013 → 921 | -9.1% | -71.0 | 7/7 | 352.2 → 359.2 |
| React Portfolio 热 | 902 → 872 | -3.3% | -63.0 | 6/7 | 352.1 → 358.5 |
| Portfolio V2 冷 | 1058 → 1043 | -1.4% | -7.0 | 5/7 | 653.9 → 661.1 |
| Portfolio V2 热 | 484 → 488.5 | +0.9% | +0.5 | 3/6 | 351.2 → 348.4 |
| Charan 冷 | 867 → 870 | +0.3% | +12.0 | 3/7 | 636.0 → 635.6 |
| Charan 热 | 578.5 → 572.5 | -1.0% | +2.0 | 2/6 | 405.7 → 409.7 |
| Vuefolio 冷 | 501 → 497 | -0.8% | -4.0 | 3/3 | 227.7 → 229.5 |
| Vuefolio 热 | 504 → 507 | +0.6% | -1.0 | 4/7 | 228.6 → 228.4 |
| Foxy 冷 | 2533 → 2409 | -4.9% | -3.0 | 2/3 | 545.1 → 537.3 |
| Foxy 热 | 1991 → 2002 | +0.6% | -19.0 | 4/6 | 433.9 → 433.5 |

| 预热后性能 | 普通 Vite | P42 | P43 | P43 相对 Vite |
|---|---|---|---|---|
| React Portfolio | 766 | 902 | 872 | +106 |
| shadcn | 429 | 510 | 498 | +69 |
| Vuefolio | 496 | 504 | 507 | +11 |

## 诊断和实际收益

构建摘要按最终图片路径去重，给出新增图片、被移除的原图、公开副本节省量和净变化。正值表示图片文件占用增加。下表额外列出普通 Vite 到 P43 的目录实测差和 390 px 三倍屏滚动前图片传输差，负值表示减少。诊断中的净变化仅涵盖插件追踪的独立图片文件，内联图片、其他资源以及后续插件写入均可能带来差异。

| 项目 | 生成 B | 移除 B | 公开副本节省 B | 图片文件净变化 B | 整站目录变化 B | 图片传输变化 B |
|---|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 2046040 | 0 | 0 | 2046040 | 2048172 | -11706400 |
| CharanMunur/Portfolio | 1879142 | 0 | 22155 | 1856987 | 1860404 | -3548095 |
| marynganga/Restaurant-Website-Template | 221688 | 0 | 0 | 221688 | -1034285 | -1034821 |
| StartBootstrap/startbootstrap-landing-page | 550676 | 0 | 0 | 550676 | -912249 | -1493081 |
| leoMirandaa/shadcn-landing-page | 0 | 0 | 0 | 0 | -54 | 0 |
| traintocode/landing-page-react-tailwind | 0 | 0 | 0 | 0 | -54 | 0 |
| Riskooooo/react-tailwind-landing-template | 0 | 0 | 0 | 0 | -54 | 0 |
| ryanbalieiro/react-portfolio-template | 298994 | 0 | 0 | 298994 | 304898 | -370935 |
| Halex-dev/portfolio | 0 | 0 | 0 | 0 | -54 | 0 |
| ralodev/vuefolio | 0 | 0 | 0 | 0 | -54 | 0 |
| merakiuilabs/hero-header-template | 0 | 0 | 0 | 0 | 0 | 0 |
| cruip/vuejs-admin-dashboard-template | 0 | 0 | 0 | 0 | 0 | 0 |
| ryanbalieiro/vue-agency-landing-page-template | 1168976 | 0 | 138228 | 1030748 | 1038111 | -597200 |
| primefaces/sakai-vue | 55792 | 0 | 0 | 55792 | 56092 | -1159408 |
| uideck/play-bootstrap | 178936 | 0 | 0 | 178936 | -47121 | -47353 |
| faizmalkani/appsite | 97810 | 0 | 0 | 97810 | -262094 | -262342 |
| JastinXyz/discord-bot-landing-page-web | 0 | 0 | 0 | 0 | -54 | 0 |
| StartBootstrap/startbootstrap-agency | 416116 | 0 | 0 | 416116 | -97983 | -613522 |
| StartBootstrap/startbootstrap-freelancer | 0 | 0 | 0 | 0 | -54 | 0 |
| StartBootstrap/startbootstrap-grayscale | 347950 | 0 | 0 | 347950 | -746050 | -764217 |
| adrianhajdin/project_hoobank | 2868148 | 2252688 | 0 | 615460 | 617158 | -1525188 |

Portfolio V2 的站点地图插件在报告快照后写入 sitemap.xml 和 robots.txt，部署体积统一采用进程退出后实测值。

另用本版内置验证器分别对普通 Vite 和 P43 独立测三次。下表用 savedBytes 的符号，正值表示节省。对不可比页面不计算收益。完整样本见 JSON 的 verified。

| 项目 | 状态 | 滚动前节省 B | 其中图片节省 B | 滚动后累计节省 B | FCP 变化 | LCP 变化 | CLS 变化 |
|---|---|---|---|---|---|---|---|
| HooBank | passed | 1524305 | 1525188 | 756007 | 72 | -4704 | -0.00236 |
| React Portfolio | inconclusive | — | — | — | — | — | — |
| Vuefolio | passed | 31 | 0 | 31 | -28 | -28 | 0 |

## 验证器对照

固定 P43 产物，两版验证器分别做一次 390 px 三倍屏访问，沿用项目的路径及既有配置，va1 与 v10 保留各自已有的就绪选择器。表中只比较采样完整性及判定，不用单次访问计算收益。外部请求保持离线拦截。新版增加对点击穿透遮罩的识别，等待本地及模拟请求稳定，并在页面延长时补滚一次。外部请求和错误的关联只是一种推断。

两版各有 2 站通过、14 站证据不足、4 站报错。固定产物上遇到的同源 404、外部依赖受阻等原因见下表。额外对照 HooBank 未计入 20 站统计。

验证时在 verify.json 同目录生成 report.html。报告可离线查看，首屏预览来自首轮，指标为各轮中位数。基线失配、页面加载不完整、模拟请求不一致或预算超限时不显示节省量。比较结论沿用原始样本的区间与波动判定。

### React Portfolio 受控环境

| React Portfolio 模拟条件 | 次数 | 判定 | 可靠性 | 滚动前本地字节 | FCP | LCP | CLS |
|---|---|---|---|---|---|---|---|
| fonts | 1 | inconclusive | incomplete | 860089 | 1776 | 2428 | 0.00055 |
| vite | 3 | passed | repeatable | 1229020 | 1832 | 3236 | 0.76361 |
| current | 3 | passed | repeatable | 860089 | 1776 | 2392 | 0.00055 |
| failure | 1 | inconclusive | incomplete | 860089 | 1772 | 2384 | 0.00055 |

fonts 只为三张外部字体样式表返回空 CSS，保留系统字体。vite 与 current 还为统计 POST 端点返回成功的空 JSON 对象。failure 对同一请求返回 503。不会联网，模拟数据不计入同源传输，结果不代表线上加载体验。两组各三轮，首屏本地传输中位数节省 368,931 B（30.02%），LCP 降低 844 ms。FCP 变化仍不确定。

| 项目 | 状态 P42 → P43 | 滚动前 DOM 图片数 | LCP ms | P43 原因或错误 |
|---|---|---|---|---|
| adrianhajdin/project_hoobank | passed → passed | 28 → 28 | 556 → 536 | — |
| Sricharan106/portfolio-V2 | inconclusive → inconclusive | 3 → 3 | 832 → 840 | external-blocked |
| CharanMunur/Portfolio | failed → failed | 133 → 133 | 1320 → 1532 | 404 /api/github、404 /api/visitors、external-blocked |
| marynganga/Restaurant-Website-Template | inconclusive → inconclusive | 21 → 21 | 708 → 784 | external-blocked |
| StartBootstrap/startbootstrap-landing-page | inconclusive → inconclusive | 3 → 3 | 1380 → 1588 | external-blocked |
| leoMirandaa/shadcn-landing-page | inconclusive → inconclusive | 10 → 10 | 688 → 672 | external-blocked、unresolved-image |
| traintocode/landing-page-react-tailwind | passed → passed | 0 → 0 | 892 → 668 | — |
| Riskooooo/react-tailwind-landing-template | inconclusive → inconclusive | 1 → 1 | 452 → 380 | external-blocked、unresolved-image |
| ryanbalieiro/react-portfolio-template | inconclusive → inconclusive | 36 → 36 | 2432 → 2448 | external-blocked、possible-external-error |
| Halex-dev/portfolio | inconclusive → inconclusive | 1 → 1 | 1952 → 2012 | external-blocked |
| ralodev/vuefolio | passed → passed | 5 → 5 | 576 → 608 | — |
| merakiuilabs/hero-header-template | inconclusive → inconclusive | 13 → 13 | 316 → 320 | external-blocked、unresolved-image |
| cruip/vuejs-admin-dashboard-template | inconclusive → inconclusive | 6 → 6 | 1252 → 1368 | external-blocked |
| ryanbalieiro/vue-agency-landing-page-template | inconclusive → inconclusive | 30 → 30 | 1872 → 1956 | external-blocked、possible-external-error |
| primefaces/sakai-vue | inconclusive → inconclusive | 8 → 8 | 1004 → 1036 | external-blocked |
| uideck/play-bootstrap | failed → failed | 37 → 37 | 1416 → 1416 | 404 /assets/images/logo/logo-2.svg、broken local image、external-blocked |
| faizmalkani/appsite | failed → failed | 5 → 5 | 552 → 576 | 404 /iron-a11y-keys-behavior/iron-a11y-keys-behavior.html、404 /iron-flex-layout/classes/iron-flex-layout.html、404 /iron-icon/iron-icon.html、404 /iron-iconset-svg/iron-iconset-svg.html、404 /paper-behaviors/paper-button-behavior.html、404 /paper-material/paper-material.html、404 /paper-ripple/paper-ripple.html、404 /paper-styles/color.html、404 /paper-styles/default-theme.html、404 /polymer/polymer.html、external-blocked、script error |
| JastinXyz/discord-bot-landing-page-web | failed → failed | 5 → 5 | 392 → 384 | external-blocked、script error |
| StartBootstrap/startbootstrap-agency | inconclusive → inconclusive | 30 → 30 | 952 → 952 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-freelancer | inconclusive → inconclusive | 13 → 13 | 284 → 348 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-grayscale | inconclusive → inconclusive | 4 → 4 | 232 → 236 | external-blocked、possible-external-error |

## 移动端回放

沿用 P42 对照所用的固定浏览器测试脚本，以下状态由旧脚本判定。React Portfolio 等待正文和至少 18 张图片出现再等 2.8 秒，Portfolio V2、Charan 额外等 1.2 秒，故不能和默认验证器的截取时机直接比较。390 px 三倍屏每个项目每组访问三次，其他档位各一次。逐站取中位数后汇总下载量，对绘制时间和 CLS 取站点中位数。为方便检查回退，表中包含离线资源不完整或页面报错的样本。它们只反映本次本地回放，不能用于推算线上收益。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 664 / 652 / 646 | 792 / 754 / 726 | 0.00000 / 0.00000 / 0.00000 | 0.85971 / 0.02403 / 0.02395 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 658 / 636 / 626 | 844 / 776 / 782 | 0.00000 / 0.00000 / 0.00000 | 0.85952 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 662 / 648 / 642 | 878 / 810 / 848 | 0.00000 / 0.00000 / 0.00000 | 0.85971 / 0.27379 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 668 / 644 / 654 | 860 / 810 / 844 | 0.00000 / 0.00000 / 0.00000 | 0.85955 / 0.03647 / 0.03638 |
| 390 ×3 慢网 | 31.006 / 10.668 / 10.668 | 27.956 / 7.609 / 7.609 | 1248 / 1270 / 1248 | 1614 / 1566 / 1596 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.25696 / 0.03157 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 660 / 660 / 658 | 914 / 806 / 800 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.27379 / 0.03422 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P43 产物旧脚本检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 828 / 808 / 812 | 828 / 808 / 812 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1040 / 1016 / 1036 | 1352 / 1276 / 1368 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 860 / 744 / 752 | 860 / 744 / 752 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 476 / 196 / 196 | 4436 / 1388 / 1384 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 704 / 696 / 692 | 704 / 696 / 692 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 724 / 672 / 660 | 724 / 672 / 660 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 392 / 376 / 384 | 392 / 376 / 384 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1852 / 1816 / 1804 | 3276 / 2424 / 2460 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 1024 / 988 / 988 | 1024 / 988 / 988 | 0.00058 / 0.00057 / 0.00057 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 612 / 600 / 592 | 612 / 600 / 592 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 332 / 320 / 324 | 332 / 320 / 324 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1176 / 1200 / 1240 | 1176 / 1200 / 1240 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1524 / 1432 / 1436 | 2488 / 1904 / 1892 | 0.85952 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 808 / 776 / 792 | 1380 / 996 / 1008 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 596 / 596 / 580 | 1444 / 1392 / 1392 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 596 / 568 / 552 | 596 / 568 / 552 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 460 / 372 / 372 | 460 / 372 / 372 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 544 / 236 / 252 | 1944 / 948 / 944 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 552 / 216 / 200 | 552 / 280 / 276 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 540 / 224 / 228 | 540 / 224 / 228 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 516 / 544 / 548 | 5280 / 544 / 548 | 0.01320 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p42 | 6 | 27 | 27 |
| p43 | 6 | 27 | 27 |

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

## 一致性和验证

- 比较 20 站及 HooBank 的 P42 与 P43 引用记录和最终文件。Portfolio V2 归一化 sitemap 的 lastmod，Foxy 归一化 Vue 作用域标识和关联入口哈希。21 站中 19 站逐字节一致，归一化后 21 站一致。20 站共检查 433 个图片文件。文件数量和一致性标记见 JSON 的 parity。升级验证复用 P42 缓存，并检查衍生图片没有重新编码。
- 54 个衍生文件通过目标尺寸和图像检查，其中 50 张 PNG 比较可见 RGBA，4 张照片检查分块相似度，30 个带 ICC 的样本额外检查色彩配置。未做主观盲测。
- Chromium、Firefox、WebKit 共 126 次页面对照，样式、节点和既有页面报错匹配。Firefox 首次采样时 P43 的 HooBank 有 2 张、Charan 有 5 张图片尚未解码，初始自然宽度为 0。两版各追加 3 次等待解码后的复核，共 12 次，选图和尺寸一致。首次差异和复核数据均保留在 lazyDecode。
- macOS ARM64 的类型、格式检查和 411 项测试通过。Chromium 125 项、Firefox 和 WebKit 各 108 项通过。补充的框架套件 18 项通过，含两项新增的 React 和 Vue 默认摘要报告接入检查。另用 sass-embedded 1.104.0 运行 6 项专项测试。Linux ARM64 本地虚拟机中 Node 22、24 各通过 181 项。未验证 Linux x64。
- 本地打包后在 Vite 7.3.8 与 8.4.4 中离线安装验证 React、Vue、原生 HTML 和可选 Sharp 缺失与恢复。未发布 npm。HooBank 和 React Portfolio 模拟报告在 Chromium 中以 320、390、1280 px 打开，无外部请求或横向溢出，基线及本次截图均可解码。

## 测量方法

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用之前已适配 Vite 的项目副本，只改 vite.config.ts 接入插件。默认配置三轮交替执行，每次冷构建启用独立缓存目录，保留操作系统文件缓存。热构建用新的 Node 进程复用磁盘缓存。完整 CLI 耗时包括进程启动、Vite、插件、写盘和退出。峰值 RSS 取 Node 主进程的 process.resourceUsage().maxRSS，不含独立 Sass 等子进程。
- 每个项目还进行两版详细报告冷、热构建及复用 P42 缓存的升级测试。默认模式与详细模式独立计时，不将两者混算。计时期间可选验证器仍在开发，常规构建未开启验证。最终构建模块再用 21 站逐一做冷、热构建，比对目录内容，复核不再计入耗时。
- Chromium 159，每次访问新建上下文，视口高 823 px，CPU 降速 4 倍，下行 500 KB/s、上行 125 KB/s、延迟 80 ms。慢网为 200 KB/s、75 KB/s、150 ms。使用本地服务和离线策略。多浏览器并行，部分时段有其他回归测试在运行，绘制时间仅作方向参考。
