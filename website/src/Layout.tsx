import type { ReactNode } from 'react'
import { ArrowUpRight, Github, Globe2, Menu } from 'lucide-react'
import { version } from '../../package.json'
import './site.css'

export type Language = { zh: boolean }
export const base = import.meta.env.BASE_URL
export const repo = 'https://github.com/jayzoou/AssetTally'
export const releaseVersion = version
export const npm = `https://www.npmjs.com/package/assettally/v/${releaseVersion}`
export const href = (zh: boolean, path = '') => base + (zh ? 'zh/' : '') + path
function Brand({ zh }: Language) {
  return (
    <a className="brand" href={href(zh)}>
      <img src={base + 'mark.svg'} width="35" height="35" alt="" />
      AssetTally
    </a>
  )
}
export function Layout({
  zh,
  path,
  title,
  description,
  children,
}: Language & { path: string; title: string; description: string; children: ReactNode }) {
  const nav = [
    ['docs/', 'Docs', '文档'],
    ['benchmarks/', 'Benchmarks', '性能实测'],
    ['reports/hoobank/', 'Sample report', '示例报告'],
  ].map(([to, en, cn]) => (
    <a
      key={to}
      href={href(zh, to)}
      aria-current={path.split('/')[0] === to.split('/')[0] ? 'location' : undefined}
    >
      {zh ? cn : en}
    </a>
  ))
  return (
    <div lang={zh ? 'zh-CN' : 'en'}>
      <title>{title + ' · AssetTally'}</title>
      <meta name="description" content={description} />
      <link rel="icon" href={base + 'mark.svg'} />
      <a className="skip" href="#main">
        {zh ? '跳至内容' : 'Skip to content'}
      </a>
      <header>
        <div className="wrap top">
          <Brand zh={zh} />
          <nav>{nav}</nav>
          <a className="language" href={href(!zh, path)} lang={zh ? 'en' : 'zh-CN'}>
            <Globe2 size={17} />
            {zh ? 'English' : '中文'}
          </a>
          <a className="git" href={repo} aria-label="GitHub">
            <Github size={18} />
            <span>GitHub</span>
            <ArrowUpRight size={14} />
          </a>
          <details className="menu">
            <summary aria-label={zh ? '导航菜单' : 'Menu'}>
              <Menu />
            </summary>
            <nav>{nav}</nav>
          </details>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer>
        <div className="wrap bottom">
          <Brand zh={zh} />
          <small>
            {zh ? '使用 SidePages 构建 · 零应用 JS' : 'Built with SidePages · Zero application JS'}
          </small>
          <a href={npm}>npm</a>
          <a href={repo}>GitHub</a>
          <a href={repo + '/blob/main/LICENSE'}>MIT</a>
        </div>
      </footer>
    </div>
  )
}
