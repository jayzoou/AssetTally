import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Layout, href, repo, type Language } from './Layout'
import { Config, Command } from './Install'

export function Docs({ zh }: Language) {
  const t = (en: string, cn: string) => (zh ? cn : en)
  const description = t(
    'Add AssetTally to a Vite 7 or 8 client build with Node.js 22.12 or newer.',
    '适用于 Vite 7 或 8 客户端构建，需要 Node.js 22.12 或更高版本。',
  )
  const title = t('Get started', '快速开始')
  const sections = [
    ['setup', t('Install', '安装与接入')],
    ['build', t('Build', '构建与检查')],
    ['verify', t('Compare builds', '前后对比')],
    ['options', t('Options', '优化选项')],
    ['limits', t('Compatibility', '兼容性')],
  ]
  const guides = [
    ['configuration', t('Configuration', '完整配置')],
    ['images', t('Responsive images', '响应式图片')],
    ['first-paint', t('First paint', '首屏加载')],
    ['static-sites', t('Static sites', '静态站点')],
    ['verification', t('Verification', '效果验证')],
    ['build-internals', t('Build internals', '构建原理')],
  ]
  return (
    <Layout zh={zh} path="docs/" title={title} description={description}>
      <div className="wrap docs">
        <aside>
          <div className="eyebrow">{t('Guide', '指南')}</div>
          {sections.map(([id, label]) => (
            <a key={id} href={'#' + id}>
              {label}
            </a>
          ))}
          <div className="references">
            <div className="eyebrow">{t('Reference', '详细文档')}</div>
            {guides.map(([file, label]) => (
              <a key={file} href={`${repo}/blob/main/docs/${zh ? 'zh-CN' : 'en'}/${file}.md`}>
                {label} <ArrowUpRight size={15} />
              </a>
            ))}
          </div>
        </aside>
        <article className="prose">
          <h1>{title}</h1>
          <p>{description}</p>
          <h2 id="setup">01. {sections[0][1]}</h2>
          <Command />
          <p>
            {t(
              'Keep optional dependencies enabled for Sharp. Add the highlighted lines to your existing vite.config.ts. Keep your other plugins.',
              '安装时保留 Sharp 的可选依赖。把高亮的两处改动加入已有的 vite.config.ts，保留其他插件。',
            )}
          </p>
          <Config zh={zh} />
          <h2 id="build">02. {sections[1][1]}</h2>
          <pre>npx vite build{'\n'}npx vite preview</pre>
          <p>
            {t(
              'Check the build summary for optimized files, skipped images and failures. The disk total includes responsive variants. Measure the actual download in a browser. Development mode keeps your original files.',
              '从构建摘要查看优化、跳过和失败数量。响应式候选可能增大磁盘产物，实际下载量需要用浏览器验证。开发模式继续使用原图。',
            )}
          </p>
          <h2 id="verify">03. {sections[2][1]}</h2>
          <p>
            {t(
              'Optional. Install Chromium once and capture a plain Vite build before enabling the plugin. Only test trusted local output.',
              '可选。首次使用时安装 Chromium。先在未启用插件时构建并保存基线，只验证可信的本地产物。',
            )}
          </p>
          <pre>
            npx playwright-core@1.65.1 install chromium{'\n'}npx vite build{'\n'}npx assettally verify dist
            --runs 3 --report .assettally/before
          </pre>
          <p>
            {t(
              'Enable the plugin, rebuild the same source, then compare with matching settings. For subpaths add the same --base /store/ to both verify commands.',
              '启用插件，保持业务代码和测试环境不变，重新构建并对比。若部署在子路径，两次 verify 都要加相同的 --base /store/。',
            )}
          </p>
          <pre>
            npx vite build{'\n'}npx assettally verify dist --runs 3 --baseline .assettally/before/verify.json
          </pre>
          <p>
            {t(
              'Open .assettally/report.html locally. The verifier blocks outside requests. Check missing resources and compare only complete runs. Review screenshots before sharing.',
              '本地打开 .assettally/report.html。验证默认拦截外部请求，先检查缺失的资源，仅比较完整的测试。分享前请检查截图内容。',
            )}
          </p>
          <a className="link" href={href(zh, 'reports/hoobank/')}>
            {t('Read a real report', '查看真实报告')}
            <ArrowRight />
          </a>
          <h2 id="options">04. {sections[3][1]}</h2>
          <p>
            {t(
              'Request a detailed build report at .assettally/build.json. Set a budget for each responsive image plan or opt out on a single element.',
              '可将详细记录写入 .assettally/build.json，限制每张图片的候选像素预算，或在单个元素上跳过优化。',
            )}
          </p>
          <pre>{"assetTally({\n  report: 'detailed',\n  images: { maxVariantPixels: 1_000_000 },\n})"}</pre>
          <pre>{'<img no-assettally="" src="/cover.jpg" alt="Cover" />'}</pre>
          <h2 id="limits">05. {sections[4][1]}</h2>
          <p>
            {t(
              'Use React, Vue 3 or plain HTML. Existing picture, sizes and srcset policies stay in place. Remote images, ambiguous bindings and unsupported formats are skipped. Without Sharp, image processing falls back to the originals.',
              '支持 React、Vue 3 和原生 HTML。已有的 picture、sizes 和 srcset 会保留。远程图片、无法确定的绑定和不支持的格式会跳过。Sharp 不可用时保留原图。',
            )}
          </p>
          <p>
            {t(
              'With SidePages 1.1 on Vite 8, assetTally() can inline small page-specific styles and preload late hydration modules. Shared CSS stays linked. Set inlineCss to false if your server blocks inline styles.',
              '在 Vite 8 和 SidePages 1.1 中，assetTally() 会按页判断能否内联小型独占样式、提前加载水合模块。共享 CSS 保留外链。服务器禁止内联样式时，请设置 inlineCss: false。',
            )}
          </p>
          <p>
            {t(
              "Use mode: 'audit' for read-only analysis. If a separate generator writes HTML after Vite, set ssg: 'external' and run optimizeStaticPages() on the generated directory. Verify the finished site with the CLI.",
              "仅审计可设置 mode: 'audit'。若使用独立生成器在 Vite 构建后写入 HTML，请设置 ssg: 'external'，再对生成目录调用 optimizeStaticPages()。最后用 CLI 验证成品。",
            )}
          </p>
        </article>
      </div>
    </Layout>
  )
}
