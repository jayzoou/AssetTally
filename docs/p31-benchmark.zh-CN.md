# AssetTally P31 冷构建内存与重复构建

同一批 20 个开源站点，另附 HooBank 对照。[逐轮 JSON、项目版本与源码指纹](./p31-samples.json)

**主要收益集中在 Portfolio V2**，冷构建峰值中位数减少 127.3 MiB。Foxy 和 Sakai 热构建分别节省 49 ms 和 16 ms。20 站冷构建峰值最高的项目由 Portfolio V2 变为 Foxy，站点中位数略升。390 px 常规网络下的总下载量相比普通 Vite 约低 66.6%，与 P30 持平。

**需要留意的代价**包括 Charan 冷构建中位数增加 17.5 ms，同时峰值减少 27.6 MiB。Foxy 热构建峰值 P90 增加 23.1 MiB。样本量较小，不能据此推断所有图片项目都能降低峰值或稳定提速。

## 重点项目

独立进程运行 `vite build`。下表只比较 P30 → P31。Portfolio V2 和冷构建耗时上升的 Charan 各用三轮主测加七轮补测，Foxy 和 Sakai 各用一次新缓存构建后连续八次热构建。两版轮换顺序，P90 取最近秩，最后一列按轮次配对。

| 项目与指标 | 中位数 | 变化 | P90 | P31 较低轮数 |
|---|---|---|---|---|
| Portfolio V2 冷构建峰值 RSS MiB | 780.5 → 653.2 | -16.3% | 795.3 → 666.6 | 10/10 |
| Portfolio V2 冷构建耗时 ms | 1134.5 → 1124.0 | -0.9% | 1161.0 → 1139.0 | 6/10 |
| Charan 冷构建峰值 RSS MiB | 660.8 → 633.2 | -4.2% | 669.8 → 641.3 | 10/10 |
| Charan 冷构建耗时 ms | 1112.5 → 1130.0 | +1.6% | 1136.0 → 1167.0 | 4/10 |
| Foxy 热构建峰值 RSS MiB | 605.5 → 599.2 | -1.0% | 610.4 → 633.5 | 5/8 |
| Foxy 热构建耗时 ms | 2638.5 → 2589.5 | -1.9% | 2752.0 → 2655.0 | 7/8 |
| Sakai 热构建峰值 RSS MiB | 449.8 → 442.5 | -1.6% | 457.3 → 451.7 | 7/8 |
| Sakai 热构建耗时 ms | 774.5 → 758.5 | -2.1% | 784.0 → 763.0 | 8/8 |

- 每个编码器为共享解码缓冲区预留最多 24 MiB。超过预算时按宽度从源文件处理。以 2,000 万估算像素控制同时处理的任务，超大任务单独运行。仅在确认每个像素完全不透明后，对部分大图省去透明通道。预算不约束整个进程的 RSS。
- Foxy 热构建 Sass 分析命中从 7 到 9 次。装饰性空白伪元素允许缓存，真实文字仍会阻止写入。同一轮复用编译器信息、依赖分析和内容摘要。Sakai 等项目的简单样式导入跳过完整解析，复杂语法回退。保留依赖变更校验、顺序及循环保护。
- 本轮未调整候选宽度、压缩质量和浏览器加载策略。433 个图片文件的相对路径和 SHA-256 与 P30 一致。冷、热构建和默认配置的完整产物也已核对，仅规范化 Portfolio V2 的 sitemap 时间与 Foxy 的 Vue 作用域 ID 和关联入口文件名。

## 20 站主测

以下各表顺序均为 **普通 Vite / P30 / P31**。每站每版三轮，先取站点中位数。冷构建耗时合计变化 -0.6%，10 站缩短。热构建合计变化 -1.1%，13 站缩短。小幅差异可能来自系统负载和框架编译波动。

| 指标 | 冷构建 | 热构建 |
|---|---|---|
| 合计 ms | 9702 / 15513 / 15418 | 9732 / 10856 / 10736 |
| 峰值 RSS 站点中位数 MiB | 206.8 / 316.2 / 317.3 | 207.7 / 216.5 / 216.9 |
| 峰值 RSS 最高站 MiB | 845.9 / 795.3 / 729.0 | 829.7 / 607.5 / 606.5 |

| 框架 | 固定版本 | 冷 ms | 热 ms | 冷峰值 MiB | 热峰值 MiB | 产物 MB |
|---|---|---|---|---|---|---|
| react | [Sricharan106/portfolio-V2](https://github.com/Sricharan106/portfolio-V2/tree/1f1ab47590fb098ba8e8c895c47d185222fb9091) | 350 / 1161 / 1115 | 359 / 503 / 505 | 324.6 / 795.3 / 652.5 | 326.1 / 364.1 / 361.0 | 17.921 / 19.970 / 19.970 |
| react | [CharanMunur/Portfolio](https://github.com/CharanMunur/Portfolio/tree/6570a2f849b5fb1513d82aa82c13d6e1ff3380ea) | 422 / 1094 / 1167 | 421 / 603 / 610 | 389.4 / 666.9 / 632.8 | 394.7 / 414.4 / 417.0 | 18.000 / 19.861 / 19.861 |
| html | [marynganga/Restaurant-Website-Template](https://github.com/marynganga/Restaurant-Website-Template/tree/1222f15e04965fe1fcf316e040f8f6afd1a64fb3) | 178 / 658 / 617 | 178 / 288 / 277 | 129.5 / 267.3 / 260.8 | 130.0 / 156.3 / 156.8 | 2.648 / 1.614 / 1.614 |
| html | [StartBootstrap/startbootstrap-landing-page](https://github.com/StartBootstrap/startbootstrap-landing-page/tree/247a46a2503c91d1157179eab297953438ec498b) | 180 / 700 / 719 | 179 / 281 / 279 | 133.8 / 326.7 / 326.8 | 133.8 / 197.3 / 194.4 | 2.310 / 1.398 / 1.398 |
| react | [leoMirandaa/shadcn-landing-page](https://github.com/leoMirandaa/shadcn-landing-page/tree/ae3716dbce5c8a26815222bb743994b5717938f1) | 431 / 596 / 598 | 416 / 523 / 542 | 270.8 / 308.8 / 310.4 | 267.8 / 284.5 / 285.7 | 0.557 / 0.557 / 0.557 |
| react | [traintocode/landing-page-react-tailwind](https://github.com/traintocode/landing-page-react-tailwind/tree/0c4fcbe4e98948bf4021384d582ef3865194d98b) | 371 / 385 / 369 | 359 / 366 / 371 | 236.2 / 241.3 / 234.7 | 234.8 / 234.3 / 233.8 | 0.919 / 0.919 / 0.919 |
| react | [Riskooooo/react-tailwind-landing-template](https://github.com/Riskooooo/react-tailwind-landing-template/tree/3978c2165099041cedb3ce226e032c878412124c) | 239 / 278 / 260 | 240 / 255 / 253 | 157.8 / 164.5 / 163.1 | 158.6 / 161.9 / 162.9 | 0.195 / 0.195 / 0.195 |
| react | [ryanbalieiro/react-portfolio-template](https://github.com/ryanbalieiro/react-portfolio-template/tree/81f0278a2fe9d7387c49b9fc22d1e293be9f7213) | 823 / 1228 / 1235 | 812 / 975 / 952 | 328.8 / 442.5 / 428.1 | 328.4 / 353.1 / 352.8 | 6.870 / 7.175 / 7.175 |
| vue | [Halex-dev/portfolio](https://github.com/Halex-dev/portfolio/tree/6a813bd12076e89018425352f7d51ae1859fac57) | 496 / 648 / 609 | 510 / 640 / 604 | 359.0 / 385.2 / 386.8 | 359.2 / 382.5 / 385.4 | 2.138 / 2.138 / 2.138 |
| vue | [ralodev/vuefolio](https://github.com/ralodev/vuefolio/tree/bb609054d9cbcfe370f3803fec140825384e360a) | 481 / 521 / 540 | 489 / 522 / 533 | 225.6 / 235.6 / 236.0 | 226.2 / 235.2 / 234.2 | 1.290 / 1.290 / 1.290 |
| vue | [merakiuilabs/hero-header-template](https://github.com/merakiuilabs/hero-header-template/tree/d6c882ba3643b19988173a5cb5ba25a617b30a62) | 356 / 411 / 397 | 356 / 374 / 385 | 188.0 / 195.7 / 197.9 | 189.2 / 193.8 / 193.8 | 0.077 / 0.077 / 0.077 |
| vue | [cruip/vuejs-admin-dashboard-template](https://github.com/cruip/vuejs-admin-dashboard-template/tree/1306a8aa7308b66cbfb1020067a25ae4d42f7192) | 375 / 389 / 397 | 371 / 390 / 388 | 246.8 / 252.1 / 253.0 | 249.5 / 251.1 / 254.7 | 0.661 / 0.661 / 0.661 |
| vue | [ryanbalieiro/vue-agency-landing-page-template](https://github.com/ryanbalieiro/vue-agency-landing-page-template/tree/1d8faf77ed723d764ff9492f941d8e524dc59f37) | 3121 / 3056 / 2986 | 3174 / 2639 / 2588 | 845.9 / 734.5 / 729.0 | 829.7 / 607.5 / 606.5 | 4.062 / 5.100 / 5.100 |
| vue | [primefaces/sakai-vue](https://github.com/primefaces/sakai-vue/tree/ec6b6ef53ad4fa7f2861277f50f2d9e236c40372) | 746 / 857 / 822 | 748 / 781 / 769 | 423.0 / 493.9 / 490.6 | 421.9 / 443.7 / 451.9 | 5.866 / 5.922 / 5.922 |
| html | [uideck/play-bootstrap](https://github.com/uideck/play-bootstrap/tree/96e57206252039b92ea5bfe84c71fbfd0c29a19c) | 224 / 620 / 642 | 226 / 355 / 353 | 152.5 / 218.2 / 222.8 | 153.0 / 189.8 / 190.6 | 2.201 / 2.154 / 2.154 |
| html | [faizmalkani/appsite](https://github.com/faizmalkani/appsite/tree/8bf6f2ee8f17624574572ab17096659f02a391f7) | 200 / 804 / 828 | 184 / 251 / 243 | 106.8 / 330.2 / 332.0 | 106.8 / 126.3 / 126.7 | 3.088 / 2.826 / 2.826 |
| html | [JastinXyz/discord-bot-landing-page-web](https://github.com/JastinXyz/discord-bot-landing-page-web/tree/913428649cd4dcc17778306b6709a15930c84f9c) | 161 / 219 / 215 | 158 / 222 / 211 | 114.3 / 139.2 / 138.6 | 114.6 / 138.4 / 138.3 | 0.396 / 0.396 / 0.396 |
| html | [StartBootstrap/startbootstrap-agency](https://github.com/StartBootstrap/startbootstrap-agency/tree/b2d5d5c6b1396bc5b0e8dd92c693b106cfb7cee1) | 187 / 880 / 883 | 187 / 312 / 313 | 134.2 / 328.1 / 328.2 | 134.0 / 198.8 / 200.0 | 1.266 / 1.168 / 1.168 |
| html | [StartBootstrap/startbootstrap-freelancer](https://github.com/StartBootstrap/startbootstrap-freelancer/tree/5bc65b4bd01e4ab63186395d5f95c7fdaa26216d) | 179 / 287 / 286 | 182 / 272 / 270 | 128.9 / 178.4 / 177.6 | 129.0 / 162.5 / 162.9 | 0.413 / 0.413 / 0.413 |
| html | [StartBootstrap/startbootstrap-grayscale](https://github.com/StartBootstrap/startbootstrap-grayscale/tree/d974402542d05abcbaa8d21d4dd78e53680f2edd) | 182 / 721 / 733 | 183 / 304 / 290 | 131.7 / 323.7 / 324.2 | 131.9 / 193.1 / 193.4 | 1.346 / 0.600 / 0.600 |
| react 额外 | [adrianhajdin/project_hoobank](https://github.com/adrianhajdin/project_hoobank/tree/54887f678438f5196d692de2a42727c2332e8e38) | 360 / 2894 / 2878 | 324 / 487 / 447 | 190.8 / 561.1 / 557.7 | 189.2 / 224.1 / 221.1 | 2.698 / 3.315 / 3.315 |

20 站产物合计 72.228 / 74.435 / 74.435 MB，含图片 46.537 / 48.723 / 48.723 MB。含额外样本的 63 次 P31 主测热构建共重新编码 0 次，加载编码器 0 次。

另复制首轮 P30 缓存后用 P31 构建，21 站均无重新编码，产物通过同样的比对。20 个主样本共命中 118 次候选缓存。

Portfolio V2 三轮主测预留的共享像素缓冲区峰值为 21.96 MiB，因共享预算不足改用直接缩放共 3 次。全部主样本三轮触发像素预算排队 0 次。大任务排队和失败释放另有压力回归测试。

## 移动端

滚动前的下载量按 20 个站点相加，FCP、LCP、CLS 取站点中位数，另列出各档最高站点 CLS。每站每档取三次中位数。390 px 常规网络的 Vite 和 P31 均为本轮采样。

| 宽度与 DPR | 总下载 MB | 图片 MB | FCP ms | LCP ms | CLS | 最高 CLS |
|---|---|---|---|---|---|---|
| 360 ×3 | 32.414 / 10.544 / 10.544 | 29.207 / 7.327 / 7.327 | 632 / 626 / 626 | 772 / 716 / 716 | 0.00000 / 0.00000 / 0.00000 | 0.85954 / 0.02395 / 0.02395 |
| 390 ×3 | 32.414 / 10.826 / 10.826 | 29.207 / 7.609 / 7.609 | 648 / 622 / 622 | 856 / 808 / 808 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.03157 / 0.03157 |
| 412 ×3 | 32.414 / 10.709 / 10.709 | 29.207 / 7.493 / 7.493 | 636 / 636 / 636 | 838 / 782 / 780 | 0.00000 / 0.00000 / 0.00000 | 0.85961 / 0.03422 / 0.03422 |
| 430 ×3 | 32.414 / 10.765 / 10.765 | 29.207 / 7.549 / 7.549 | 628 / 624 / 624 | 842 / 774 / 776 | 0.00000 / 0.00000 / 0.00000 | 0.85960 / 0.03638 / 0.03638 |
| 390 ×3 慢网 | 31.032 / 10.668 / 10.668 | 27.983 / 7.609 / 7.609 | 1238 / 1232 / 1232 | 1612 / 1564 / 1568 | 0.00000 / 0.00000 / 0.00000 | 0.85959 / 0.25696 / 0.25696 |
| 412 ×1.75 | 32.414 / 9.553 / 9.553 | 29.207 / 6.336 / 6.336 | 640 / 658 / 658 | 864 / 770 / 770 | 0.00000 / 0.00000 / 0.00000 | 0.85962 / 0.03422 / 0.03422 |

| 390 px ×3 | 总下载 MB | FCP ms | LCP ms | CLS |
|---|---|---|---|---|
| Sricharan106/portfolio-V2 | 12.673 / 0.967 / 0.967 | 824 / 824 / 824 | 824 / 824 / 824 | 0.00000 / 0.00000 / 0.00000 |
| CharanMunur/Portfolio | 5.629 / 2.082 / 2.082 | 1036 / 1000 / 1000 | 1440 / 1420 / 1420 | 0.00000 / 0.00000 / 0.00000 |
| marynganga/Restaurant-Website-Template | 2.080 / 1.046 / 1.046 | 888 / 792 / 792 | 888 / 792 / 792 | 0.00000 / 0.00000 / 0.00000 |
| StartBootstrap/startbootstrap-landing-page | 2.110 / 0.618 / 0.618 | 488 / 196 / 196 | 4456 / 1392 / 1392 | 0.00000 / 0.00000 / 0.00000 |
| leoMirandaa/shadcn-landing-page | 0.250 / 0.250 / 0.250 | 688 / 664 / 664 | 688 / 664 / 664 | 0.00000 / 0.00000 / 0.00000 |
| traintocode/landing-page-react-tailwind | 0.183 / 0.183 / 0.183 | 676 / 656 / 656 | 676 / 656 / 656 | 0.00000 / 0.00000 / 0.00000 |
| Riskooooo/react-tailwind-landing-template | 0.061 / 0.061 / 0.061 | 400 / 384 / 384 | 400 / 384 / 384 | 0.00000 / 0.00000 / 0.00000 |
| ryanbalieiro/react-portfolio-template | 1.229 / 0.860 / 0.860 | 1908 / 1804 / 1804 | 3376 / 2452 / 2452 | 0.76361 / 0.00055 / 0.00055 |
| Halex-dev/portfolio | 0.234 / 0.234 / 0.234 | 988 / 996 / 996 | 988 / 996 / 996 | 0.00058 / 0.00059 / 0.00059 |
| ralodev/vuefolio | 0.245 / 0.245 / 0.245 | 600 / 588 / 588 | 600 / 588 / 588 | 0.01293 / 0.01293 / 0.01293 |
| merakiuilabs/hero-header-template | 0.027 / 0.027 / 0.027 | 356 / 324 / 324 | 356 / 324 / 324 | 0.00000 / 0.00000 / 0.00000 |
| cruip/vuejs-admin-dashboard-template | 0.192 / 0.192 / 0.192 | 1176 / 1172 / 1172 | 1176 / 1172 / 1172 | 0.00000 / 0.00000 / 0.00000 |
| ryanbalieiro/vue-agency-landing-page-template | 2.227 / 1.633 / 1.633 | 1520 / 1432 / 1452 | 2480 / 1904 / 1884 | 0.85960 / 0.00000 / 0.00000 |
| primefaces/sakai-vue | 1.417 / 0.258 / 0.258 | 812 / 784 / 776 | 1380 / 1008 / 992 | 0.08189 / 0.00004 / 0.00004 |
| uideck/play-bootstrap | 0.746 / 0.699 / 0.699 | 576 / 560 / 560 | 1436 / 1420 / 1420 | 0.03157 / 0.03157 / 0.03157 |
| faizmalkani/appsite | 0.668 / 0.406 / 0.406 | 620 / 564 / 564 | 620 / 564 / 564 | 0.00000 / 0.00000 / 0.00000 |
| JastinXyz/discord-bot-landing-page-web | 0.098 / 0.099 / 0.099 | 460 / 368 / 368 | 460 / 368 / 368 | 0.00000 / 0.00000 / 0.00000 |
| StartBootstrap/startbootstrap-agency | 1.015 / 0.402 / 0.402 | 528 / 236 / 236 | 1940 / 940 / 940 | 0.00000 / 0.00000 / 0.00000 |
| StartBootstrap/startbootstrap-freelancer | 0.186 / 0.186 / 0.186 | 564 / 224 / 224 | 564 / 296 / 296 | 0.00000 / 0.00000 / 0.00000 |
| StartBootstrap/startbootstrap-grayscale | 1.143 / 0.379 / 0.379 | 540 / 224 / 224 | 540 / 224 / 224 | 0.00000 / 0.00000 / 0.00000 |
| adrianhajdin/project_hoobank 额外 | 2.440 / 0.916 / 0.916 | 536 / 552 / 552 | 5308 / 552 / 552 | 0.00236 / 0.00000 / 0.00000 |

## 画质与兼容性

- 50 份 PNG 衍生图按目标尺寸核对可见 RGBA，4 份照片通过相似度检查。30 份带 ICC 的样本另外核对配置文件与关闭色彩管理后的结果。54 份全部通过，没有放大，宽高比相对误差最大约 0.19%。这是程序化校验，未做主观盲测。
- 六档图片下载字节的站点中位数与 P30 逐站一致。桌面 Chromium、WebKit 和 Firefox 对两版做 126 次页面访问，比较选图、样式表规则、body 关键样式与节点数、脚本异常和本地资源问题，未见新增差异。
- 慢网档最高 CLS 约 0.257，来自 traintocode/landing-page-react-tailwind，P30 也有同一现象。P31 没有改变这个站点的产物。
- 390 px 常规网络下，20 站每版 60 次离线检查中，6 次通过、27 次因外部请求等原因无法判定、27 次报错。9 站报错，涉及缺失后端、外部脚本或本地资源。六档逐站比对未发现 P31 新增问题类型或路径。保留受影响样本，仅反映相同离线条件，不能代表完整业务流程。
- macOS ARM64 上通过类型检查、格式检查、编译、310 项单元与构建测试、119 项 Chromium、106 项 WebKit 和 106 项 Firefox 测试。新增 9 项回归。Vite 7.3.8、8.4.4 本地压缩包安装覆盖 React、Vue、原生 HTML 和可选 Sharp 缺失后恢复。Vite 8 对缺少模块声明的配置仍有未来原生加载器的警告。
- 本地 Linux ARM64 虚拟机使用 Node 22 和 24，各通过 80 项专项测试。本轮未运行托管 CI、Windows、Linux x64、真机或生产 CDN 测试。

## 测量边界

- macOS ARM64，Node 22.22.2，Vite 8.4.4，Sharp 0.35.6。沿用前轮带 Vite 配置的固定项目副本，只改 `vite.config.ts`。插件计时启用详细报告，另用默认 `assetTally()` 重建全部站点并核对产物。
- 主测 21 站 × 3 版 × 3 轮 × 冷热两次，共 378 次独立 CLI 构建。另做 28 次冷构建以及 4 组各 9 次的重复构建。所有计时串行并轮换顺序，包含进程启动到退出，排除结果搬移与校验。冷构建使用新的 Vite 与插件缓存目录，保留系统文件缓存。热构建是未改源文件、复用磁盘缓存的新进程。RSS 来自 `process.resourceUsage().maxRSS`，包含框架、工作线程和原生内存，不能单独归因给 Sharp。MB 为十进制，MiB 为二进制。
- Chromium 159，本地 gzip，拦截外部请求，高 823 px，CPU 4 倍降速。常规网络下行 500 KB/s、延迟 80 ms，慢网 200 KB/s、150 ms。共新增 540 次移动端采样。P31 六档全部重测，三个重点站三版六档全部重测。其余站点 P30 和 P31 的整目录 SHA-256 相同，复用 P31 样本。普通 Vite 除 390 px 常规档和三个重点站外，复用同指纹的 [P30 存档](./p30-samples.json)。采样与部分兼容性测试并行，时间小幅变化不能据此解释为页面加速。
