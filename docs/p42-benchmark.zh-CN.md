# AssetTally P42 构建长尾与验证可靠性

沿用 P41 的 20 个固定版本开源项目，React 6 站、Vue 6 站、原生 HTML 8 站。额外对照 HooBank 不计入汇总。[逐轮数据、源码指纹和项目版本](./p42-samples.json)

三项对比均按 **普通 Vite / P41 / P42** 排列，两项对比按 **P41 → P42** 排列。时间单位为 ms。MB 为十进制，MiB 为二进制。

## 结论

- 20 站热构建逐站中位数合计 10,181 → 10,011 ms（−1.7%），冷构建 14,766 → 14,854 ms（+0.6%）。整体开销变化小，见下方复测。React Portfolio 默认冷构建中位数 1,083 → 1,139 ms（+5.2%），主进程峰值 RSS 355.6 → 353.8 MiB。20 站和额外 HooBank 的图片文件、引用记录保持一致。390 px 三倍屏上 P41 和 P42 的图片下载量相同。FCP 和 LCP 的站点中位数分别增加 10 ms 和 8 ms，不能据此判断线上退化。
- React Portfolio 两组 20 轮的 P95 分别为 1,203 → 1,095 ms 和 1,119 → 1,118 ms。第一组最慢值下降但中位数增加 50.5 ms，第二组中位数下降 56 ms 但最慢值增加 53 ms。**没有证据表明每次构建或所有环境的长尾都改善了。**
- 在固定产物的离线对照中，20 站判定结果未变。预设条件的 9 个页面由 6 个符合预期变为 9 个。React Portfolio 的成功模拟环境可连续观测和对比，外部请求被阻断或返回 503 时不计算收益。

## React Portfolio

每批从空缓存开始，多个批次相互独立。连续热 A 在一次预热后取 7 轮，连续热 B 为独立 20 轮。三模式批次再加普通 Vite，每组预热后跑 20 轮。均为新进程。中位绝对偏差（MAD）反映典型波动，P95 按升序第 19 个值计算，仅用于 20 轮复测。

| 批次 | 次数 | 耗时中位数 P41 → P42 | MAD P41 → P42 | 同轮差中位数 | P42 更快 |
|---|---|---|---|---|---|
| 主测热 | 3 | 991 → 960 | 14 → 71 | +51 | 1/3 |
| 连续热 A | 7 | 1062 → 1004 | 67 → 38 | -42 | 4/7 |
| 连续热 B | 20 | 954 → 1004.5 | 58.5 → 46.5 | +43 | 7/20 |
| 三模式热 | 20 | 1002.5 → 946.5 | 27 → 47.5 | -66.5 | 14/20 |
| 详细冷 | 7 | 1077 → 1080 | 49 → 37 | +3 | 3/7 |
| 详细热 | 7 | 1032 → 956 | 73 → 51 | -61 | 4/7 |

七轮详细冷构建，主进程峰值 RSS 中位数 353.4 → 352.7 MiB。P42 编码子进程在最后一次回复时的峰值中位数为 145.3 MiB。将编码期间父子进程分别记录的高水位相加，再和主进程最终高水位取较大值，逐轮取中位数得到 403.1 MiB。该估算可能重复计算共享内存，未采集子进程最后回复到退出之间的变化，也未计入 Sass 等其他进程。无法据此断言整机峰值降幅。

热构建对大规模 JSON 与 Sass 组件图的元信息检查做有限并发，按源顺序合并。缓存验证最多三路，校验未命中的 Sass 编译仍串行执行。对可能存在包名覆盖的路径分组检查，按原解析优先级选取。实验中同步读取本地 JSON 虽将该阶段的中位数降到 4 ms 以内，但等待转移到后续步骤，已撤回。

| 热构建批次 | 版本 | 中位数 | MAD | P95 | 最慢 | 最快 |
|---|---|---|---|---|---|---|
| 两模式 | p41 | 954 | 58.5 | 1203 | 1730 | 860 |
| 两模式 | p42 | 1004.5 | 46.5 | 1095 | 1152 | 865 |
| 三模式 | vite | 853.5 | 23.5 | 892 | 896 | 730 |
| 三模式 | p41 | 1002.5 | 27 | 1119 | 1121 | 845 |
| 三模式 | p42 | 946.5 | 47.5 | 1118 | 1174 | 867 |

| 详细热构建阶段 | P41 中位数 | P42 中位数 | P41 最大 | P42 最大 |
|---|---|---|---|---|
| graph | 51.5 | 50.1 | 66.5 | 61.5 |
| runtimeCatalog | 93.2 | 89.6 | 114.1 | 105.2 |
| runtimeLayouts | 42.5 | 16.5 | 57.3 | 21.5 |
| imageRequests | 25.2 | 48.5 | 63.7 | 55.5 |
| transform | 157.4 | 147.1 | 195.1 | 174.5 |

阶段之间可以重叠，时长包含等待，不宜相加。以上统计含全部数据。复测独立于三轮主测。7 轮详细热构建中，运行时布局校验从 42.5 降至 16.5 ms，完整构建中位数 1,032 → 956 ms。

## 回归检查

运行 `node tests/build-regression.mjs docs/p42-samples.json p41 p42`。逐站与合计监测冷、热配对差中位数，至少三轮，至少三分之二变慢且中位差超过 20 ms（合计按站点数累加）、基线的 3% 和配对差 MAD 的两倍才报警。连续热 B 和三模式复测各达到 20 轮后另测长尾。P95 增量超过 50 ms、基线 P95 的 10% 和配对差 MAD 的两倍，且至少两轮同时超过基线 P95 和同轮耗时以上阈值才触发长尾报警。单次极值保留供调查。

首次检查有 4 个站点报警，整批合计和两组长尾没有触发报警。上述命令保留首次检查的非零退出状态。全部浏览器及其他测试完成后，按报警阶段另做 7 对独立复测。冷构建每轮新缓存，热构建预热一次后交替启动。没有用复测覆盖初次结果。

| 站点 | 阶段 | 主测配对差 | 复测中位数 P41 → P42 | 复测配对差 | 再次报警 |
|---|---|---|---|---|---|
| Halex-dev/portfolio | 冷构建 | +67 | 740 → 766 | -49 | 否 |
| ryanbalieiro/vue-agency-landing-page-template | 冷构建 | +92 | 3612 → 3198 | -7 | 否 |
| uideck/play-bootstrap | 冷构建 | +24 | 681 → 808 | -2 | 否 |
| StartBootstrap/startbootstrap-freelancer | 热构建 | +22 | 402 → 374 | -28 | 否 |

4 项报警在七轮复测中都未再次达到阈值。Foxy 和 Play 的配对差很小，但批次内波动大。单站中位数与配对差中位数的方向可能不同，例如 Play 的两组中位数相差 127 ms，而逐对相减后的中位数为 −2 ms。仍需跟踪。

## 默认配置的 20 站对照

冷构建按站点中位数相加，P42 较 P41 变化 +88 ms（+0.6%），9 站更快。

热构建按站点中位数相加，P42 较 P41 变化 -170 ms（-1.7%），10 站更快。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 10088 / 14766 / 14854 | 10174 / 10181 / 10011 |
| 站点主进程峰值 RSS 中位数 MiB | 207.2 / 308.5 / 313.0 | 207.6 / 210.7 / 210.8 |
| 站点主进程峰值 RSS 最大值 MiB | 827.2 / 677.8 / 669.4 | 838.0 / 433.2 / 437.7 |
| 第 1 轮合计 | 10881 / 14871 / 15321 | 9930 / 9958 / 10131 |
| 第 2 轮合计 | 10186 / 14822 / 14885 | 10243 / 10329 / 9923 |
| 第 3 轮合计 | 9936 / 14977 / 15119 | 10233 / 10337 / 10187 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 366 / 1065 / 1066 | 355 / 473 / 483 | 328.9 / 677.8 / 669.4 | 330.2 / 348.1 / 353.3 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 430 / 870 / 895 | 439 / 619 / 603 | 394.2 / 632.9 / 639.1 | 394.2 / 409.5 / 413.4 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 207 / 682 / 656 | 187 / 254 / 259 | 131.6 / 264.7 / 261.5 | 130.0 / 150.8 / 149.5 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 188 / 731 / 722 | 185 / 259 / 253 | 134.2 / 319.1 / 321.3 | 135.3 / 180.4 / 180.5 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 424 / 615 / 592 | 424 / 494 / 502 | 270.7 / 298.0 / 304.7 | 268.2 / 276.9 / 274.1 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 360 / 376 / 371 | 369 / 373 / 372 | 234.2 / 236.1 / 237.2 | 236.1 / 236.0 / 235.3 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 244 / 274 / 276 | 251 / 274 / 298 | 159.3 / 165.5 / 164.6 | 158.3 / 164.8 / 165.8 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 810 / 1080 / 1113 | 850 / 991 / 960 | 330.3 / 355.6 / 350.3 | 328.3 / 356.7 / 350.1 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 549 / 615 / 666 | 519 / 634 / 605 | 360.5 / 384.5 / 387.3 | 359.8 / 387.7 / 386.0 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 555 / 540 / 549 | 501 / 574 / 550 | 226.5 / 229.9 / 229.7 | 226.2 / 230.3 / 230.0 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 369 / 410 / 402 | 387 / 390 / 394 | 188.0 / 190.9 / 196.8 | 189.0 / 191.2 / 191.6 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 417 / 418 / 418 | 387 / 389 / 405 | 246.9 / 251.4 / 251.4 | 248.7 / 252.0 / 250.3 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3227 / 2640 / 2641 | 3398 / 2112 / 1986 | 827.2 / 545.4 / 538.1 | 838.0 / 433.2 / 432.3 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 762 / 845 / 833 | 756 / 773 / 778 | 425.1 / 480.7 / 485.9 | 421.0 / 432.2 / 437.7 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 240 / 655 / 636 | 231 / 332 / 323 | 151.7 / 216.6 / 217.7 | 153.0 / 174.2 / 174.0 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 202 / 819 / 820 | 194 / 236 / 239 | 107.7 / 325.6 / 325.2 | 107.0 / 118.6 / 118.8 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 169 / 220 / 217 | 165 / 200 / 203 | 114.5 / 136.4 / 136.7 | 114.7 / 126.3 / 125.9 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 192 / 889 / 949 | 200 / 300 / 288 | 134.2 / 336.9 / 333.4 | 134.1 / 188.9 / 188.8 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 191 / 298 / 288 | 194 / 252 / 261 | 128.8 / 174.5 / 173.3 | 129.4 / 142.2 / 141.7 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 186 / 724 / 744 | 182 / 252 / 249 | 131.6 / 324.3 / 334.6 | 132.0 / 178.1 / 178.3 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 339 / 2978 / 3066 | 333 / 458 / 445 | 188.6 / 579.0 / 552.0 | 189.7 / 214.8 / 213.7 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P42 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

React 四站使用三轮主测加四轮额外冷构建。热构建另开缓存，预热一次后测 6 至 7 次。每轮交替先后执行两版，配对差为同一轮 P42 减 P41 后取中位数。Vuefolio 和 Foxy 冷构建只使用三轮主测。

| 项目 | 中位数 | 变化 | 配对差 | P42 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| shadcn 冷 | 615 → 592 | -3.7% | -18.0 | 5/7 | 303.0 → 305.6 |
| shadcn 热 | 540 → 553 | +2.4% | +15.0 | 2/7 | 277.6 → 276.4 |
| React Portfolio 冷 | 1083 → 1139 | +5.2% | +69.0 | 1/7 | 355.6 → 353.8 |
| React Portfolio 热 | 1062 → 1004 | -5.5% | -42.0 | 4/7 | 355.1 → 353.5 |
| Portfolio V2 冷 | 1088 → 1088 | +0.0% | +0.0 | 3/7 | 673.0 → 670.4 |
| Portfolio V2 热 | 520 → 608 | +16.9% | +20.5 | 2/6 | 347.4 → 348.2 |
| Charan 冷 | 883 → 895 | +1.4% | +16.0 | 2/7 | 637.0 → 638.3 |
| Charan 热 | 649.5 → 638.5 | -1.7% | -11.5 | 3/6 | 413.9 → 407.7 |
| Vuefolio 冷 | 540 → 549 | +1.7% | +7.0 | 1/3 | 229.9 → 229.7 |
| Vuefolio 热 | 549 → 578 | +5.3% | +12.0 | 2/7 | 230.2 → 230.0 |
| Foxy 冷 | 2640 → 2641 | +0.0% | +92.0 | 1/3 | 545.4 → 538.1 |
| Foxy 热 | 2191 → 2056.5 | -6.1% | -49.5 | 3/6 | 432.0 → 432.7 |

| 预热后性能 | 普通 Vite | P41 | P42 | P42 相对 Vite |
|---|---|---|---|---|
| React Portfolio | 820 | 1062 | 1004 | +184 |
| shadcn | 486 | 540 | 553 | +67 |
| Vuefolio | 553 | 549 | 578 | +25 |

## 诊断和实际收益

构建摘要按最终图片路径去重，给出新增图片、被移除的原图、公开副本节省量和净变化。正值表示图片文件占用增加。下表额外列出普通 Vite 到 P42 的目录实测差和 390 px 三倍屏滚动前图片传输差，负值表示减少。诊断中的净变化仅涵盖插件追踪的独立图片文件，内联图片、其他资源以及后续插件写入均可能带来差异。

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

Portfolio V2 的站点地图插件在报告快照后生成 sitemap.xml 并更新 robots.txt。最终目录与构建快照相差 482 B。部署体积统一采用进程退出后实测值。

另用本版内置验证器分别对普通 Vite 和 P42 独立测三次。下表用 savedBytes 的符号，正值表示节省。对不可比页面不计算收益。完整样本见 JSON 的 verified。

| 项目 | 状态 | 滚动前节省 B | 其中图片节省 B | 滚动后累计节省 B | FCP 变化 | LCP 变化 | CLS 变化 |
|---|---|---|---|---|---|---|---|
| HooBank | passed | 1524305 | 1525188 | 756007 | 32 | -4744 | -0.00236 |
| React Portfolio | inconclusive | — | — | — | — | — | — |
| Vuefolio | passed | 31 | 0 | 31 | -44 | -44 | 0 |

## 验证器对照

固定 P42 产物，两版验证器分别做一次 390 px 三倍屏访问，沿用项目的路径及既有配置，va1 与 v10 保留各自已有的就绪选择器。表中只比较采样完整性及判定，不用单次访问计算收益。外部请求保持离线拦截。新版增加对点击穿透遮罩的识别，等待本地及模拟请求稳定，并在页面延长时补滚一次。外部请求和错误的关联只是一种推断。

20 站均为 2 站通过、14 站无法判定、4 站失败。默认策略没有将外部依赖受阻的站点改判为通过。React Portfolio 的首屏等待了 4,040 ms，拿到 36 张图片。以下额外针对已知问题构造 9 个可确定结果的小页面，每个版本各测一次。判定条件为状态符合预期，指定了图片数时还要在滚动前完成解码。P41 符合 6 项，P42 符合 9 项。样本有针对性，不能由此推算真实网站的总体准确率。

| 场景 | 预期 | P41 状态及图片数 | P42 状态及图片数 |
|---|---|---|---|
| local control | passed / 1 | passed / 1 ✓ | passed / 1 ✓ |
| pointer transparent overlay | passed / 1 | passed / 0 ✗ | passed / 1 ✓ |
| silent mount | passed / 1 | passed / 0 ✗ | passed / 1 ✓ |
| single late section | passed | passed / 0 ✓ | passed / 0 ✓ |
| offscreen spinner | passed | passed / 0 ✓ | passed / 0 ✓ |
| two blocked external fetches | inconclusive | failed / 0 ✗ | inconclusive / 0 ✓ |
| blocked script | inconclusive | inconclusive / 0 ✓ | inconclusive / 0 ✓ |
| independent exception | failed | failed / 0 ✓ | failed / 0 ✓ |
| local HTTP error | failed | failed / 1 ✓ | failed / 1 ✓ |

### React Portfolio 受控环境

| React Portfolio 模拟条件 | 次数 | 判定 | 可靠性 | 滚动前本地字节 | FCP | LCP | CLS |
|---|---|---|---|---|---|---|---|
| fonts | 1 | inconclusive | incomplete | 860089 | 1752 | 2400 | 0.00055 |
| vite | 3 | passed | repeatable | 1229020 | 1832 | 3204 | 0.76361 |
| current | 3 | passed | repeatable | 860089 | 1768 | 2360 | 0.00055 |
| failure | 1 | inconclusive | incomplete | 860089 | 1764 | 2372 | 0.00055 |

fonts 只为三张外部字体样式表返回空 CSS，保留系统字体。vite 与 current 还为统计 POST 端点返回成功的空 JSON 对象。failure 对同一请求返回 503。不会联网，模拟数据不计入同源传输，结果不代表线上加载体验。三个有效观测的中位数显示普通 Vite → P42 节省 368,931 B（30.02%），LCP 下降 844 ms。FCP 的观测区间不足以确认改善。

| 项目 | 状态 P41 → P42 | 滚动前 DOM 图片数 | LCP ms | P42 原因或错误 |
|---|---|---|---|---|
| adrianhajdin/project_hoobank | passed → passed | 28 → 28 | 520 → 592 | — |
| Sricharan106/portfolio-V2 | inconclusive → inconclusive | 3 → 3 | 800 → 804 | external-blocked |
| CharanMunur/Portfolio | failed → failed | 133 → 133 | 1236 → 1252 | 404 /api/github、404 /api/visitors、external-blocked |
| marynganga/Restaurant-Website-Template | inconclusive → inconclusive | 21 → 21 | 728 → 740 | external-blocked |
| StartBootstrap/startbootstrap-landing-page | inconclusive → inconclusive | 3 → 3 | 1388 → 1384 | external-blocked |
| leoMirandaa/shadcn-landing-page | inconclusive → inconclusive | 10 → 10 | 676 → 680 | external-blocked、unresolved-image |
| traintocode/landing-page-react-tailwind | passed → passed | 0 → 0 | 644 → 668 | — |
| Riskooooo/react-tailwind-landing-template | inconclusive → inconclusive | 1 → 1 | 376 → 372 | external-blocked、unresolved-image |
| ryanbalieiro/react-portfolio-template | inconclusive → inconclusive | 36 → 36 | 2452 → 2448 | external-blocked、possible-external-error |
| Halex-dev/portfolio | inconclusive → inconclusive | 1 → 1 | 1972 → 1964 | external-blocked |
| ralodev/vuefolio | passed → passed | 5 → 5 | 592 → 588 | — |
| merakiuilabs/hero-header-template | inconclusive → inconclusive | 13 → 13 | 336 → 316 | external-blocked、unresolved-image |
| cruip/vuejs-admin-dashboard-template | inconclusive → inconclusive | 6 → 6 | 1204 → 1252 | external-blocked |
| ryanbalieiro/vue-agency-landing-page-template | inconclusive → inconclusive | 30 → 30 | 1872 → 1880 | external-blocked、possible-external-error |
| primefaces/sakai-vue | inconclusive → inconclusive | 8 → 8 | 1004 → 1088 | external-blocked |
| uideck/play-bootstrap | failed → failed | 37 → 37 | 1308 → 1392 | 404 /assets/images/logo/logo-2.svg、broken local image、external-blocked |
| faizmalkani/appsite | failed → failed | 5 → 5 | 680 → 548 | 404 /iron-a11y-keys-behavior/iron-a11y-keys-behavior.html、404 /iron-flex-layout/classes/iron-flex-layout.html、404 /iron-icon/iron-icon.html、404 /iron-iconset-svg/iron-iconset-svg.html、404 /paper-behaviors/paper-button-behavior.html、404 /paper-material/paper-material.html、404 /paper-ripple/paper-ripple.html、404 /paper-styles/color.html、404 /paper-styles/default-theme.html、404 /polymer/polymer.html、external-blocked、script error |
| JastinXyz/discord-bot-landing-page-web | failed → failed | 5 → 5 | 364 → 360 | external-blocked、script error |
| StartBootstrap/startbootstrap-agency | inconclusive → inconclusive | 30 → 30 | 944 → 948 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-freelancer | inconclusive → inconclusive | 13 → 13 | 276 → 268 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-grayscale | inconclusive → inconclusive | 4 → 4 | 236 → 228 | external-blocked、possible-external-error |

## 移动端回放

沿用 P41 对照所用的固定浏览器测试脚本，以下状态由旧脚本判定。React Portfolio 等待正文和至少 18 张图片出现再等 2.8 秒，Portfolio V2、Charan 额外等 1.2 秒，故不能和默认验证器的截取时机直接比较。390 px 三倍屏每个项目每组访问三次，其他档位各一次。逐站取中位数后汇总下载量，对绘制时间和 CLS 取站点中位数。为方便检查回退，表中包含离线资源不完整或页面报错的样本。它们只反映本次本地回放，不能用于推算线上收益。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 644 / 640 / 638 | 774 / 732 / 710 | 0.00000 / 0.00000 / 0.00000 | 0.85970 / 0.02403 / 0.21595 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 648 / 616 / 626 | 826 / 758 / 766 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 656 / 626 / 624 | 844 / 776 / 784 | 0.00000 / 0.00000 / 0.00000 | 0.85952 / 0.03422 / 0.03431 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 640 / 612 / 616 | 836 / 770 / 760 | 0.00000 / 0.00000 / 0.00000 | 0.85945 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 31.006 / 10.668 / 10.668 | 27.956 / 7.609 / 7.609 | 1224 / 1220 / 1206 | 1606 / 1524 / 1514 | 0.00000 / 0.00000 / 0.00000 | 0.85970 / 0.03157 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 626 / 618 / 622 | 816 / 780 / 778 | 0.00000 / 0.00000 / 0.00000 | 0.85965 / 0.03431 / 0.03422 |

360 px 的 traintocode/landing-page-react-tailwind 首次回放中，P42 出现 0.216 的 CLS。两版插件的完整目录哈希相同，普通 Vite 和两版插件各追加 3 次回放均为 0。同站 390 px 慢网单次回放中，普通 Vite 与 P42 的 CLS 均达到 0.257，P41 未出现。保留首测结果，360 px 复测详见原始数据 cls360。

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P42 产物旧脚本检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 804 / 788 / 792 | 804 / 788 / 792 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1012 / 992 / 1004 | 1268 / 1256 / 1276 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 848 / 728 / 740 | 848 / 728 / 740 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 472 / 196 / 204 | 4436 / 1388 / 1396 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 672 / 668 / 688 | 672 / 668 / 688 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 680 / 648 / 672 | 680 / 648 / 672 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 372 / 380 / 368 | 372 / 380 / 368 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1852 / 1788 / 1800 | 3244 / 2392 / 2444 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 1004 / 944 / 936 | 1004 / 944 / 936 | 0.00040 / 0.00039 / 0.00039 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 624 / 560 / 580 | 624 / 560 / 580 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 320 / 328 / 316 | 320 / 328 / 316 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1172 / 1152 / 1120 | 1172 / 1152 / 1120 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1516 / 1420 / 1448 | 2444 / 1884 / 1904 | 0.85961 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 780 / 772 / 764 | 1368 / 992 / 988 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 576 / 584 / 580 | 1452 / 1392 / 1404 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 600 / 548 / 548 | 600 / 548 / 548 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 448 / 376 / 376 | 448 / 376 / 376 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 544 / 216 / 220 | 1948 / 948 / 944 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 536 / 204 / 196 | 536 / 268 / 276 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 532 / 224 / 228 | 532 / 224 / 228 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 508 / 528 / 536 | 5280 / 528 / 536 | 0.00236 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p41 | 6 | 27 | 27 |
| p42 | 6 | 27 | 27 |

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

- 20 站和额外 HooBank 的 P41 与 P42 引用记录一致，直接比较有 19 站的构建文件逐字节相同。Portfolio V2 忽略 sitemap 的 lastmod，Foxy 归一化 Vue 作用域标识和关联入口哈希后也相同。最终构建、热构建、升级复用缓存均检查产物一致性。20 站涉及 433 个图片文件，热构建和升级复测均无需重新编码。
- 54 个衍生文件均通过程序检查，50 张 PNG 比较目标尺寸可见 RGBA，4 张照片进行分块相似度检查。30 个样本带有 ICC 配置，检查色彩配置及关闭色彩管理后的结果。宽高比最大相对误差 0.19%。未做主观盲测。
- Chromium、Firefox、WebKit 共 126 次页面对照，样式、节点、图片选择、页面错误及资源问题一致。HooBank 与 Charan 再做 12 次 Firefox 复核。
- macOS ARM64 类型、格式检查及 405 项测试通过。浏览器回归 Chromium 125 项、Firefox 和 WebKit 各 108 项通过（各含 2 个仅加载 Chromium 专用测试文件的记录）。本地 Linux ARM64 虚拟机在 Node 22 和 24 下各通过 175 项。离线安装本地 tgz 验证 Vite 7.3.8、8.4.4，以及 Sharp 缺失与恢复。未验证远程 CI、Linux x64、Windows、手机真机和线上访问。

## 测量方法

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用之前已适配 Vite 的项目副本，只改 vite.config.ts 接入插件。默认配置三轮交替执行，每次冷构建启用独立缓存目录，保留操作系统文件缓存。热构建用新的 Node 进程复用磁盘缓存。完整 CLI 耗时包括进程启动、Vite、插件、写盘和退出。峰值 RSS 取 Node 主进程的 process.resourceUsage().maxRSS，不含独立 Sass 等子进程。
- 每个项目还进行两版详细报告冷、热构建及复用 P41 缓存的升级测试。默认模式与详细模式独立计时，不将两者混算。计时期间可选验证器仍在开发，常规构建未开启验证。最终构建模块再用 21 站逐一做冷、热构建，比对目录内容，复核不再计入耗时。
- Chromium 159，每次访问新建上下文，视口高 823 px，CPU 降速 4 倍，下行 500 KB/s、上行 125 KB/s、延迟 80 ms。慢网为 200 KB/s、75 KB/s、150 ms。使用本地服务和离线策略。多浏览器并行，部分时段有其他回归测试在运行，绘制时间仅作方向参考。
