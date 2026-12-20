# AssetTally P40 运行时图片、Sass 和收益诊断

沿用 P39 的 20 个固定版本开源项目，React 6 站、Vue 6 站、原生 HTML 8 站。额外对照 HooBank 不计入汇总。[逐轮数据、源码指纹和项目版本](./p40-samples.json)

三项对比均按 **普通 Vite / P39 / P40** 排列，两项对比按 **P39 → P40** 排列。时间单位为 ms。MB 为十进制，MiB 为二进制。

## 结论

**冷构建有改善，热构建波动仍未解决。** 最终七轮交替复测中，React Portfolio 默认冷构建中位数降低 5.9%，热构建降低 2.1%，两者各有五轮更快。热构建 MAD 从 47 增至 170 ms，冷构建峰值 RSS 中位数增加 11.1 MiB。
- React Portfolio 热构建的三次额外 Sass 编译全部命中布局缓存。七轮详细报告中，插件转换阶段的墙钟中位数从 516 降至 158 ms，完整热构建从 997 降至 944 ms。多个阶段重叠，阶段耗时缩短并不会等量转化为总耗时下降。
- 20 站三轮主测的站点中位数合计，冷构建节省 309 ms，热构建增加 72 ms。峰值 RSS 的站点中位数变化不足 3 MiB。默认配置仍有构建成本，冷构建比普通 Vite 多 4.59 秒，平均每站约 230 ms。
- 六档设备和网络下，P39 与 P40 的图片传输总量一致。390 px 三倍屏的图片传输合计比普通 Vite 少 73.9%。P39 与 P40 的 LCP 站点中位数同为 762 ms，FCP 增加 6 ms。不能据此判断线上绘制性能有改善。
- 用构建摘要评估额外磁盘成本，用浏览器基线评估访客下载量。内置验证器在 HooBank 上测得滚动前总下载量减少 62.47%。在 React Portfolio 的失败样本上，报告只显示观测值。

主测后加固了本地 Sass 文件与同名包的冲突检查。全部项目用最终代码重建，核对冷、热产物和引用。仅 React Portfolio 触发这条分析路径，另用默认配置做七轮交替复测，每轮均使用新的缓存目录。下文的「最终复测」与主测分开列出，源码指纹分别为 P40 和 P40BeforeGuard。最终全量重建与部分浏览器验证同时执行，仅作一致性检查。最终七轮在浏览器测试结束后单独计时，两版的耗时整体高于主测，跨批次的绝对差异不能归因于缓存保护。

## React Portfolio

构建时按最多 8 路读取本地 JSON，按发现顺序执行文件数和字节预算。图片按公开路径去重。普通绑定无需等待布局分析，只有需要共享缩略图的绑定才触发 Sass 解析。独立的图片编码可以和布局分析重叠。

缓存只保存经验证的缩略图宽度和 sizes 值。重新读取依赖内容，校验 Sass 编译器、版本、选项、组件选择器和高 DPR 策略。遇到同名候选、动态导入、自定义预处理或 PostCSS 时回到编译。页面真实样式仍由 Vite 编译。

冷构建取三轮主测和四轮加测，热构建另开缓存预热一次后测七次。详细报告再交替测七对，分别使用独立冷缓存和随后一次热构建。表中 MAD 表示与中位数差距的绝对值的中位数，越小表示典型波动越低。极值范围同时保留。

| 模式 | 中位数 | 变化 | 配对差 | P40 更快 | MAD | 最小至最大 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|---|---|
| 默认冷 | 1197 → 1160 | -3.1% | -47.0 | 6/7 | 35 → 33 | 1140–1249 → 1098–1685 | 431.7 → 435.6 |
| 详细冷 | 1285 → 1174 | -8.6% | -118.0 | 7/7 | 32 → 27 | 1218–1440 → 1104–1312 | 430.7 → 434.8 |
| 最终复测冷 | 1772 → 1667 | -5.9% | -29.0 | 5/7 | 76 → 82 | 1413–2047 → 1421–1919 | 426.7 → 437.8 |
| 默认热 | 1012 → 993 | -1.9% | -18.0 | 4/7 | 31 → 68 | 905–1104 → 887–1211 | 353.5 → 356.6 |
| 详细热 | 997 → 944 | -5.3% | -38.0 | 6/7 | 7 → 35 | 899–1095 → 903–1066 | 351.5 → 355.0 |
| 最终复测热 | 1495 → 1463 | -2.1% | -56.0 | 5/7 | 47 → 170 | 1242–1765 → 1141–1646 | 356.6 → 357.4 |

| 详细模式 | 模块阶段 | 插件转换 | 图片处理请求 | P40 扫描 JSON | P40 布局分析 | 其中 Sass | Sass 命中 / 编译 |
|---|---|---|---|---|---|---|---|
| 冷 | 889 → 772 | 860 → 745 | 368 → 541 | 108 | 448 | 403 | 0 / 3 |
| 热 | 641 → 597 | 516 → 158 | 13 → 48 | 94 | 19 | 0 | 3 / 0 |

最终版再固定各自的缓存目录，预热一次后交替启动十轮新进程。热构建中位数 980 → 966.5 ms，MAD 36 → 49 ms，P40 有 6/10 轮更快。原始数据在 React Portfolio 的 settled。

同一阶段多次调用按墙钟时间取并集，包含等待。不同阶段之间允许重叠，不能相加，也不能作为插件独占开销。React Portfolio 发现 13 份 JSON、26 张候选图，其中优化 10 张，8 张有响应式候选。

额外试验了共享 React 样式主题。78 个样式文件引用同一主题，该主题预处理输出 28,616 字节并包含实际样式规则，无法安全省略。五轮对照均未复用，冷构建从 1,113 ms 增至 1,135 ms，热构建从 896 ms 增至 933 ms，未采用。

## 默认配置的 20 站对照

冷构建按站点中位数相加，P40 较 P39 变化 -309 ms（-2.1%），10 站更快。

热构建按站点中位数相加，P40 较 P39 变化 +72 ms（+0.7%），9 站更快。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 10032 / 14932 / 14623 | 10170 / 10061 / 10133 |
| 站点峰值 RSS 中位数 MiB | 207.6 / 314.0 / 313.5 | 207.7 / 212.3 / 209.9 |
| 站点峰值 RSS 最大值 MiB | 855.1 / 674.0 / 667.4 | 822.3 / 439.7 / 437.5 |
| 第 1 轮合计 | 10184 / 14960 / 14912 | 10722 / 10100 / 10065 |
| 第 2 轮合计 | 10020 / 14932 / 14579 | 10246 / 10456 / 10280 |
| 第 3 轮合计 | 10160 / 15023 / 15129 | 9944 / 9892 / 10036 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 377 / 1132 / 1056 | 388 / 493 / 515 | 327.6 / 674.0 / 667.4 | 324.7 / 349.0 / 348.2 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 454 / 901 / 919 | 435 / 609 / 602 | 389.6 / 629.8 / 640.2 | 395.0 / 404.6 / 405.4 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 190 / 619 / 636 | 195 / 264 / 272 | 130.2 / 259.4 / 258.9 | 130.1 / 150.5 / 151.8 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 188 / 705 / 718 | 193 / 268 / 273 | 134.1 / 318.7 / 319.3 | 134.4 / 180.6 / 181.0 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 426 / 581 / 580 | 444 / 517 / 517 | 270.2 / 309.2 / 307.6 | 272.6 / 282.7 / 281.9 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 403 / 432 / 398 | 360 / 379 / 383 | 234.0 / 237.9 / 235.1 | 233.5 / 235.6 / 233.9 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 257 / 289 / 278 | 260 / 276 / 260 | 157.3 / 163.4 / 163.9 | 160.1 / 163.9 / 163.9 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 806 / 1190 / 1178 | 794 / 958 / 1037 | 328.1 / 433.0 / 436.9 | 327.8 / 355.0 / 353.2 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 514 / 626 / 648 | 528 / 632 / 648 | 357.7 / 384.2 / 387.1 | 360.7 / 383.5 / 381.3 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 496 / 524 / 500 | 529 / 534 / 539 | 226.5 / 228.3 / 228.2 | 227.3 / 228.9 / 228.5 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 382 / 391 / 395 | 372 / 411 / 379 | 188.7 / 191.1 / 190.8 | 188.0 / 195.7 / 191.2 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 380 / 387 / 399 | 377 / 400 / 385 | 252.6 / 249.7 / 250.1 | 252.0 / 248.0 / 248.9 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3209 / 2676 / 2455 | 3357 / 1942 / 1980 | 855.1 / 519.8 / 537.1 | 822.3 / 439.7 / 437.5 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 761 / 835 / 847 | 759 / 789 / 773 | 421.0 / 483.4 / 482.2 | 425.6 / 435.3 / 437.1 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 248 / 657 / 638 | 229 / 342 / 342 | 150.8 / 217.8 / 216.8 | 152.5 / 174.3 / 174.0 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 203 / 847 / 853 | 198 / 241 / 231 | 107.7 / 327.4 / 330.7 | 106.9 / 119.2 / 118.4 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 161 / 230 / 221 | 162 / 210 / 196 | 114.4 / 136.5 / 136.4 | 114.7 / 125.7 / 125.6 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 192 / 888 / 893 | 210 / 288 / 301 | 134.1 / 336.8 / 332.2 | 134.1 / 188.0 / 188.2 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 190 / 294 / 279 | 198 / 253 / 249 | 128.8 / 173.2 / 174.6 | 129.0 / 142.2 / 143.0 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 195 / 728 / 732 | 182 / 255 / 251 | 131.3 / 321.6 / 326.6 | 131.7 / 178.2 / 178.4 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 342 / 2916 / 2964 | 363 / 453 / 455 | 190.0 / 565.9 / 561.9 | 190.3 / 212.4 / 214.5 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P40 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

React 四站使用三轮主测加四轮额外冷构建。热构建另开缓存，预热一次后测 6 至 7 次。每轮交替先后执行两版，配对差为同一轮 P40 减 P39 后取中位数。Vuefolio 和 Foxy 冷构建只使用三轮主测。

| 项目 | 中位数 | 变化 | 配对差 | P40 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| shadcn 冷 | 589 → 581 | -1.4% | -1.0 | 4/7 | 309.2 → 305.8 |
| shadcn 热 | 511 → 515 | +0.8% | +29.0 | 2/7 | 281.2 → 283.4 |
| React Portfolio 冷 | 1197 → 1160 | -3.1% | -47.0 | 6/7 | 431.7 → 435.6 |
| React Portfolio 热 | 1012 → 993 | -1.9% | -18.0 | 4/7 | 353.5 → 356.6 |
| Portfolio V2 冷 | 1093 → 1056 | -3.4% | -38.0 | 5/7 | 665.9 → 667.4 |
| Portfolio V2 热 | 501.5 → 525 | +4.7% | +26.5 | 1/6 | 348.9 → 354.5 |
| Charan 冷 | 912 → 900 | -1.3% | -25.0 | 5/7 | 633.2 → 633.1 |
| Charan 热 | 601.5 → 582 | -3.2% | -12.5 | 5/6 | 409.5 → 407.5 |
| Vuefolio 冷 | 524 → 500 | -4.6% | -26.0 | 3/3 | 228.3 → 228.2 |
| Vuefolio 热 | 596 → 547 | -8.2% | -18.0 | 5/7 | 230.0 → 230.4 |
| Foxy 冷 | 2676 → 2455 | -8.3% | -221.0 | 3/3 | 519.8 → 537.1 |
| Foxy 热 | 2043.5 → 1973.5 | -3.4% | -55.0 | 4/6 | 434.7 → 436.4 |

| 预热后性能 | 普通 Vite | P39 | P40 | P40 相对 Vite |
|---|---|---|---|---|
| React Portfolio | 841 | 1012 | 993 | +152 |
| shadcn | 443 | 511 | 515 | +72 |
| Vuefolio | 518 | 596 | 547 | +29 |

## 诊断和实际收益

构建摘要按最终图片路径去重，给出新增图片、被移除的原图、公开副本节省量和净变化。正值表示图片文件占用增加。下表额外列出普通 Vite 到 P40 的目录实测差和 390 px 三倍屏滚动前图片传输差，负值表示减少。诊断中的净变化仅涵盖插件追踪的独立图片文件，内联图片、其他资源以及后续插件写入均可能带来差异。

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

另用本版内置验证器分别对普通 Vite 和 P40 独立测三次。下表用 savedBytes 的符号，正值表示节省。对不可比页面不计算收益。完整样本见 JSON 的 verified。

| 项目 | 状态 | 滚动前节省 B | 其中图片节省 B | 滚动后累计节省 B | FCP 变化 | LCP 变化 | CLS 变化 |
|---|---|---|---|---|---|---|---|
| HooBank | passed | 1524305 | 1525188 | 756007 | 24 | -4748 | -0.00236 |
| React Portfolio | failed | — | — | — | — | — | — |
| Vuefolio | passed | 31 | 0 | 31 | -20 | -20 | 0 |

HooBank 的图片文件净增加 615,460 B，但滚动前总流量降低 62.47%，滚动后累计降低 30.98%。Vuefolio 只减少 31 B，图片流量不变。React Portfolio 在普通 Vite 和 P40 下均有脚本错误。默认验证截到加载阶段，指定第 18 张图片为挂载条件后仍有错误，验证器未给出节省比例。

## 移动端回放

沿用 P39 的浏览器测试脚本。React Portfolio 等待正文和至少 18 张图片出现再等 2.8 秒，Portfolio V2、Charan 额外等 1.2 秒，故不能和默认验证器的截取时机直接比较。390 px 三倍屏每个项目每组访问三次，其他档位各一次。逐站取中位数后汇总下载量，对绘制时间和 CLS 取站点中位数。为方便检查回退，表中包含离线资源不完整或页面报错的样本。它们只反映本次本地回放，不能用于推算线上收益。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 660 / 632 / 640 | 788 / 718 / 724 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.02395 / 0.02403 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 626 / 612 / 618 | 822 / 762 / 762 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 644 / 642 / 638 | 846 / 780 / 792 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.03422 / 0.27379 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 662 / 640 / 632 | 862 / 808 / 824 | 0.00000 / 0.00000 / 0.00000 | 0.85957 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 31.006 / 10.645 / 10.645 | 27.956 / 7.587 / 7.587 | 1264 / 1218 / 1278 | 1728 / 1584 / 1574 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.25696 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 680 / 648 / 618 | 862 / 776 / 806 | 0.00000 / 0.00000 / 0.00000 | 0.85980 / 0.03422 / 0.03422 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P40 离线检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 804 / 788 / 792 | 804 / 788 / 792 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1004 / 972 / 964 | 1252 / 1232 / 1208 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 840 / 736 / 732 | 840 / 736 / 732 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 476 / 196 / 192 | 4436 / 1384 / 1384 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 676 / 680 / 656 | 676 / 680 / 656 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 668 / 644 / 652 | 668 / 644 / 652 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 372 / 376 / 372 | 372 / 376 / 372 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1856 / 1784 / 1788 | 3240 / 2380 / 2388 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 968 / 900 / 952 | 968 / 900 / 952 | 0.00038 / 0.00039 / 0.00057 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 580 / 556 / 560 | 580 / 556 / 560 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 308 / 308 / 308 | 308 / 308 / 308 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1104 / 1136 / 1128 | 1104 / 1136 / 1128 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1516 / 1436 / 1432 | 2428 / 1880 / 1872 | 0.85961 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 800 / 756 / 748 | 1388 / 984 / 972 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 584 / 580 / 584 | 1448 / 1392 / 1392 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 568 / 548 / 552 | 568 / 548 / 552 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 448 / 356 / 364 | 448 / 356 / 364 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 532 / 216 / 212 | 1940 / 944 / 944 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 536 / 200 / 192 | 536 / 272 / 276 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 528 / 228 / 216 | 528 / 228 / 216 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 516 / 520 / 524 | 5296 / 520 / 524 | 0.00236 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p39 | 6 | 27 | 27 |
| p40 | 6 | 27 | 27 |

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

- 20 站和额外 HooBank 的 P39 与 P40 引用记录一致，直接比较有 19 站的构建文件逐字节相同。Portfolio V2 忽略 sitemap 的 lastmod，Foxy 归一化 Vue 作用域标识和关联入口哈希后也相同。最终构建、热构建、升级复用缓存均检查产物一致性。20 站涉及 433 个图片文件，热构建和升级复测均无需重新编码。
- 54 个衍生文件均通过程序检查，50 张 PNG 比较目标尺寸可见 RGBA，4 张照片进行分块相似度检查。30 个样本带有 ICC 配置，检查色彩配置及关闭色彩管理后的结果。宽高比最大相对误差 0.19%。未做主观盲测。
- Chromium、Firefox、WebKit 共 126 次页面对照，样式、节点、图片选择、页面错误及资源问题一致。HooBank 与 Charan 再做 12 次 Firefox 复核。
- macOS ARM64 类型、格式检查及 395 项测试通过。浏览器回归 Chromium 119 项、Firefox 和 WebKit 各 106 项通过。本地 Linux ARM64 虚拟机在 Node 22 和 24 下各通过 165 项。离线安装本地 tgz 验证 Vite 7.3.8、8.4.4，以及 Sharp 缺失与恢复。Vite 8 的 CommonJS 夹具提示原生配置加载器不支持当前 ESM 写法，默认加载器通过。未验证远程 CI、Linux x64、Windows、手机真机和线上访问。

## 测量方法

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用之前已适配 Vite 的项目副本，只改 vite.config.ts 接入插件。默认配置三轮交替执行，每次冷构建启用独立缓存目录，保留操作系统文件缓存。热构建用新的 Node 进程复用磁盘缓存。完整 CLI 耗时包括进程启动、Vite、插件、写盘和退出。峰值 RSS 取 Node 主进程的 process.resourceUsage().maxRSS，不含独立 Sass 等子进程。
- 每个项目还进行两版详细报告冷、热构建及复用 P39 缓存的升级测试。默认模式与详细模式独立计时，不将两者混算。
- Chromium 159，每次访问新建上下文，视口高 823 px，CPU 降速 4 倍，下行 500 KB/s、上行 125 KB/s、延迟 80 ms。慢网为 200 KB/s、75 KB/s、150 ms。使用本地服务和离线策略。多浏览器并行，部分时段有其他回归测试在运行，绘制时间仅作方向参考。
