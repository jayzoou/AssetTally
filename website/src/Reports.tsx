import { ArrowLeft, ArrowUpRight, ArrowRight, Smartphone, Monitor, Download } from 'lucide-react'
import { Layout, base, href, type Language } from './Layout'
import { projectList, bank, bytes, percent, frameworks, statusName, type Project, type View } from './routes'
import suite from '../data/bench.json'
import './report.css'

function Badge({ zh, status }: Language & { status: string }) {
  return <span className={'badge ' + status}>{statusName(zh, status)}</span>
}
function Method({ zh }: Language) {
  const net = suite.network
  return (
    <details className="method">
      <summary>{zh ? '测试环境与判读方法' : 'How to read these results'}</summary>
      <p>
        {zh
          ? '同一份已适配 Vite 的开源项目快照，分别用普通 Vite 和默认 assetTally() 构建。20 个既有样本，另加 HooBank。链接指向上游提交。'
          : '20 existing Vite-adapted open-source fixtures plus HooBank. Each pair uses the same source snapshot with plain Vite and default assetTally(). Project links point to upstream commits.'}
      </p>
      <p>
        assettally@{suite.version} · Vite {suite.vite} · Node 22.22.2 · macOS arm64 · Apple M5 Pro · Chromium{' '}
        {suite.browser}
      </p>
      <p>
        {zh ? '本地 gzip 服务，移动端' : 'Local gzip server. Mobile'} 390 × 823 @3× · {net.downBytesSec / 1e3}{' '}
        kB/s ↓ · {net.upBytesSec / 1e3} kB/s ↑ · {net.latencyMs} ms · CPU ×{net.cpu}{' '}
        {zh
          ? '降速。桌面端 1440 × 900 @1×，不限速。每组取 3 次中位数，HooBank 取 5 次。'
          : 'slowdown. Desktop 1440 × 900 @1×, unthrottled. Median of 3 runs per build and viewport, 5 for HooBank.'}
      </p>
      <p>
        {zh
          ? '首屏下载量指滚动前同源响应的编码字节数，包含首屏之外提前请求的资源。1 MB = 1,000,000 B。外部请求被拦截，不使用模拟响应。缺失资源、脚本错误或基线不匹配时仅展示观测值。'
          : 'Initial transfer counts same-origin encoded bytes before scrolling, including offscreen requests. 1 MB = 1,000,000 B. External requests were blocked with no mocks. Missing resources, script errors or a mismatched baseline leave observations only.'}
      </p>
      <p>
        {zh
          ? '测试最多同时运行 3 个项目。两侧各测一次冷构建和一次缓存构建，包含 CLI 启动时间，仅供参考。实验室数据不代表线上用户体验。'
          : 'Up to three projects were verified concurrently. One cold and one cached build per side include CLI startup. Timings are indicative lab observations, not field data.'}
      </p>
    </details>
  )
}
export function Benchmarks({ zh }: Language) {
  const title = zh ? '21 个开源项目实测' : '21 open-source projects'
  const desc = zh
    ? '普通 Vite 与 AssetTally 的逐项目对比。查看首屏下载量、首屏渲染、布局偏移和构建成本。'
    : 'Compare plain Vite with AssetTally across transfer size, paint timing, layout stability and build costs.'
  return (
    <Layout zh={zh} path="benchmarks/" title={title} description={desc}>
      <div className="wrap inner">
        <div className="eyebrow">
          AssetTally v{suite.version} / {zh ? '性能实测' : 'Benchmarks'}
        </div>
        <h1>{title}</h1>
        <p>{desc}</p>
        <div className="counts">
          {['passed', 'inconclusive', 'failed'].map((s) => (
            <span key={s}>
              <b>{projectList.filter((p) => p.status === s).length}</b>
              <Badge zh={zh} status={s} />
            </span>
          ))}
        </div>
        <Method zh={zh} />
        <p className="fine">
          {zh
            ? '仅在两侧均通过验证时显示移动端首屏对比。其余项目可打开报告查看原始读数与诊断。'
            : 'Mobile initial transfer is shown only for passing pairs. Open any report for readings and diagnostics.'}
        </p>
        <div className="control-list">
          {zh ? '另有 4 份受控实验' : 'Separate controlled runs'}
          {projectList
            .filter((p) => p.control)
            .map((p) => (
              <a className="link" key={p.slug} href={href(zh, 'reports/' + p.slug + '/#controlled')}>
                {p.name} <ArrowUpRight />
              </a>
            ))}
        </div>
        <div className="catalog">
          {Object.entries(frameworks).map(([kind, label]) => (
            <section key={kind}>
              <h2>{label}</h2>
              <div className="table-head item">
                <span>{zh ? '项目' : 'Project'}</span>
                <span>{zh ? '移动端 · 优化前 → 优化后' : 'Mobile · Before → After'}</span>
                <span>{zh ? '验证' : 'Verification'}</span>
              </div>
              {projectList
                .filter((p) => p.kind === kind)
                .map((p) => {
                  const v = p.views[0]
                  return (
                    <a className="item" key={p.slug} href={href(zh, 'reports/' + p.slug + '/')}>
                      <strong>{p.name}</strong>
                      <span>
                        {p.status === 'passed' ? (
                          <>
                            {exact(v.before.metrics.bytes)} <ArrowRight size={15} />{' '}
                            {exact(v.after.metrics.bytes)}
                          </>
                        ) : (
                          '—'
                        )}
                      </span>
                      <Badge status={p.status} zh={zh} />
                      <ArrowUpRight size={18} />
                    </a>
                  )
                })}
            </section>
          ))}
        </div>
      </div>
    </Layout>
  )
}
const exact = (n: number) => n.toLocaleString('en-US') + ' B'
const ms = (n: number) => n + ' ms'
const cls = (n: number) => Number(n.toFixed(4)).toString()
const labels: Record<string, [string, string]> = {
  improvement: ['Improved', '改善'],
  regression: ['Regression', '回退'],
  unchanged: ['Unchanged', '无变化'],
  uncertain: ['Uncertain', '不确定'],
}
function Metrics({ zh, view, pass }: Language & { view: View; pass: boolean }) {
  const names = [
    ['bytes', 'Initial transfer', '首屏下载量', exact],
    ['imageBytes', 'Images', '其中图片', exact],
    ['afterBytes', 'After scroll', '滚动后累计', exact],
    ['fcp', 'FCP', 'FCP', ms],
    ['lcp', 'LCP', 'LCP', ms],
    ['cls', 'CLS', 'CLS', cls],
  ] as const
  return (
    <div className="metrics-grid">
      {names.map(([key, name, cn, fmt]) => {
        const a = view.before.metrics[key],
          b = view.after.metrics[key]
        const state = pass ? view.comparison?.[key] : undefined
        const usable = a != null && b != null
        const change = usable ? b - a : 0
        return (
          <div className="metric" key={key}>
            <div className="metric-name">
              {zh ? cn : name}
              {state && <small className={state}>{labels[state]?.[zh ? 1 : 0] ?? state}</small>}
            </div>
            {([a, b] as const).map((n, i) => (
              <div className="reading" key={i}>
                <div>
                  {i ? 'AssetTally' : 'Vite'} <b>{n == null ? '—' : fmt(n)}</b>
                </div>
                <div className="track">
                  <i
                    className={i ? 'mint' : ''}
                    style={{ width: usable && Math.max(a, b) > 0 ? (n / Math.max(a, b)) * 100 + '%' : 0 }}
                  />
                </div>
              </div>
            ))}
            {state && usable && (
              <div className="delta">
                {change > 0 ? '+' : ''}
                {fmt(change)}
                {key === 'bytes' && a > 0 && b < a && a - b > 1000 ? ' · −' + percent(a, b) : ''}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
function Samples({ zh, view }: Language & { view: View }) {
  return (
    <details className="method">
      <summary>{zh ? '逐次观测与诊断' : 'Individual runs and diagnostics'}</summary>
      {[view.before, view.after].map((data, i) => (
        <div className="samples" key={i}>
          <h3>
            {i ? 'AssetTally' : 'Vite'} · {data.level}
          </h3>
          <div className="scroll" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    '#',
                    zh ? '首屏' : 'Initial',
                    zh ? '图片' : 'Images',
                    zh ? '累计' : 'Scrolled',
                    'FCP',
                    'LCP',
                    'CLS',
                    zh ? 'LCP 元素' : 'LCP element',
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.samples.map((r, j) => (
                  <tr key={j}>
                    {[
                      j + 1,
                      exact(r.bytes),
                      exact(r.imageBytes),
                      exact(r.afterBytes),
                      ms(r.fcp),
                      ms(r.lcp),
                      cls(r.cls),
                      r.element || '—',
                    ].map((n, k) => (
                      <td key={k}>{n}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.blocked.length > 0 && (
            <p>
              {zh ? '外部请求已拦截' : 'Blocked origins'} · {data.blocked.join(', ')}
            </p>
          )}
          {[...data.issues, ...data.reasons].length > 0 && (
            <p>
              {zh ? '诊断' : 'Diagnostics'} · {[...data.issues, ...data.reasons].join(' · ')}
            </p>
          )}
        </div>
      ))}
    </details>
  )
}
function Control({ zh, p }: Language & { p: Project }) {
  if (!p.control) return null
  const context =
    p.slug === 'restaurant'
      ? zh
        ? '统计和 Font Awesome 脚本返回空内容，图标可能不同。'
        : 'Analytics and Font Awesome scripts are empty. Icons may differ.'
      : p.slug === 'sakai'
        ? zh
          ? '远程 Lato 样式表返回空内容，使用系统字体。'
          : 'An empty Lato stylesheet forces local fallback fonts.'
        : zh
          ? '远程字体样式表返回空内容，使用系统字体，统计 POST 请求返回空 JSON 对象。'
          : 'Font stylesheets are empty, forcing fallback fonts. Analytics POSTs return an empty JSON object.'
  return (
    <section id="controlled">
      <div className="eyebrow">
        {zh ? '单独复测 · 模拟外部依赖' : 'Separate run · Simulated dependencies'}
      </div>
      <h2>{zh ? '受控实验 · 移动端' : 'Controlled test · Mobile'}</h2>
      <p>
        {context}{' '}
        {zh
          ? '两组使用相同模拟条件，仅计同源流量。结果独立于上方原始离线验证。'
          : 'Both builds use identical mocks. Only same-origin bytes count. These results are separate from the offline tests above.'}
      </p>
      <div className="view-note">
        390 × 823 · DPR 3 · 500 kB/s · 80 ms · {zh ? '各 3 次' : '3 runs per side'}
      </div>
      <Metrics zh={zh} view={p.control} pass />
      <Samples zh={zh} view={p.control} />
    </section>
  )
}
function Costs({ zh, p }: Language & { p: Project }) {
  return (
    <section className="costs">
      <h2>{zh ? '构建成本' : 'Build costs'}</h2>
      <p>
        {zh
          ? '构建产物包含所有响应式候选。浏览器只请求其中一部分，磁盘占用与实际下载量可能朝相反方向变化。'
          : 'Output includes every responsive variant. Browsers select a subset, so disk size can rise even as downloads fall.'}
      </p>
      <table>
        <thead>
          <tr>
            <th>{zh ? '指标' : 'Metric'}</th>
            <th>Vite</th>
            <th>AssetTally</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['size', zh ? '磁盘产物' : 'Output', bytes],
              ['cold', zh ? '冷构建' : 'Cold build', ms],
              ['warm', zh ? '缓存构建' : 'Cached build', ms],
            ] as const
          ).map(([key, label, fmt]) => (
            <tr key={key}>
              <th>{label}</th>
              <td>{fmt(p.before[key])}</td>
              <td>{fmt(p.after[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
export default function Report({ zh, slug }: Language & { slug: string }) {
  const p = projectList.find((site) => site.slug === slug)!
  const pass = p.status === 'passed',
    isBank = p.slug === bank.slug
  const title = p.name + (zh ? ' 优化对比' : ' performance report')
  const desc = zh
    ? '比较 ' + p.name + ' 使用普通 Vite 和 AssetTally 的首屏下载量、FCP、LCP、CLS 和构建成本。'
    : 'Compare ' +
      p.name +
      ' with and without AssetTally, including transfers, paint metrics and build costs.'
  return (
    <Layout zh={zh} title={title} path={'reports/' + slug + '/'} description={desc}>
      <div className="wrap inner">
        <a className="link back" href={href(zh, 'benchmarks/')}>
          <ArrowLeft />
          {zh ? '全部项目' : 'All benchmarks'}
        </a>
        <h1>{p.name}</h1>
        <div className="byline">
          <Badge zh={zh} status={p.status} />
          {frameworks[p.kind as keyof typeof frameworks]} {p.framework} · AssetTally v{suite.version}
          <a href={'https://github.com/' + p.repo + '/tree/' + p.sha}>
            {p.repo} @ {p.sha.slice(0, 7)} <ArrowUpRight size={14} />
          </a>
        </div>
        <p>
          {zh ? '普通 Vite 与默认配置的 AssetTally，分别取' : 'Plain Vite vs. default AssetTally · Median of'}{' '}
          {p.views[0].after.samples.length} {zh ? '次实测中位数' : 'runs per side'}
          {p.base + p.route.slice(1) !== '/' && ' · ' + p.base + p.route.slice(1)}
        </p>
        {!pass && (
          <div className="notice">
            <b>{zh ? '仅供诊断，无法确认收益。' : 'Observations only. Savings unverified.'}</b>{' '}
            {zh
              ? '请展开逐次观测，检查外部依赖、请求失败或脚本异常。'
              : 'Expand the runs to check for blocked dependencies, failed requests or script errors.'}
            <div>
              Vite · {statusName(zh, p.beforeStatus)} / AssetTally · {statusName(zh, p.afterStatus)}
            </div>
            {p.control && (
              <a className="link" href="#controlled">
                {zh ? '查看使用模拟依赖的复测' : 'View controlled run'}
                <ArrowRight />
              </a>
            )}
          </div>
        )}
        <fieldset className="devices switches">
          <legend className="sr">{zh ? '设备' : 'Device'}</legend>
          <label>
            <input type="radio" name="device" defaultChecked />
            <Smartphone size={17} />
            {zh ? '移动端' : 'Mobile'}
          </label>
          <label>
            <input type="radio" name="device" />
            <Monitor size={17} />
            {zh ? '桌面端' : 'Desktop'}
          </label>
          {p.views.map((view, i) => (
            <div className="panel" key={i}>
              <div className="view-note">
                {view.viewport.width} × {view.viewport.height} · DPR {view.viewport.dpr} ·{' '}
                {i
                  ? zh
                    ? '本地不限速'
                    : 'Local, unthrottled'
                  : zh
                    ? '限速 500 kB/s · 延迟 80 ms'
                    : '500 kB/s · 80 ms latency'}
              </div>
              <Metrics zh={zh} view={view} pass={pass} />
              {isBank && !i && (
                <p className="fine">
                  {zh
                    ? '5 次测试中，LCP 元素都从图片变成了正文段落。LCP 的变化反映浏览器记录的最大内容绘制时机，不能据此推断同一张图片的加载速度。'
                    : 'The LCP element changed from an image to a paragraph in all five runs. This measures when the largest content was painted. Image load time must be evaluated separately.'}
                </p>
              )}
              {pass && view.layoutChanged && (
                <p className="fine">
                  {zh
                    ? '检测到布局变化，请结合截图复核。'
                    : 'Layout changed. Review the captured screenshots.'}
                </p>
              )}
              <Samples zh={zh} view={view} />
            </div>
          ))}
        </fieldset>
        {isBank && (
          <div className="download">
            <a className="button" href={base + 'hoobank.html'}>
              {zh ? '打开原始 HTML 报告' : 'Open original HTML report'}
              <ArrowUpRight size={17} />
            </a>
            <a className="link" download="hoobank.html" href={base + 'hoobank.html'}>
              <Download />
              {zh ? '离线保存' : 'Save offline'}
            </a>
            <small>
              {zh ? '含前后截图 · 英文 · 1.25 MB' : 'Before and after screenshots · English · 1.25 MB'}
            </small>
          </div>
        )}
        <Control zh={zh} p={p} />
        <Costs zh={zh} p={p} />
        <Method zh={zh} />
        <a className="link" href={href(zh, 'docs/#verify')}>
          {zh ? '在自己的项目中复测' : 'Measure your own site'} <ArrowRight />
        </a>
      </div>
    </Layout>
  )
}
