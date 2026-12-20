// Correctness only. No timing conclusions from policy and failure injection.
import { chromium, firefox, webkit } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join, resolve, extname } from 'node:path'
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2])
const from = '/posts/frontend/click-to-screen/',
  to = '/posts/frontend/react-for-vue/'
const summary = []
const types = {
  '.json': 'application/json',
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
}
async function visit(browser, engine, group, mode) {
  const dir = join(root, group, 'dist')
  const sent = [],
    issues = []
  const failed = 'av'.includes(group) ? /\/reader-[\w-]+\.css$/ : /\/at-[\w-]+\.css$/
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = join(dir, path, path.endsWith('/') ? 'index.html' : '')
    if (!file.startsWith(dir + '/') || !statSync(file, { throwIfNoEntry: false })?.isFile())
      return res.writeHead(404).end()
    if (path.endsWith('.css')) {
      sent.push(path)
      if (mode === 'missing' && failed.test(path)) return res.writeHead(404).end()
    }
    if (mode === 'policy' && extname(file) === '.html')
      res.setHeader('Content-Security-Policy', "script-src 'self'")
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.end(readFileSync(file))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) issues.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  try {
    await page.goto(origin + from)
    await page.waitForSelector('#root[data-hydrated=true]', { state: 'attached' })
    const state = () =>
      page.evaluate(() => ({
        timeOrigin: performance.timeOrigin,
        title: document.title,
        sheets: [...document.styleSheets].filter((s) => s.href).map((s) => new URL(s.href).pathname),
        layout: getComputedStyle(document.querySelector('.content-with-toc')).display,
        counts: [...document.styleSheets]
          .filter((s) => s.href)
          .map((s) => {
            try {
              return s.cssRules.length
            } catch {
              return null
            }
          }),
        anchor: document.querySelector('h1')?.textContent,
      }))
    // Synthetic counterexamples, isolated from measured page loads.
    if (mode === 'cascade') await page.addStyleTag({ content: '.content-with-toc{display:grid}' })
    if (mode === 'media')
      await page.evaluate(() => {
        const link = [...document.head.querySelectorAll('link[rel=stylesheet]')].find((el) =>
          /\/(reader|at)-/.test(el.href),
        )
        link.media = 'print'
      })
    const initial = await state()
    const start = sent.length
    await page
      .locator('a[data-discover][href="' + to + '"]')
      .first()
      .click()
    await page.waitForURL(origin + to)
    const title = readFileSync(join(dir, to, 'index.html'), 'utf8').match(/<title>(.*?)<\/title>/)[1]
    await page.waitForFunction((t) => document.title === t, title)
    await page.waitForTimeout(300)
    const after = await state()
    assert.equal(initial.timeOrigin, after.timeOrigin)
    summary.push({ group, engine, mode, initial, after, newCSS: sent.slice(start), issues })
    console.log(engine, mode, group, initial.layout, after.layout, sent.length - start, issues.length)
    writeFileSync(join(root, 'resilience.json'), JSON.stringify(summary, null, 2))
  } finally {
    await page.close()
    server.close()
    server.closeAllConnections()
  }
}
for (const engine of [chromium, firefox, webkit]) {
  const launch = engine === chromium ? { chromiumSandbox: true, executablePath: process.env.CHROME } : {}
  if (engine === firefox && process.platform === 'darwin') {
    const home = join(root, 'isolated-firefox')
    for (const part of ['Library/Application Support/Firefox/Profiles', 'Library/Caches/Firefox'])
      mkdirSync(join(home, part), { recursive: true })
    launch.env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home }
  }
  const browser = await engine.launch(launch)
  try {
    for (const mode of engine === chromium ? ['normal', 'policy', 'missing', 'media', 'cascade'] : ['normal'])
      for (const group of 'airgwfv') await visit(browser, engine.name(), group, mode)
  } finally {
    await browser.close()
  }
}
