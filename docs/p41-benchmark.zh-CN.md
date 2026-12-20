# AssetTally P41 构建稳定性与离线验证

沿用 P40 的 20 个固定版本开源项目，React 6 站、Vue 6 站、原生 HTML 8 站。额外对照 HooBank 不计入汇总。[逐轮数据、源码指纹和项目版本](./p41-samples.json)

三项对比均按 **普通 Vite / P40 / P41** 排列，两项对比按 **P40 → P41** 排列。时间单位为 ms。MB 为十进制，MiB 为二进制。

## 结论

- 20 站热构建逐站中位数合计 10,272 → 10,152 ms（−1.2%），三轮总和都低于 P40。冷构建 15,023 → 14,959 ms（−0.4%）。幅度较小，不能据此保证其他机器也会提速。
- React Portfolio 七轮默认冷构建 1,196 → 1,112 ms，主进程峰值中位数 435.7 → 353.8 MiB。前两批连续热构建中位数一升一降，MAD 均上升。其他测试结束后的 12 轮热构建复测中位数 983 → 966.5 ms，MAD 79.5 → 24.5 ms，最慢一轮 1,500 → 1,831 ms。**波动改善尚未跨批次稳定复现**。注意详细报告批次的两版耗时都明显抬高。
- 同一批产物换用新版验证器，React Portfolio 从只采到 1 张图、LCP 为 0，改为记录 36 张已解码图片与非零 LCP。外部依赖缺失仍限制可比性。20 站中没有把任何原先报错的站点改判为通过。
- P41 优化集中在构建过程和验证器。P40 与 P41 图片文件一致，首屏绘制的小幅差异不能归因于插件提速。

## React Portfolio

默认配置每轮用新进程，复用上一轮磁盘缓存。下表为中位数与中位绝对偏差（MAD）。连续复测略去同批首次冷构建，详细报告批次每轮都重建缓存。批次运行期间有明显的共同耗时漂移，所有样本均保留。

| 批次 | 次数 | 耗时中位数 P40 → P41 | MAD P40 → P41 | 同轮差中位数 | P41 更快 |
|---|---|---|---|---|---|
| 主测热 | 3 | 943 → 917 | 30 → 1 | -27 | 2/3 |
| 连续热 A | 7 | 923 → 973 | 26 → 66 | +55 | 3/7 |
| 连续热 B | 10 | 1622 → 1540.5 | 79 → 91.5 | -54 | 7/10 |
| 详细冷 | 7 | 1689 → 1742 | 307 → 316 | +25 | 3/7 |
| 详细热 | 7 | 1444 → 1643 | 225 → 155 | +39 | 2/7 |

七轮详细冷构建，主进程峰值 RSS 中位数 439.9 → 353.4 MiB。P41 编码子进程在最后一次回复时的峰值中位数为 145.4 MiB。将编码期间父子进程分别记录的高水位相加，再和主进程最终高水位取较大值，逐轮取中位数得到 401.9 MiB。该估算可能重复计算共享内存，未采集子进程最后回复到退出之间的变化，也未计入 Sass 等其他进程。无法据此断言整机峰值降幅。

仅对满足门槛的冷构建启用短生命周期编码进程，在渲染前退出。热构建未启动编码进程，七轮详细热构建都复用了 3 次 Sass 分析，无新增编码。常见 Vite 外壳使用保留源位置的轻量解析，遇到自定义内容交回通用解析器。小文件读取减少异步封装开销。

等待其他测试结束后，再用三个模式轮换执行，各自冷启动一次后连续测 12 次。下表包含所有热构建，便于区分整机波动和插件成本。

| 模式 | 12 次热构建中位数 | MAD | 最快 | 最慢 |
|---|---|---|---|---|
| vite | 847.5 | 46.5 | 758 | 1243 |
| p40 | 983 | 79.5 | 864 | 1500 |
| p41 | 966.5 | 24.5 | 895 | 1831 |

另做一次高负载实验，在热构建 HTML 转换阶段提前遍历本地 JSON。同期有浏览器和 Linux 虚拟机运行，七轮详细热构建中位数 7,410 → 7,525 ms，MAD 423 → 709 ms。所有产物一致。该实验未显示稳定收益，未合入，也不计入主测。

## 回归检查

运行 `node tests/build-regression.mjs docs/p41-samples.json p40 p41`。对同一批次每个站点、每轮合计分别检查冷、热构建。至少三轮，至少三分之二变慢，且配对差中位数同时超过 20 ms（合计按站点数累加）、基线的 3% 和配对差 MAD 的两倍时，命令以非零状态退出。用于发现需要复测的项目，不能替代显著性检验。

本次 20 站未触发以上报警。三轮合计的配对差中位数分别为冷构建 −111 ms、热构建 −229 ms。站点中位数相加与对每轮合计取中位数的计算顺序不同。报告仍逐项保留未达到报警门槛的回退，例如 Vuefolio 热构建和 Foxy 冷构建。

## 默认配置的 20 站对照

冷构建按站点中位数相加，P41 较 P40 变化 -64 ms（-0.4%），13 站更快。

热构建按站点中位数相加，P41 较 P40 变化 -120 ms（-1.2%），11 站更快。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 10353 / 15023 / 14959 | 10179 / 10272 / 10152 |
| 站点主进程峰值 RSS 中位数 MiB | 209.0 / 312.6 / 313.8 | 208.5 / 211.2 / 211.1 |
| 站点主进程峰值 RSS 最大值 MiB | 843.1 / 672.0 / 666.0 | 837.3 / 439.5 / 441.8 |
| 第 1 轮合计 | 10435 / 15218 / 15040 | 10322 / 10562 / 10202 |
| 第 2 轮合计 | 10420 / 15138 / 15027 | 10342 / 10195 / 10123 |
| 第 3 轮合计 | 10251 / 14980 / 15256 | 10180 / 10380 / 10151 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 388 / 1102 / 1124 | 377 / 510 / 503 | 328.8 / 672.0 / 666.0 | 327.1 / 351.5 / 350.3 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 437 / 911 / 905 | 445 / 608 / 591 | 393.7 / 633.6 / 641.1 | 390.8 / 411.7 / 406.7 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 193 / 644 / 647 | 183 / 266 / 256 | 130.3 / 260.7 / 260.5 | 130.1 / 150.6 / 149.3 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 195 / 727 / 753 | 192 / 273 / 263 | 134.5 / 320.1 / 322.9 | 134.2 / 181.1 / 180.4 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 447 / 615 / 614 | 437 / 531 / 511 | 271.5 / 305.2 / 306.5 | 272.0 / 283.7 / 279.7 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 384 / 419 / 397 | 378 / 385 / 384 | 236.5 / 238.2 / 235.1 | 233.5 / 238.8 / 234.9 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 257 / 277 / 283 | 261 / 274 / 290 | 159.8 / 165.2 / 164.7 | 158.0 / 167.0 / 163.9 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 824 / 1144 / 1107 | 796 / 943 / 917 | 329.7 / 436.4 / 353.8 | 329.6 / 355.5 / 353.0 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 534 / 654 / 632 | 540 / 640 / 655 | 360.2 / 390.2 / 384.5 | 356.7 / 388.3 / 382.9 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 515 / 559 / 543 | 493 / 523 / 565 | 229.0 / 230.1 / 231.6 | 227.9 / 230.5 / 230.7 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 375 / 419 / 399 | 373 / 383 / 393 | 189.1 / 191.0 / 194.5 | 189.1 / 191.8 / 191.6 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 388 / 410 / 409 | 405 / 417 / 406 | 248.2 / 248.1 / 251.7 | 246.8 / 249.0 / 248.9 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3433 / 2539 / 2650 | 3336 / 2144 / 2006 | 843.1 / 534.6 / 547.0 | 837.3 / 435.6 / 430.9 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 771 / 895 / 847 | 769 / 777 / 768 | 426.1 / 473.2 / 481.4 | 424.6 / 439.5 / 441.8 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 249 / 640 / 640 | 250 / 337 / 359 | 153.0 / 216.9 / 215.8 | 149.0 / 174.0 / 174.1 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 203 / 852 / 835 | 193 / 251 / 235 | 107.1 / 324.4 / 326.3 | 107.0 / 118.8 / 118.0 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 171 / 229 / 231 | 165 / 204 / 212 | 113.6 / 136.4 / 136.4 | 113.9 / 125.3 / 126.0 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 206 / 928 / 909 | 196 / 299 / 310 | 134.9 / 334.0 / 321.0 | 134.5 / 188.5 / 188.6 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 190 / 304 / 293 | 194 / 242 / 254 | 129.2 / 173.6 / 173.6 | 129.0 / 142.0 / 142.1 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 193 / 755 / 741 | 196 / 265 / 274 | 131.0 / 322.3 / 322.7 | 132.0 / 177.9 / 178.8 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 359 / 2985 / 2999 | 368 / 456 / 465 | 189.2 / 571.0 / 566.8 | 188.7 / 215.2 / 213.8 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P41 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

React 四站使用三轮主测加四轮额外冷构建。热构建另开缓存，预热一次后测 6 至 7 次。React Portfolio 此处对应前文的连续热 A。每轮交替先后执行两版，配对差为同一轮 P41 减 P40 后取中位数。Vuefolio 和 Foxy 冷构建只使用三轮主测。

| 项目 | 中位数 | 变化 | 配对差 | P41 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| shadcn 冷 | 634 → 614 | -3.2% | -3.0 | 4/7 | 307.7 → 305.4 |
| shadcn 热 | 522 → 529 | +1.3% | +5.0 | 3/7 | 281.5 → 279.3 |
| React Portfolio 冷 | 1196 → 1112 | -7.0% | -60.0 | 6/7 | 435.7 → 353.8 |
| React Portfolio 热 | 923 → 973 | +5.4% | +55.0 | 3/7 | 355.3 → 353.2 |
| Portfolio V2 冷 | 1120 → 1149 | +2.6% | -4.0 | 4/7 | 659.8 → 664.2 |
| Portfolio V2 热 | 498 → 509.5 | +2.3% | +9.0 | 3/6 | 350.7 → 351.2 |
| Charan 冷 | 945 → 912 | -3.5% | -26.0 | 5/7 | 633.6 → 643.7 |
| Charan 热 | 625 → 625 | +0.0% | +13.0 | 2/6 | 408.0 → 405.0 |
| Vuefolio 冷 | 559 → 543 | -2.9% | -14.0 | 2/3 | 230.1 → 231.6 |
| Vuefolio 热 | 524 → 522 | -0.4% | -9.0 | 5/7 | 228.4 → 229.9 |
| Foxy 冷 | 2539 → 2650 | +4.4% | +111.0 | 0/3 | 534.6 → 547.0 |
| Foxy 热 | 2172.5 → 2491 | +14.7% | +261.5 | 2/6 | 436.0 → 434.5 |

| 预热后性能 | 普通 Vite | P40 | P41 | P41 相对 Vite |
|---|---|---|---|---|
| React Portfolio | 849 | 923 | 973 | +124 |
| shadcn | 452 | 522 | 529 | +77 |
| Vuefolio | 529 | 524 | 522 | -7 |

## 诊断和实际收益

构建摘要按最终图片路径去重，给出新增图片、被移除的原图、公开副本节省量和净变化。正值表示图片文件占用增加。下表额外列出普通 Vite 到 P41 的目录实测差和 390 px 三倍屏滚动前图片传输差，负值表示减少。诊断中的净变化仅涵盖插件追踪的独立图片文件，内联图片、其他资源以及后续插件写入均可能带来差异。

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

另用本版内置验证器分别对普通 Vite 和 P41 独立测三次。下表用 savedBytes 的符号，正值表示节省。对不可比页面不计算收益。完整样本见 JSON 的 verified。

| 项目 | 状态 | 滚动前节省 B | 其中图片节省 B | 滚动后累计节省 B | FCP 变化 | LCP 变化 | CLS 变化 |
|---|---|---|---|---|---|---|---|
| HooBank | passed | 1524305 | 1525188 | 756007 | 20 | -4760 | -0.00236 |
| React Portfolio | inconclusive | — | — | — | — | — | — |
| Vuefolio | passed | 31 | 0 | 31 | -32 | -32 | 0 |

## 验证器对照

固定 P41 产物，两版验证器分别做一次 390 px 三倍屏访问，沿用项目的路径及既有配置，va1 与 v10 保留各自已有的就绪选择器。表中只比较采样完整性及判定，不用单次访问计算收益。外部请求保持离线拦截。新版本等待页面可见、遮罩退出及本地请求稳定，并在滚动后重新等待。外部请求和错误的关联只是一种推断。

20 站的通过 / 无法判定 / 失败为 2 / 9 / 9 → 2 / 14 / 4。5 站的异常与被拦截的 fetch 或脚本存在关联，均改为无法判定。其余 4 站仍有本地 HTTP 错误、图片损坏或独立脚本异常。没有完整联网对照，不能将状态变更数量解释为准确率。

首次验证发现 React Portfolio 的常驻正文容器名含 preloader，导致正文出现后仍等待至超时。修正后依据遮罩位置、状态和可见区域判断，重新跑完 21 站。该页首屏等待 4,453 ms，LCP 2,656 ms。普通 Vite 和 P41 各三次复测均取得正文，但因外部字体与统计接口被拦截，验证器不输出比较收益。用于移动端矩阵的旧脚本单独列在下一节。

| 项目 | 状态 P40 → P41 | 滚动前 DOM 图片数 | LCP ms | P41 原因或错误 |
|---|---|---|---|---|
| adrianhajdin/project_hoobank | passed → passed | 28 → 28 | 584 → 560 | — |
| Sricharan106/portfolio-V2 | inconclusive → inconclusive | 3 → 3 | 828 → 824 | external-blocked |
| CharanMunur/Portfolio | failed → failed | 133 → 133 | 1320 → 1232 | 404 /api/github、404 /api/visitors、external-blocked |
| marynganga/Restaurant-Website-Template | inconclusive → inconclusive | 21 → 21 | 744 → 740 | external-blocked |
| StartBootstrap/startbootstrap-landing-page | inconclusive → inconclusive | 3 → 3 | 1388 → 1384 | external-blocked |
| leoMirandaa/shadcn-landing-page | inconclusive → inconclusive | 10 → 10 | 644 → 644 | external-blocked、unresolved-image |
| traintocode/landing-page-react-tailwind | passed → passed | 0 → 0 | 652 → 656 | — |
| Riskooooo/react-tailwind-landing-template | inconclusive → inconclusive | 1 → 1 | 380 → 368 | external-blocked、unresolved-image |
| ryanbalieiro/react-portfolio-template | failed → inconclusive | 1 → 36 | 0 → 2656 | external-blocked、possible-external-error |
| Halex-dev/portfolio | inconclusive → inconclusive | 1 → 1 | 940 → 1952 | external-blocked |
| ralodev/vuefolio | passed → passed | 5 → 5 | 604 → 648 | — |
| merakiuilabs/hero-header-template | inconclusive → inconclusive | 13 → 13 | 432 → 316 | external-blocked、unresolved-image |
| cruip/vuejs-admin-dashboard-template | inconclusive → inconclusive | 6 → 6 | 1204 → 1212 | external-blocked |
| ryanbalieiro/vue-agency-landing-page-template | failed → inconclusive | 30 → 30 | 1904 → 1940 | external-blocked、possible-external-error |
| primefaces/sakai-vue | inconclusive → inconclusive | 8 → 8 | 1036 → 1040 | external-blocked |
| uideck/play-bootstrap | failed → failed | 37 → 37 | 1420 → 1464 | 404 /assets/images/logo/logo-2.svg、broken local image、external-blocked |
| faizmalkani/appsite | failed → failed | 5 → 5 | 556 → 548 | 404 /iron-a11y-keys-behavior/iron-a11y-keys-behavior.html、404 /iron-flex-layout/classes/iron-flex-layout.html、404 /iron-icon/iron-icon.html、404 /iron-iconset-svg/iron-iconset-svg.html、404 /paper-behaviors/paper-button-behavior.html、404 /paper-material/paper-material.html、404 /paper-ripple/paper-ripple.html、404 /paper-styles/color.html、404 /paper-styles/default-theme.html、404 /polymer/polymer.html、external-blocked、script error |
| JastinXyz/discord-bot-landing-page-web | failed → failed | 5 → 5 | 364 → 352 | external-blocked、script error |
| StartBootstrap/startbootstrap-agency | failed → inconclusive | 30 → 30 | 944 → 944 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-freelancer | failed → inconclusive | 13 → 13 | 272 → 292 | external-blocked、possible-external-error |
| StartBootstrap/startbootstrap-grayscale | failed → inconclusive | 4 → 4 | 236 → 228 | external-blocked、possible-external-error |

## 移动端回放

沿用 P40 对照所用的固定浏览器测试脚本，以下状态由旧脚本判定。React Portfolio 等待正文和至少 18 张图片出现再等 2.8 秒，Portfolio V2、Charan 额外等 1.2 秒，故不能和默认验证器的截取时机直接比较。390 px 三倍屏每个项目每组访问三次，其他档位各一次。逐站取中位数后汇总下载量，对绘制时间和 CLS 取站点中位数。为方便检查回退，表中包含离线资源不完整或页面报错的样本。它们只反映本次本地回放，不能用于推算线上收益。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 654 / 614 / 638 | 774 / 744 / 730 | 0.00000 / 0.00000 / 0.00000 | 0.85978 / 0.02395 / 0.02395 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 674 / 652 / 642 | 862 / 834 / 814 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 636 / 646 / 636 | 860 / 786 / 792 | 0.00000 / 0.00000 / 0.00000 | 0.85945 / 0.03422 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 648 / 624 / 650 | 864 / 798 / 788 | 0.00000 / 0.00000 / 0.00000 | 0.85955 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 30.948 / 10.668 / 10.668 | 27.899 / 7.609 / 7.609 | 1276 / 1232 / 1226 | 1684 / 1582 / 1580 | 0.00000 / 0.00000 / 0.00000 | 0.85971 / 0.03157 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 652 / 658 / 664 | 852 / 806 / 792 | 0.00000 / 0.00000 / 0.00000 | 0.85955 / 0.27379 / 0.03431 |


### 偶发的布局偏移

traintocode/landing-page-react-tailwind 在慢网首测的 P41 样本中出现 0.257 的 CLS，在 412 px ×1.75 首测的 P40 样本中也出现 0.274。两版完整目录哈希一致，390 px ×3 的三次主测中各有一次出现 0.257。追加复测中，慢网下三组都出现了该偏移，包括普通 Vite。以下每组追加三次独立访问，不替换原始值。表内为每次访问的 CLS。

| 场景 | 普通 Vite | P40 | P41 |
|---|---|---|---|
| 390 px ×3 | 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.2570 / 0.0000 | 0.0000 / 0.0000 / 0.0000 |
| 390 px ×3 慢网 | 0.2570 / 0.2570 / 0.2570 | 0.2570 / 0.2570 / 0.2570 | 0.2570 / 0.2570 / 0.0000 |
| 412 px ×1.75 | 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.0000 / 0.0000 | 0.0000 / 0.0000 / 0.0000 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P41 产物旧脚本检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 860 / 860 / 856 | 860 / 860 / 856 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1104 / 1104 / 1024 | 1484 / 1648 / 1480 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 864 / 808 / 724 | 864 / 808 / 724 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 480 / 236 / 216 | 4432 / 1428 / 1396 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 744 / 696 / 772 | 744 / 696 / 772 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 708 / 712 / 676 | 708 / 712 / 676 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 388 / 384 / 380 | 388 / 384 / 380 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1888 / 1804 / 1824 | 3308 / 2432 / 2460 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 1088 / 1008 / 1012 | 1088 / 1008 / 1012 | 0.00058 / 0.00058 / 0.00058 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 640 / 604 / 608 | 640 / 604 / 608 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 328 / 328 / 332 | 328 / 328 / 332 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1236 / 1268 / 1252 | 1236 / 1268 / 1252 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1504 / 1456 / 1448 | 2480 / 1936 / 1900 | 0.85962 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 840 / 780 / 796 | 1368 / 1000 / 1024 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 584 / 608 / 552 | 1456 / 1396 / 1400 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 608 / 592 / 568 | 608 / 592 / 568 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 508 / 376 / 344 | 508 / 376 / 356 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 544 / 236 / 220 | 1944 / 976 / 940 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 552 / 204 / 200 | 552 / 276 / 292 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 556 / 228 / 240 | 556 / 228 / 240 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 532 / 552 / 560 | 5300 / 552 / 560 | 0.01320 / 0.00000 / 0.00236 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p40 | 6 | 27 | 27 |
| p41 | 6 | 27 | 27 |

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

- 20 站和额外 HooBank 的 P40 与 P41 引用记录一致，直接比较有 19 站的构建文件逐字节相同。Portfolio V2 忽略 sitemap 的 lastmod，Foxy 归一化 Vue 作用域标识和关联入口哈希后也相同。最终构建、热构建、升级复用缓存均检查产物一致性。20 站涉及 433 个图片文件，热构建和升级复测均无需重新编码。
- 54 个衍生文件均通过程序检查，50 张 PNG 比较目标尺寸可见 RGBA，4 张照片进行分块相似度检查。30 个样本带有 ICC 配置，检查色彩配置及关闭色彩管理后的结果。宽高比最大相对误差 0.19%。未做主观盲测。
- Chromium、Firefox、WebKit 共 126 次页面对照，样式、节点、图片选择、页面错误及资源问题一致。HooBank 与 Charan 再做 12 次 Firefox 复核。
- macOS ARM64 类型、格式检查及 401 项测试通过。浏览器回归 Chromium 122 项、Firefox 和 WebKit 各 107 项通过（各含 1 个仅加载 Chromium 专用测试文件的记录）。本地 Linux ARM64 虚拟机在 Node 22 和 24 下各通过 171 项。离线安装本地 tgz 验证 Vite 7、8，以及 Sharp 缺失与恢复。未验证远程 CI、Linux x64、Windows、手机真机和线上访问。

## 测量方法

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用之前已适配 Vite 的项目副本，只改 vite.config.ts 接入插件。默认配置三轮交替执行，每次冷构建启用独立缓存目录，保留操作系统文件缓存。热构建用新的 Node 进程复用磁盘缓存。完整 CLI 耗时包括进程启动、Vite、插件、写盘和退出。峰值 RSS 取 Node 主进程的 process.resourceUsage().maxRSS，不含独立 Sass 等子进程。
- 每个项目还进行两版详细报告冷、热构建及复用 P40 缓存的升级测试。默认模式与详细模式独立计时，不将两者混算。
- Chromium 159，每次访问新建上下文，视口高 823 px，CPU 降速 4 倍，下行 500 KB/s、上行 125 KB/s、延迟 80 ms。慢网为 200 KB/s、75 KB/s、150 ms。使用本地服务和离线策略。多浏览器并行，部分时段有其他回归测试在运行，绘制时间仅作方向参考。
