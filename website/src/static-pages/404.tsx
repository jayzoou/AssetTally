import { Layout, href } from '../Layout'
export default function Missing() {
  return (
    <Layout zh={false} path="" title="404" description="Page not found">
      <div className="wrap section">
        <h1>404</h1>
        <p>Page not found · 找不到此页</p>
        <a href={href(false)}>Home</a> · <a href={href(true)}>中文首页</a>
      </div>
    </Layout>
  )
}
