# AssetTally 0.2.2 发布前交互回归

本次对照普通 Vite、[完成轮播稳定性修复的上一版本](carousel-stability.zh-CN.md)和当前候选包。两轮测试均使用 0.2.2 的本地候选包。没有增加配置或新功能。

**优先检查用户操作后的结果。** 只看加载成功、请求状态或首屏大小，发现不了画面仍是上一张、遮罩退出后滚动仍被锁住、请求中途点击报错等问题。本轮用最小页面复现缺陷，再用实际项目排查副作用。以下缺陷来自最小复现，不能据此推断公开项目的故障比例。

## 已修复的问题

| 隐患 | 修复与回归检查 |
| --- | --- |
| 循环或回调中修改 `src` 后，浏览器仍优先使用旧 `srcset` | 对同一文件的 DOM 引用先收集再解析，包括先声明函数、后声明集合的情况。直接换图仍可更新响应式候选。用 Canvas 检查真实像素变化 |
| 应用读取原文件名作为业务键，得到编码后的 URL | 识别 `img.src`、`getAttribute('src')`。保留原属性和合适的候选，覆盖只有同宽编码的情况。遇到无法安全代理的 `Object.assign` 字面量或命名空间属性写入，只跳过相应节点的响应式改写 |
| 遮罩退出动画已结束，应用根据计算后的 `top` 判断仍未离开，滚动和购买按钮都不可用 | 检测计算样式、`getPropertyValue('top')`、`offsetTop` 读取及按标签匹配的固定定位子元素，保留有冲突的原过渡。测试实际点击购买、页面解锁以及无关遮罩仍可优化 |
| 并发加载两个 JSON 时，第二项迟迟未返回，用户点击读取第一项会触发 `ReferenceError` | 原实现等整组结果后才一次性声明变量。现在请求仍并发发出，按原声明顺序逐项初始化。测试阻塞第二项，在它完成前读取第一项并继续执行，另测失败顺序和变量名冲突 |

开发中还捕获了一次由保护逻辑引起的退化。将所有读过 URL 的图片排除在共享图库外，会丢掉轮播与桌面图库之间的尺寸推断。最终实现区分只读和写入，保留了原有的断点、桌面宽度、同宽 JPEG 和响应式换图断言。

## 业务复现与优化收益

合成页面的主图为 1280 × 640 PNG，CSS 显示宽度 240 px。Chromium 800 × 800、DPR 1，每组运行三次。下表取验证器首屏响应体字节，点击换图另行取色。合成图片的降幅不能外推到其他素材。

| 场景 | 普通 Vite | 修复前 | 修复后 |
| --- | ---: | ---: | ---: |
| 列表回调换图 | 1,100,730 | 21,532，点击仍为旧图 | 21,997，显示新图 |
| 直接写入主图 | 1,100,724 | 21,995 | 21,995 |
| 依赖过渡属性的遮罩 | 905 | 905 | 905 |

列表修复多传 465 B，首屏相对普通 Vite 仍节省约 98%。常规直接写入的传输量不变。

启动请求另测五次，分别给两个小 JSON 请求增加 150 ms 延迟。普通 Vite 的请求峰值为 1，耗时中位数 308 ms。修复前后峰值均为 2，中位数分别为 155 和 156 ms。该结果说明并行收益仍在，1 ms 差异没有实际判断价值。

## 六个新增公开样本

固定版本的五个仓库包含六个不同页面。每页构建三份，插件直接调用 `assetTally()`，在 Chromium 的 390 × 900、DPR 3 和 1366 × 900、DPR 1 下执行 36 组生产构建交互。脚本和 GIF 请求延后 150 ms，拦截外站请求。表中为移动视口首屏 → 操作后的累计响应体字节，文本使用 gzip。不含头部和音视频流，购物车重新开始时包含再次加载页面。

| 固定样本与实际检查 | 普通 Vite | 修复前和修复后 |
| --- | ---: | ---: |
| [音乐播放器](https://github.com/bradtraversy/vanillawebprojects/tree/adc66a181a67049fb413c8862181ddc6c45ba22b/music-player) 检查五个播放状态、封面取色、播放及暂停 | 31,638 → 104,476 | 31,638 → 104,476 |
| [视频页](https://github.com/john-smilga/javascript-basic-projects/tree/de831f4864198dae96ccba55049771dadcbb865a/09-video/final) 等待预加载遮罩退出，检查播放进度、暂停和继续 | 74,191 → 74,191 | 74,191 → 74,191 |
| [菜单筛选](https://github.com/john-smilga/javascript-basic-projects/tree/de831f4864198dae96ccba55049771dadcbb865a/08-menu/final) 切换分类并返回全部，检查标题和第一张图片 | 745,116 → 745,116 | 745,116 → 745,116 |
| [甜品购物车](https://github.com/clch2409/frontend-mentor-product-list-with-cart/tree/53ba05b8013b47c9bd5c56d8e0b1767a077e4d8b) 加购、增量、移除第二项、核对 13 美元合计、确认弹窗和重置 | 336,672 → 677,317 | 336,672 → 677,317 |
| [React 家居页](https://github.com/bluuweb/room-homepage-frontendmentor-react-tailwind-vite/tree/507a2aab40c3cff69ccc3c3880e84fb287584049) 手机菜单开关、双向切换、标题与图片一致 | 134,938 → 261,436 | 134,893 → 261,391 |
| [Grilli 餐厅](https://github.com/codewithsadee/grilli/tree/87881dc560cf50c908471b90db95adffe1c0a866) 页面解锁、手机菜单、桌面轮播、滚动和预订表单输入 | 1,721,474 → 1,721,474 | 1,721,571 → 1,721,571 |

**新增样本的收益有限。** Grilli 移动端比普通 Vite 多 97 B，桌面首屏从 2,071,103 B 降至 2,049,783 B。React 页两种视口均少 45 B。其余四页持平。本轮没有扩大接管动态模板或第三方脚本的范围。所有交互只发生在本地，未提交表单、发送订单或接入支付。

音乐示例的 [DurTime](https://github.com/bradtraversy/vanillawebprojects/blob/adc66a181a67049fb413c8862181ddc6c45ba22b/music-player/script.js) 会向 [HTML](https://github.com/bradtraversy/vanillawebprojects/blob/adc66a181a67049fb413c8862181ddc6c45ba22b/music-player/index.html) 中不存在的时间标签写入内容。三份构建都出现相同的 `Cannot set properties of null (setting 'innerHTML')`。保留了原站错误和错误集合对照，未改动示例的业务 JS。其他五页不允许页面脚本报错或站内 HTTP 错误。

## 全量检查

- 465 项单元测试、377 项 Chromium、Firefox 和 WebKit 浏览器测试全部通过。类型、格式、产物和 Git 空白检查通过。Vite 7.3.8 和 8.4.5 的安装包回归覆盖 HTML、React、Vue、可选依赖 Sharp 缺失和恢复。
- 新增六页 36 组，原有十页 140 组，合计 176 组常规验证。其中有 47 对修复前后可直接比较的视口与操作组合，首屏和全程累计响应体字节均无变化。十个旧样本的 16 组延迟换图对照中，候选版本未采样到空白帧。
- 十六页合计核对 240 个 JPG、PNG、WebP 输出文件，两版文件路径和字节相同，按项目计数，含复用素材。新六页在实际取色的位置与普通 Vite 的采样一致。验证范围不含外部字体、第三方脚本、支付接口、真实手机合成和未覆盖的业务操作。
- 当前候选包没有新增默认优化行为的开关。发布后仍需留意应用是否使用间接属性操作、第三方脚本控制选图，或者用静态 JSON 路径代理有副作用的动态接口。后者应排除对应模块或使用 `renderBlocking: false`。

## 冻结安装包验收

在 Node.js 22.22.2 和 npm 10.9.7 下使用实际的 `assettally-0.2.2.tgz`，共 124 个文件、287,583 B。与 npm 正式版 0.2.1 相比，包清单仅版本号变化。公开入口、Node.js 和 Vite 要求、依赖版本范围保持不变。

在 Vite 7.3.8 和 8.4.5 上分别验证全新接入和从 npm 安装的 0.2.1 原地升级。升级沿用业务文件与配置，保留安装目录、锁文件和构建缓存。React 18 / 19、Vue 3 的配置类型检查、生产构建、图片解码和按钮点击均通过。原生 HTML 使用 [catalog 用例](../tests/compatibility.fixture.mjs)，在 390 px、3× 和 1280 px、1× 下核对遮罩移除、滚动解锁、按原 URL 匹配的样式、购买事件和换图像素。全新接入和升级结果一致，升级各命中 10 个图片缓存结果。

另用两个版本的 CLI 各测 3 轮，0.2.2 能在相同环境中读取 0.2.1 的基线。该合成页在 Vite 8 的 412 px、1.75× 模拟视口下，首屏响应体从普通 Vite 的 4,011,950 B 降到 101,891 B，比 0.2.1 增加 547 B，图片字节不变。素材为测试生成的未压缩 PNG，比例不可外推到真实站点。

桌面 1440 px 下，普通 Vite 和 0.2.2 的 CLS 都约为 0.354，位移来自原有遮罩的 `top` 过渡。0.2.1 把过渡改为 `transform`，CLS 降为 0，却导致应用收不到预期事件。旧版加载检查通过，但滚动未解锁、购买操作无效、点击后仍显示旧图。0.2.2 保留原动画，三项操作恢复正常。

## 复测方法

本地使用 Node 22.22.2、Vite 8.4.4、Chromium 159.0.8154.6。输入仓库、上轮构建和结果保留在工作区忽略目录 `.assettally/preflight-022`。公开样本仅作为本地输入，测试脚本不随 npm 包发布。

```sh
base=.assettally/preflight-022
npm run build
node tests/preflight-projects.bench.mjs "$base"
node tests/compatibility.bench.mjs "$base/prior/dist/index.js" startup collection gallery transition
node --test tests/compatibility.test.mjs tests/gallery-layout.test.mjs tests/p18.test.mjs
ASSETTALLY_BROWSER=all node --test tests/compatibility.browser.mjs
```

在新工作区，将五个仓库按脚本中 `pins` 的名称和提交检出到 `$base/repos`，把可独立导入的上轮构建放到 `$base/prior/dist`，并准备 Playwright 浏览器。React 示例的 Tailwind 样式通过以下独立工具目录编译。

```sh
npm install --prefix "$base/tools" --ignore-scripts --no-audit --no-fund tailwindcss@3.4.17
```

三组使用相同接入方式。测试使用当前仓库的 Vite 和 React 插件。对普通 HTML 样本，将本地入口改为模块，运行时按路径访问的媒体放入 public 并规范化相应 HTML 地址。React 样本使用原组件和编译后的样式。未运行样本站点的构建配置。先对照交互状态与浏览器选中图片的 16 × 16 像素采样，再对比修复前后 JPG、PNG、WebP 的文件路径与内容。像素采样用于检查串图，不能代替全分辨率画质验收。

静态分析无法证明任意外部脚本、反射式写入或跨函数参数传递的行为。上线前仍建议用业务自己的核心路径复测。这里的移动尺寸来自桌面浏览器模拟，Android 真机脚本见[轮播稳定性复测](carousel-stability.zh-CN.md#android-真机)。
