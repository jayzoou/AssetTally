import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Smartphone,
  FileCode2,
  Layers,
  ChartNoAxesCombined,
  Image,
  Type,
  Gauge,
  PackageOpen,
  CircleCheck,
} from 'lucide-react'
import { Layout, href, npm, releaseVersion, type Language } from './Layout'
import { Config, Command } from './Install'
import { bank, bytes, first, last, mobile, percent, projectList } from './routes'

function Preview({ zh }: Language) {
  const rows = [
    { title: zh ? '普通 Vite' : 'Vite', value: first.bytes },
    { title: 'AssetTally', value: last.bytes },
  ]
  return (
    <div className="stage">
      <div className="report-card">
        <div className="card-title">
          <span className="monogram">H</span>HooBank{' '}
          <span className="chip">
            <Smartphone size={14} />
            390 px · 3×
          </span>
        </div>
        <div className="chart">
          <div className="caption">{zh ? '首屏下载量' : 'Initial transfer'}</div>
          <div className="saving">
            <ArrowDownRight strokeWidth={2.4} />
            {percent(first.bytes, last.bytes)}
            <small>
              {zh ? '节省 ' : ''}
              {bytes(first.bytes - last.bytes)}
              {zh ? '' : ' saved'}
            </small>
          </div>
          {rows.map(({ title, value }, i) => (
            <div className="bar" key={title}>
              <div>
                {title}
                <strong>{bytes(value)}</strong>
              </div>
              <div className="track">
                <i style={{ width: (value / first.bytes) * 100 + '%' }} className={i ? 'mint' : ''} />
              </div>
            </div>
          ))}
        </div>
        <a className="card-link" href={href(zh, 'reports/' + bank.slug + '/')}>
          <span>
            <CircleCheck size={16} />
            {mobile.after.samples.length}
            {zh ? ' 次实测中位数' : '-run median'}
          </span>
          {zh ? '查看完整报告' : 'View full report'}
          <ArrowRight size={16} />
        </a>
      </div>
    </div>
  )
}
export function Home({ zh }: Language) {
  const copy = zh
    ? '只改 vite.config.ts，自动优化图片、CSS 和字体。在本地对比首屏加载时间和下载量。'
    : 'Optimize images, CSS and fonts at build time. Change only vite.config.ts, then measure the difference with a local report.'
  const facts = [
    {
      Icon: FileCode2,
      value: zh ? '1 份配置' : '1 file',
      label: 'vite.config.ts',
      note: zh ? '保留组件、入口和路由' : 'Keep your components and router',
      path: 'docs/',
    },
    {
      Icon: Layers,
      value: zh ? '3 类项目' : '3 setups',
      label: 'React · Vue · HTML',
      note: zh ? '沿用原有的 vite build' : 'Same vite build command',
      path: 'docs/#setup',
    },
    {
      Icon: ChartNoAxesCombined,
      value: String(projectList.length),
      label: zh ? '开源项目' : 'Open-source projects',
      note: zh ? '查看全部实测记录' : 'Explore every benchmark',
      path: 'benchmarks/',
    },
  ]
  const features = [
    {
      Icon: Image,
      title: zh ? '响应式图片' : 'Responsive images',
      body: zh
        ? '根据容器、屏幕密度与原图尺寸推导候选宽度。通过画质和体积检查后，再写入 srcset 和 sizes。'
        : 'Infer candidate widths from layout and pixel density. Check image quality and byte savings before generating srcset and sizes.',
    },
    {
      Icon: Gauge,
      title: zh ? '首屏资源调度' : 'Prioritize first paint',
      body: zh
        ? '识别首屏大图和入口脚本，协调请求优先级。为满足条件的本地样式减少渲染阻塞。'
        : 'Coordinate the hero image with entry scripts and reduce render blocking for eligible local stylesheets.',
    },
    {
      Icon: Type,
      title: zh ? '关键字体' : 'Critical fonts',
      body: zh
        ? '识别首屏使用的本地字体，按需预加载。保留已有的手动提示和外部字体设置。'
        : 'Preload eligible local fonts used above the fold. Keep existing hints and external font settings intact.',
    },
    {
      Icon: PackageOpen,
      title: zh ? '看清优化代价' : 'See the trade-offs',
      body: zh
        ? '分别测量磁盘产物和浏览器下载量。用本地 Chromium 复核 FCP、LCP 和布局偏移。'
        : 'Compare output size and actual transfers separately. Inspect FCP, LCP and layout shifts in a local Chromium report.',
    },
  ]
  return (
    <Layout
      zh={zh}
      path=""
      title={zh ? 'Vite 构建时图片与首屏优化' : 'Image and first-paint optimization for Vite'}
      description={copy}
    >
      <div className="wrap">
        <section className="hero">
          <div>
            <a className="release" href={npm}>
              <i /> {'v' + releaseVersion} <span>{zh ? 'Vite 插件' : 'Vite plugin'}</span>
              <ArrowUpRight size={14} />
            </a>
            <h1>
              {zh ? '照常构建。' : 'Build as usual.'}
              <br />
              <em>{zh ? '让首屏更轻。' : 'Load less.'}</em>
            </h1>
            <p>{copy}</p>
            <div className="actions">
              <a className="button" href={href(zh, 'docs/')}>
                {zh ? '快速开始' : 'Get started'}
                <ArrowRight size={18} />
              </a>
              <Command />
            </div>
          </div>
          <Preview zh={zh} />
        </section>
        <div className="facts">
          {facts.map(({ Icon, value, label, note, path }) => (
            <a key={path} href={href(zh, path)}>
              <Icon strokeWidth={1.7} />
              <strong>{value}</strong>
              <div>
                {label}
                <small>{note}</small>
              </div>
            </a>
          ))}
        </div>
        <section className="section split">
          <div>
            <div className="eyebrow">01 / {zh ? '接入' : 'Setup'}</div>
            <h2>{zh ? '只改一份配置。' : 'One config change.'}</h2>
            <p>
              {zh
                ? '把插件加进现有的 Vite 配置，下一次生产构建就会生效。开发模式继续用原图，也无需更换图片组件。'
                : 'Add the plugin to your existing Vite config. Your next production build picks it up. Keep your image components and original files in development.'}
            </p>
            <a className="link" href={href(zh, 'docs/#setup')}>
              {zh ? '阅读安装指南' : 'Installation guide'} <ArrowRight />
            </a>
          </div>
          <Config zh={zh} />
        </section>
        <section className="section">
          <div className="eyebrow">02 / {zh ? '能力' : 'Features'}</div>
          <h2>{zh ? '构建时，自动处理这些细节。' : 'What happens during a build'}</h2>
          <div className="features">
            {features.map(({ Icon, title, body }) => (
              <article key={title}>
                <Icon />
                <h3>{title}</h3>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="section">
          <div className="eyebrow">03 / {zh ? '真实项目' : 'Benchmarks'}</div>
          <h2>{zh ? '不同项目，收益不同。' : 'Results vary by project.'}</h2>
          <p>
            {zh
              ? 'HooBank 使用原始离线测试。Sakai 和 Restaurant 展示额外的受控实验，分别使用系统字体和空的第三方脚本。'
              : 'HooBank uses the original offline run. The separate controlled runs for Sakai and Restaurant use fallback fonts and empty third-party scripts respectively.'}
          </p>
          <div className="cases">
            {['hoobank', 'sakai', 'restaurant'].map((slug) => {
              const p = projectList.find((p) => p.slug === slug)!
              const v = p.control ?? p.views[0]
              return (
                <a key={slug} href={href(zh, 'reports/' + slug + '/' + (p.control ? '#controlled' : ''))}>
                  <small>
                    {p.kind === 'html' ? 'HTML' : p.kind === 'vue' ? 'Vue' : 'React'}
                    <ArrowUpRight size={18} />
                  </small>
                  <h3>{p.name}</h3>
                  <div>
                    {p.control
                      ? zh
                        ? '移动端首屏 · 受控实验'
                        : 'Mobile transfer · Controlled'
                      : zh
                        ? '移动端首屏 · 原始离线'
                        : 'Mobile transfer · Offline'}
                  </div>
                  <strong>
                    {bytes(v.before.metrics.bytes)} <ArrowRight size={18} /> {bytes(v.after.metrics.bytes)}
                  </strong>
                </a>
              )
            })}
          </div>
          <a className="link" href={href(zh, 'benchmarks/')}>
            {zh ? '查看全部 21 个项目' : 'Explore all 21 projects'}
            <ArrowRight />
          </a>
        </section>
      </div>
    </Layout>
  )
}
