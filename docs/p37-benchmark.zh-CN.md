# AssetTally P37 构建开销与单图解码预算

沿用 P36 的 20 个固定版本开源项目，覆盖 React 6 站、Vue 6 站和原生 HTML 8 站。HooBank 为额外对照，不计入汇总。[逐轮数据、仓库版本和源码指纹](./p37-samples.json)

接入仍只需在 `vite.config.ts` 中注册 `assetTally()`。下面的三项对比按 **普通 Vite / P36 / P37** 排列。两项对比按 **P36 → P37** 排列。时间单位为 ms。MB 使用十进制，MiB 使用二进制。

## 结论

- **Vuefolio 有可重复的改善。** 十二轮热构建有十轮更快，额外耗时从 46.5 降至 29.5 ms。Sakai 从 14 降至 12 ms，只有六轮更快。30 ms 以内是本机中位数，不能当成稳定上限。
- **整组构建未显示普遍加速。** 冷构建合计少用 97 ms，热构建合计多用 127 ms。Portfolio V2 和 Charan 常规冷构建的中位数略低，但配对后分别只有 3/8 和 2/8 轮更快。冷构建峰值 RSS 中位数分别增加 4.2 和 2.8 MiB。Foxy 三轮主测冷、热构建为 2,495 和 1,991 ms，仍优于普通 Vite 的 3,280 和 3,271 ms。
- **低内存信号下的主要收益在 Charan。** 六个中型卡片任务可以按单图估算成本分批并行，冷构建中位数从 1,655 降至 1,107 ms，代价是进程峰值 RSS 从 583.4 增至 635.9 MiB。Portfolio V2 仍需限制大图并发，低内存冷构建从 2,095 增至 2,119 ms。内存紧张时应同时关注进程峰值与调度器统计。
- **前端产物保持一致。** 390 px 三倍屏下，相对普通 Vite 的总下载量减少 66.6%，图片下载量减少 73.9%。两版插件逐站图片下载量中位数在六档设备与网络下相同。P37 较 P36 的 390 px FCP、LCP 分别多 12 和 30 ms，不能据此认定本次调度改变了浏览器表现。慢网下 traintocode 的 CLS 仍达 0.257。三种配置均有九站离线检查报错，未观察到 P37 新增错误类型或路径。

## 默认配置下的 20 站结果

每站三轮独立 CLI 构建，每轮先用空缓存，再复用同一缓存目录。逐站取中位数，再对时间求和。冷构建变化 -0.7%，11 站更快。热构建变化 +1.2%，8 站更快。每轮合计用于检查方向是否稳定。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 耗时合计 | 10180 / 14896 / 14799 | 9986 / 10172 / 10299 |
| 站点峰值 RSS 中位数 MiB | 207.8 / 313.5 / 311.9 | 207.4 / 214.0 / 212.7 |
| 站点峰值 RSS 最大值 MiB | 869.2 / 658.7 / 671.1 | 832.4 / 437.9 / 438.0 |
| 第 1 轮合计 | 12089 / 18100 / 18210 | 11651 / 12727 / 12792 |
| 第 2 轮合计 | 10128 / 14697 / 14707 | 9911 / 10009 / 9962 |
| 第 3 轮合计 | 9889 / 14667 / 14595 | 9953 / 10183 / 10272 |

| 框架 | 项目 | 冷构建 | 热构建 | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 377 / 1080 / 1099 | 368 / 513 / 535 | 324.1 / 658.7 / 671.1 | 327.2 / 356.2 / 357.0 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 457 / 885 / 915 | 431 / 605 / 612 | 395.3 / 642.7 / 650.8 | 397.2 / 416.0 / 418.8 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 195 / 646 / 642 | 183 / 295 / 269 | 131.0 / 262.2 / 263.1 | 130.7 / 155.1 / 154.2 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 205 / 749 / 745 | 182 / 280 / 281 | 135.1 / 325.5 / 325.5 | 134.4 / 187.9 / 188.2 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 479 / 607 / 620 | 432 / 538 / 534 | 268.7 / 307.0 / 302.0 | 270.7 / 291.0 / 287.7 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 387 / 403 / 390 | 384 / 414 / 385 | 233.7 / 237.2 / 235.1 | 235.6 / 242.4 / 233.7 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 245 / 269 / 284 | 261 / 265 / 267 | 158.3 / 163.3 / 165.2 | 160.4 / 165.0 / 164.1 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 909 / 1271 / 1221 | 820 / 958 / 1003 | 330.3 / 432.8 / 426.3 | 330.7 / 356.7 / 358.6 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 515 / 691 / 672 | 513 / 639 / 662 | 365.4 / 387.2 / 386.3 | 358.6 / 387.1 / 384.0 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 490 / 527 / 515 | 493 / 509 / 497 | 227.1 / 232.2 / 228.7 | 226.1 / 231.3 / 228.4 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 355 / 385 / 389 | 365 / 389 / 393 | 188.5 / 195.3 / 196.6 | 188.8 / 196.7 / 192.2 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 376 / 404 / 430 | 367 / 387 / 395 | 248.0 / 249.1 / 251.5 | 248.9 / 249.3 / 249.7 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3280 / 2558 / 2495 | 3271 / 1929 / 1991 | 869.2 / 533.5 / 527.3 | 832.4 / 437.9 / 438.0 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 753 / 826 / 828 | 760 / 767 / 768 | 425.2 / 480.7 / 478.4 | 420.0 / 434.3 / 434.5 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 231 / 639 / 616 | 233 / 353 / 346 | 153.1 / 214.4 / 215.0 | 152.2 / 186.0 / 184.8 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 186 / 820 / 806 | 190 / 236 / 233 | 107.3 / 324.7 / 324.9 | 107.4 / 121.7 / 122.4 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 161 / 211 / 212 | 157 / 208 / 225 | 114.2 / 136.0 / 136.1 | 114.3 / 136.0 / 136.0 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 193 / 894 / 882 | 190 / 320 / 317 | 134.2 / 330.1 / 321.7 | 134.0 / 195.4 / 197.0 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 197 / 304 / 314 | 191 / 276 / 274 | 128.8 / 178.5 / 178.7 | 129.1 / 162.1 / 163.3 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 189 / 727 / 724 | 195 / 291 / 312 | 131.3 / 320.0 / 322.2 | 131.7 / 191.4 / 190.5 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 331 / 3041 / 3014 | 369 / 491 / 444 | 188.6 / 566.1 / 574.5 | 191.5 / 219.2 / 216.2 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，其中图片 46.537 / 48.723 / 48.723 MB。P37 总产物较普通 Vite 变化 +3.1%。

## 重点项目复测

冷构建为三轮主测加五轮独立补测。热构建另开缓存，Vuefolio 和 Sakai 各预热一次后测 12 次，其余项目各预热一次后测 6 次。轮换两版执行顺序。配对差按每轮 P37 减 P36 后取中位数，与分别取中位数后相减的结果可能不同。

| 项目 | 中位数 | 变化 | 配对差 | P37 更快 | 峰值 RSS 中位数 MiB |
|---|---|---|---|---|---|
| Vuefolio 冷 | 521 → 504.5 | -3.2% | -8.5 | 7/8 | 233.0 → 228.6 |
| Vuefolio 热 | 532 → 515 | -3.2% | -18.0 | 10/12 | 232.2 → 229.7 |
| Sakai 冷 | 822 → 821 | -0.1% | -6.5 | 5/8 | 481.0 → 478.5 |
| Sakai 热 | 771 → 769 | -0.3% | -0.5 | 6/12 | 434.0 → 440.7 |
| Portfolio V2 冷 | 1093 → 1089 | -0.4% | +11.0 | 3/8 | 665.8 → 670.0 |
| Portfolio V2 热 | 539 → 523.5 | -2.9% | -12.5 | 6/6 | 355.1 → 354.9 |
| Charan 冷 | 922 → 909.5 | -1.4% | +7.0 | 2/8 | 640.1 → 642.9 |
| Charan 热 | 628 → 635.5 | +1.2% | +14.0 | 2/6 | 408.6 → 414.9 |
| Foxy 冷 | 2510 → 2497 | -0.5% | +27.5 | 3/8 | 530.5 → 534.2 |
| Foxy 热 | 2084.5 → 2073.5 | -0.5% | -11.0 | 3/6 | 440.1 → 439.5 |

| 固定开销 | 普通 Vite 热构建 | P36 额外耗时 | P37 额外耗时 | P37 提前跳过的模块 |
|---|---|---|---|---|
| Vuefolio | 485.5 | +46.5 | +29.5 | 10 |
| Sakai | 757 | +14 | +12 | 25 |

额外耗时是各自中位数与普通 Vite 的差值，包含 Vite 自身的波动。插件保留目录预检和源文件内容校验。模块预检分批读取，先检查中间区块是否可能存在。别名解析后再按实际文件类型加载调度逻辑。只在有相关产物时加载原图清理逻辑。默认摘要仍检查未解析的缓存 URL 和产物文件，跳过详细报告的数据整理。

Vuefolio 首次 12 轮复测的热构建中位数为 493 / 531.5 / 532.5 ms。追踪发现项目和插件各有一套同版本的 Vue 编译器。最后一项改动只影响轻量 Vue 解析。它检查组件所在项目的模块缓存，且仅在两个编译器均已加载、版本均匹配时复用。未加载、版本不一致或无法解析都走插件原有路径。没有增加运行时依赖。

## 图片处理与内存

每张未命中缓存的候选按压缩字节数、解码通道和目标面积估算内存。RGB 每个源像素按 3 字节，RGBA 与缺少通道信息的旧索引按 4 字节。缩放、编码和校验按目标像素预留 12 字节，带色彩配置的图按 16 字节。像素和字节额度同时申请，超预算的大图可单独进入。队列按到达顺序处理。失败或完成后释放额度。

编码器启动时取 Node 已知可用内存和进程上限中较低者的 1/8，最低 16 MiB，常规最高 96 MiB，低内存最高 48 MiB。未知读数不作为限制。共享 PNG 缓冲池单独限制在 24 或 12 MiB。估算覆盖当前工作，无法限制框架和原生库的全部 RSS。

以下为详细报告模式单独采集的一轮冷构建。估算字节和进程 RSS 有不同含义。热缓存命中会在申请额度前返回。

| 项目 | P37 估算峰值 MiB | 字节预算 MiB | 因字节等待 | 独占任务 | PNG 池峰值 MiB | 热构建重编码 |
|---|---|---|---|---|---|---|
| Vuefolio | 0.0 | 96.0 | 0 | 0 | 0.0 | 0 |
| Sakai | 4.0 | 96.0 | 0 | 0 | 1.0 | 0 |
| Portfolio V2 | 83.5 | 96.0 | 0 | 0 | 20.5 | 0 |
| Charan | 63.5 | 96.0 | 0 | 0 | 23.7 | 0 |
| Foxy | 18.3 | 96.0 | 0 | 0 | 0.2 | 0 |

### 低内存对照

单独模拟 `process.availableMemory()` 返回 384 MiB，每站各版三组冷热构建。两版均施加相同信号。未对操作系统设置实际内存硬上限，不能将结果解释为可在 384 MiB 容器完成构建。

| 项目 | 冷构建 | 变化 | 配对差 | P37 更快 | 冷峰值 RSS MiB | 热构建 | 热峰值 RSS MiB | P37 并行方案峰值 |
|---|---|---|---|---|---|---|---|---|
| Sakai | 823 → 810 | -1.6% | -21.0 | 3/3 | 483.2 → 480.0 | 762 → 766 | 437.2 → 439.2 | 1 |
| Portfolio V2 | 2095 → 2119 | +1.1% | -12.0 | 2/3 | 573.6 → 578.7 | 510 → 508 | 356.2 → 357.0 | 2 |
| Charan | 1655 → 1107 | -33.1% | -543.0 | 3/3 | 583.4 → 635.9 | 586 → 603 | 416.7 → 415.4 | 2 |
| Foxy | 2681 → 2667 | -0.5% | -35.0 | 2/3 | 541.1 → 530.2 | 1924 → 1914 | 444.7 → 448.6 | 2 |

## 缓存与构建一致性

- 含额外对照的 21 站，详细报告模式热构建共重新编码 0 次，加载 Sharp 0 次。复制 P36 缓存后用 P37 构建，重新编码 0 次，命中 132 个候选。旧索引缺少通道信息时采用四通道保守估算。
- Sakai 和 Foxy 各在独立副本改一处 Vue 图片引用，Foxy 再改一次 Sass 主题色，保持源码长度和修改时间不变。每次修改后，复用缓存的产物和引用记录与独立冷构建相符，还原后与初始构建相符。
- 19 个项目的 P36 与 P37 完整目录 SHA-256 相同。另两站只对 Portfolio V2 的 sitemap 更新时间、Foxy 的 Vue 作用域 ID 与关联入口文件名做规范化，随后逐文件校验通过。20 站共 433 个图片文件的相对路径及 SHA-256 完全一致。所有被测构建均与各自用于浏览器测试的版本核对。
- 默认配置主测计入 378 次 CLI 构建，另有 78 次固定开销热构建组、42 次热构建组、50 次补充冷构建。详细报告对照 84 次，低内存模式对照 48 次，旧版缓存升级 21 次。版本对照采用串行计时，轮换执行顺序。文件搬移、校验和跨浏览器测试不计入 CLI 耗时。

### Vue 复测范围

最后的编译器复用改动仅由轻量 Vue 分析路径触发。对走该路径的 Vuefolio、Meraki 和 Cruip 重跑了默认配置三轮对照，并重跑 Vuefolio 的 12 次热构建和 5 轮补充冷构建。表格采用复测结果，其余站点保留原先的成对计时。首轮默认配置主测和热构建数据保存在 `beforeReuse` 和 `priorHot`。所有 21 站另用最终版重跑详细报告冷、热及 P36 缓存升级构建，逐项比对浏览器测试产物和引用，移动端数据沿用相同产物的实测值。

## 移动端

下载量指滚动前 20 站合计的压缩传输量。每个站点和设备取三次中位数，再求各站 FCP、LCP、CLS 的中位数。最后一列另列出最高站点 CLS。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 666 / 662 / 662 | 806 / 712 / 712 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.02395 / 0.02395 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 676 / 646 / 658 | 866 / 792 / 822 | 0.00000 / 0.00000 / 0.00000 | 0.85955 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 660 / 674 / 674 | 922 / 790 / 790 | 0.00000 / 0.00000 / 0.00000 | 0.85952 / 0.03422 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 654 / 654 / 654 | 858 / 794 / 810 | 0.00000 / 0.00000 / 0.00000 | 0.85970 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 30.999 / 10.645 / 10.645 | 27.950 / 7.587 / 7.587 | 1272 / 1246 / 1246 | 1676 / 1564 / 1562 | 0.00000 / 0.00000 / 0.00000 | 0.85955 / 0.25696 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 648 / 650 / 628 | 858 / 754 / 804 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.03422 / 0.03422 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS | P37 离线检查 |
|---|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 856 / 816 / 876 | 856 / 816 / 876 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1092 / 1036 / 1028 | 1440 / 1336 / 1332 | 0.00000 / 0.00000 / 0.00000 | failed |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 876 / 768 / 768 | 876 / 768 / 768 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 484 / 196 / 232 | 4436 / 1388 / 1388 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 720 / 696 / 716 | 720 / 696 / 716 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 696 / 688 / 680 | 696 / 688 / 680 | 0.00000 / 0.00000 / 0.00000 | passed |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 396 / 388 / 388 | 396 / 388 / 388 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1864 / 1808 / 1804 | 3324 / 2472 / 2464 | 0.76361 / 0.00055 / 0.00055 | failed |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 1104 / 1052 / 1084 | 1104 / 1052 / 1084 | 0.00056 / 0.00058 / 0.00057 | inconclusive |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 656 / 604 / 636 | 656 / 604 / 636 | 0.01293 / 0.01293 / 0.01293 | passed |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 328 / 328 / 336 | 328 / 328 / 336 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1316 / 1288 / 1288 | 1316 / 1288 / 1288 | 0.00000 / 0.00000 / 0.00000 | inconclusive |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1504 / 1456 / 1456 | 2496 / 1944 / 1896 | 0.85955 / 0.00000 / 0.00000 | failed |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 844 / 820 / 792 | 1416 / 1044 / 1004 | 0.08189 / 0.00004 / 0.00004 | inconclusive |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 596 / 604 / 588 | 1456 / 1404 / 1400 | 0.03157 / 0.03157 / 0.03157 | failed |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 600 / 564 / 568 | 600 / 564 / 568 | 0.00000 / 0.00000 / 0.00000 | failed |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 464 / 376 / 368 | 464 / 376 / 368 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 556 / 240 / 228 | 1944 / 944 / 948 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 548 / 204 / 204 | 548 / 276 / 272 | 0.00000 / 0.00000 / 0.00000 | failed |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 544 / 236 / 232 | 544 / 236 / 232 | 0.00000 / 0.00000 / 0.00000 | failed |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 528 / 548 / 544 | 5308 / 548 / 544 | 0.01320 / 0.00000 / 0.00000 | passed |

| 390 px ×3 离线检查 | 通过次数 | 无法判定次数 | 报错次数 |
|---|---|---|---|
| vite | 6 | 27 | 27 |
| p36 | 6 | 27 | 27 |
| p37 | 6 | 27 | 27 |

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
- Chromium、Firefox、WebKit 对 P36 与 P37 进行了 126 次页面访问，核对样式、节点、图片、页面错误和本地资源问题。Firefox 首读 HooBank 和 Charan 时部分懒加载图尚无可用宽度。两站另做 12 次逐图滚动和等待解码的访问，三轮最终宽度及选图均一致。原始差异与复测结果记录在 `lazyDecode`。Charan 的本地 API 404 仍存在。
- macOS ARM64 通过类型检查、格式检查、362 项单元与构建测试、119 项 Chromium、106 项 Firefox 和 106 项 WebKit 测试。离线安装本地压缩包覆盖 Vite 7.3.8 和 8.4.4、React、Vue、原生 HTML、缺少 Sharp 及恢复。Vite 8 会对缺少 ESM 声明的测试配置给出未来加载器提示。
- Linux ARM64 本地虚拟机在 Node 22.22.2 和 24.24.0 下各通过 132 项专项测试。原测试固定按四通道估算 RGB 图片，改为分别验证 RGB、RGBA 实际预留字节数、流式回退和串行构建结果。没有运行托管 CI、Linux x64、Windows、真实手机或生产 CDN 验证。

## 测量边界

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。使用已适配 Vite 的同一批项目副本。接入只改 `vite.config.ts`，性能测量未更改业务代码。冷构建使用新的 Vite 和插件缓存目录，保留操作系统文件缓存。热构建是新进程复用磁盘缓存，并非 HMR。RSS 取 `process.resourceUsage().maxRSS`，包含框架、Node、线程和原生库。
- Chromium 159，本地 gzip，外部请求拦截，视口高 823 px，CPU 降速 4 倍。常规下行 500 KB/s、延迟 80 ms，慢网 200 KB/s、150 ms。六档共采样 894 次。390 px 常规网络下所有站点三种配置独立测量，共 189 次。其余五档普通 Vite 和 P37 全部实测，Vuefolio、Sakai、Portfolio V2、Charan 和 Foxy 也实测 P36。其他 16 站这五档 P36 复用整目录哈希相同的 P37 测量，不能视作独立样本。
- 390 px 常规网络在其他回归完成后分 8 路测量。其余网络与宽度采用较高并发，部分与其他回归重叠。首屏计时容易受机器负载影响，尤其是依赖外部脚本、后端或本地缺失资源的站点。前端产物未发生实质变化，不能把首屏时间差归因于本次构建改动。
