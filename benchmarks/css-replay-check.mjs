// Standalone local browser matrix. Server and origin are temporary and unique per case.
import { chromium, firefox, webkit } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join, resolve, extname } from 'node:path'
import { readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
const plan = JSON.parse(readFileSync(join(root, process.env.FUSE_CSS ? 'd/fuse.json' : 'f/replay.json')))
const hash = (obj) => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
async function visit(browser, engine, group, mode) {
  const dir = join(root, group, 'dist')
  const sent = [],
    issues = [],
    replayed = [],
    validated = []
  const target = '/' + (!process.env.FUSE_CSS && 'fcip'.includes(group) ? plan.names[1] : plan.file)
  let attempted = false
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    if (path === '/theme.css')
      return res.writeHead(200, { 'Content-Type': 'text/css' }).end('.content-with-toc{display:grid}')
    const file = join(dir, path, path.endsWith('/') ? 'index.html' : '')
    if (!file.startsWith(dir + '/') || !statSync(file, { throwIfNoEntry: false })?.isFile())
      return res.writeHead(404).end()
    let body = readFileSync(file)
    if (path.endsWith('.css')) {
      sent.push(path)
      res.setHeader('Cache-Control', mode === 'no-store' ? 'no-store' : 'public,max-age=3600')
      if (['replay-fail', 'replay-corrupt', 'early-fail'].includes(mode)) {
        res.setHeader('Cache-Control', 'no-store')
        if (attempted && path === target) {
          if (mode === 'replay-fail' || mode === 'early-fail') return res.writeHead(404).end()
          body = Buffer.from(body.toString().replace('.content-with-toc{', '.content-missing{'))
        }
      }
      if (mode === 'revalidate') {
        const etag = '"' + hash(body.toString()) + '"'
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('ETag', etag)
        if (req.headers['if-none-match'] === etag) {
          validated.push(path)
          return res.writeHead(304).end()
        }
      }
      if (['vary', 'vary-mode'].includes(mode))
        res.setHeader('Vary', mode === 'vary' ? 'Origin' : 'Sec-Fetch-Mode')
      if (path === target && !attempted) {
        attempted = true
        if (mode === 'missing' || mode === 'cached-error') {
          if (mode === 'missing') res.setHeader('Cache-Control', 'no-store')
          return res.writeHead(404).end()
        }
        if (mode === 'corrupt' || mode === 'sri-corrupt')
          body = Buffer.from(body.toString().replace('.content-with-toc{', '.content-missing{'))
      }
    }
    if (mode === 'sri-corrupt' && extname(file) === '.html') {
      // No edits to the deployed fixture. Supply SRI at the test server boundary.
      const sri =
        'sha384-' +
        createHash('sha384')
          .update(readFileSync(join(dir, target)))
          .digest('base64')
      const match = 'href="' + target
      assert.ok(body.toString().includes(match))
      body = Buffer.from(body.toString().replace(match, 'integrity="' + sri + '" ' + match))
    }
    if (mode === 'elements' && extname(file) === '.html')
      res.setHeader('Content-Security-Policy', "script-src 'self'; style-src-elem 'self'; worker-src 'self'")
    if ((mode === 'strict' || mode === 'worker-block') && extname(file) === '.html')
      res.setHeader(
        'Content-Security-Policy',
        "script-src 'self'; style-src 'self'; worker-src " + (mode === 'strict' ? "'self'" : "'none'"),
      )
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.end(body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) issues.push(m.text().slice(0, 260))
  })
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push(r.status() + ' ' + new URL(r.url()).pathname)
    if (r.headers()['x-replay']) replayed.push(new URL(r.url()).pathname)
  })
  await page.addInitScript(() => {
    window.violations = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.violations.push([e.effectiveDirective, e.blockedURI]),
    )
  })
  const state = async () => {
    const result = await page.evaluate(() => {
      const rules = (s) => {
        try {
          return [...s.cssRules].flatMap((r) =>
            r.type === CSSRule.IMPORT_RULE ? rules(r.styleSheet) : [r.cssText],
          )
        } catch {
          return []
        }
      }
      const sheets = [...document.styleSheets].filter((s) => s.href || s.ownerNode?.dataset.replay)
      return {
        timeOrigin: performance.timeOrigin,
        controlled: !!navigator.serviceWorker?.controller,
        title: document.title,
        layout: getComputedStyle(document.querySelector('.content-with-toc') || document.body).display,
        paths: sheets.map((s) => [
          s.href?.slice(location.origin.length) || s.ownerNode.dataset.replay,
          rules(s).length,
        ]),
        list: sheets.flatMap(rules),
        blocked: window.violations,
      }
    })
    const { list, ...rest } = result
    return { ...rest, digest: hash(list), count: list.length }
  }
  const record = { group, mode, engine, issues, replayed, validated }
  try {
    await page.goto(origin + from)
    await page.waitForSelector('#root[data-hydrated=true]', { state: 'attached' })
    await page.waitForTimeout(250)
    record.initial = await state()
    if (mode.startsWith('early')) {
      const nav = page.getByRole('navigation', { name: '主导航' })
      const button = nav.getByRole('button', { name: '拆开看看' })
      if (!(await button.isVisible())) await nav.getByText('更多', { exact: true }).click()
      await button.click()
      const panel = page.getByRole('complementary', { name: '拆开看看' })
      await panel.waitFor({ state: 'visible' })
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
      await page.waitForTimeout(200)
    }
    if (mode === 'media' || mode === 'early-media')
      await page.evaluate(() => {
        for (const link of document.querySelectorAll('link[rel=stylesheet]'))
          if (/(reader-|ArticleLayout-|replay-)/.test(link.href)) link.media = 'print'
      })
    await page.addStyleTag({ url: origin + '/theme.css' })
    record.themed = await state()
    assert.equal(record.themed.layout, 'grid')
    const documentBefore = await page.evaluateHandle(() => document)
    const next = sent.length
    await page
      .locator('a[data-discover][href="' + to + '"]')
      .first()
      .click()
    await page.waitForURL(origin + to)
    const title = readFileSync(join(dir, to, 'index.html'), 'utf8').match(/<title>(.*?)<\/title>/)[1]
    await page.waitForFunction((t) => document.title === t, title)
    await page.waitForTimeout(150)
    record.after = await state()
    record.newCSS = sent.slice(next)
    record.sameDocument = await page.evaluate((before) => document === before, documentBefore)
    assert.ok(record.sameDocument)
    assert.equal(record.initial.timeOrigin, record.after.timeOrigin)
    assert.equal(record.after.title, title)
  } catch (e) {
    record.failure = e.message.slice(0, 200)
    record.final = await state().catch(() => null)
  } finally {
    record.sent = sent.slice()
    console.log(
      engine,
      mode,
      group,
      record.initial?.layout,
      record.after?.layout,
      record.newCSS?.length,
      replayed.length,
      record.after?.blocked.length,
      issues.length,
      record.failure?.slice(0, 42) || '',
    )
    summary.push(record)
    writeFileSync(join(root, process.env.REPLAY_CHECK || 'check.json'), JSON.stringify(summary, null, 2))
    await context.close()
    server.close()
    server.closeAllConnections()
  }
}
for (const engine of [chromium, firefox, webkit]) {
  if (process.env.ENGINES && !process.env.ENGINES.split(',').includes(engine.name())) continue
  const launch = engine === chromium ? { chromiumSandbox: true, executablePath: process.env.CHROME } : {}
  if (engine === firefox && process.platform === 'darwin') {
    const home = join(root, 'isolated-firefox-' + process.pid)
    for (const part of ['Library/Application Support/Firefox/Profiles', 'Library/Caches/Firefox'])
      mkdirSync(join(home, part), { recursive: true })
    launch.env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home }
  }
  const browser = await engine.launch(launch)
  try {
    for (const mode of process.env.MODES?.split(',') ??
      (engine === chromium
        ? [
            'normal',
            'strict',
            'missing',
            'media',
            'no-store',
            'vary',
            'vary-mode',
            'worker-block',
            'corrupt',
            'cached-error',
          ]
        : ['normal', 'strict', 'missing', 'vary']))
      for (const group of process.env.GROUPS_TO_RUN || 'afcipwj')
        await visit(browser, engine.name(), group, mode)
  } finally {
    await browser.close()
  }
}
