// Hold the external responses, then release them. The original hydration script runs in every case.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { resolve, join, extname } from 'node:path'
import assert from 'node:assert/strict'
const dir = resolve(process.argv[2]),
  out = join(dir, process.env.VISUAL || 'visual')
mkdirSync(out)
const groups = process.env.GROUPS_TO_RUN || 'aqdu'
const routes = [...new Set(JSON.parse(readFileSync(join(dir, 'cost.json'))).map((r) => r.route))]
const results = []
const issues = []
const browser = await chromium.launch({ executablePath: process.env.CHROME, chromiumSandbox: true })
async function run(group, route, width) {
  const base = join(dir, group, 'dist')
  const sheets = [
    ...readFileSync(join(base, route, 'index.html'), 'utf8').matchAll(
      /<link rel="stylesheet" href="([^"]+\.css)">/g,
    ),
  ].map((m) => m[1])
  const hold = process.env.PARTIAL ? sheets.at(-1) : null
  const gate = Promise.withResolvers()
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = join(base, path, path.endsWith('/') ? 'index.html' : '')
    if (!file.startsWith(base + '/') || !statSync(file, { throwIfNoEntry: false })?.isFile())
      return res.writeHead(404).end()
    const type = {
      '.html': 'text/html;charset=utf-8',
      '.css': 'text/css',
      '.js': 'text/javascript',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
      '.json': 'application/json',
      '.webp': 'image/webp',
    }
    const ext = extname(file)
    res.setHeader('Content-Type', type[ext] || 'application/octet-stream')
    res.end(readFileSync(file))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const mobile = width < 600
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 823 : 900 },
    isMobile: mobile,
    deviceScaleFactor: mobile ? 1.75 : 1,
    reducedMotion: 'reduce',
  })
  const key = width + '-' + routes.indexOf(route) + '-' + group
  const shot = async (stage) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    return page.screenshot({
      path: join(out, key + '-' + stage + '.png'),
      scale: 'css',
      animations: 'disabled',
      timeout: 6000,
    })
  }
  try {
    // Only intercept in this visual fault-injection test. Gate before
    // opening a connection so fonts and images can still reach the server.
    await page.route(/\.(css|js)$/, async (r) => {
      const path = new URL(r.request().url()).pathname
      if (path.endsWith('.js') || (group !== 'a' && (!hold || path === hold))) await gate.promise
      if (process.env.FAIL_CONTROLLER && path.startsWith('/assets/activate-'))
        return r.fulfill({ status: 404, body: 'Injected failure' })
      await r.continue()
    })
    page.on('pageerror', (e) => issues.push([key, e.message]))
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) issues.push([key, m.text()])
    })
    page.on('response', (r) => {
      if (r.status() >= 400) issues.push([key, r.url()])
    })
    await page.goto(origin + route, { waitUntil: 'commit' })
    await page.waitForFunction(
      () =>
        document.querySelector('#sidepages-root') &&
        performance.getEntriesByName('first-contentful-paint').length > 0,
      null,
      { timeout: 6000 },
    )
    await page.waitForTimeout(160)
    const pre = await shot('pre')
    assert.equal(await page.locator('#root[data-hydrated]').count(), 0)
    gate.resolve()
    await page.waitForSelector('#root[data-hydrated=true]', { state: 'attached' })
    await page.waitForLoadState('load')
    await page.waitForTimeout(250)
    const post = await shot('post')
    const urls = await page.evaluate(() =>
      [...document.styleSheets].filter((s) => s.href).map((s) => new URL(s.href).pathname),
    )
    const pending = await page.locator('link[data-at-delay][media="print"]').count()
    return { pre, post, urls, pending }
  } finally {
    gate.resolve()
    await page.close()
    server.close()
    server.closeAllConnections()
  }
}
async function diff(a, b) {
  const raw = (img) => sharp(img).removeAlpha().raw().toBuffer()
  const [x, y] = await Promise.all([raw(a), raw(b)])
  assert.equal(x.length, y.length)
  let count = 0
  for (let i = 0; i < x.length; i += 3)
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) count++
  return count
}
try {
  for (const width of (process.env.WIDTHS || '412 1440 390 1024').split(' ').map(Number))
    for (const route of routes) {
      const a = await run('a', route, width)
      for (const group of groups.slice(1)) {
        const b = await run(group, route, width)
        const result = {
          group,
          route,
          width,
          pre: await diff(a.pre, b.pre),
          post: await diff(a.post, b.post),
          sameStyles: JSON.stringify(a.urls) === JSON.stringify(b.urls),
          pending: b.pending,
        }
        results.push(result)
        console.log(group, route, width, result.pre, result.post, result.sameStyles)
        writeFileSync(join(out, 'pixels.json'), JSON.stringify({ results, issues }, null, 2))
      }
    }
} finally {
  await browser.close()
}
