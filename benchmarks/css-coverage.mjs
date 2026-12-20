// Research upper bound. Coverage is NOT a proof that unobserved rules are safe to delete.
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, mkdirSync, cpSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve, join, extname } from 'node:path'
import { gzipSync } from 'node:zlib'
import postcss from 'postcss'
import assert from 'node:assert/strict'
import { controller } from './css-window.mjs'
const base = resolve(process.argv[2], 'dist'),
  root = resolve(process.argv[3])
mkdirSync(root)
const routes = [
  '/',
  '/posts/js_core/',
  '/posts/frontend/react-for-vue/',
  '/posts/ai/llm-sse-streaming-chat/',
  '/projects/',
  '/posts/algorithm/array/',
  '/posts/algorithm/hash/',
  '/posts/frontend/click-to-screen/',
]
const read = (path) => readFileSync(join(base, path), 'utf8')
const guarded = !!process.env.GUARDED
let gate
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const path = decodeURIComponent(url.pathname)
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
  res.setHeader('Content-Type', type[extname(file)] || 'application/octet-stream')
  if (gate && extname(file) === '.js') await gate.promise
  res.end(readFileSync(file))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ executablePath: process.env.CHROME, chromiumSandbox: true })
const fold = !!process.env.FOLD || guarded
const groups = fold ? 'aqdu' : 'aqdjpr'
for (const g of groups) {
  mkdirSync(join(root, g))
  cpSync(base, join(root, g, 'dist'), { recursive: true })
}
const log = []
try {
  for (const route of routes) {
    const file = route + 'index.html'
    const html = read(file)
    const links = Array.from(
      html.matchAll(/<link rel="stylesheet" href="(\/assets\/[\w-]+\.css)">/g),
      (m) => ({ tag: m[0], href: m[1], ranges: [] }),
    )
    const inView = new Set()
    const selectors = new Set()
    for (const link of links) postcss.parse(read(link.href)).walkRules((rule) => selectors.add(rule.selector))
    for (const width of guarded ? [360, 412, 768, 1024, 1440] : fold ? [412, 1440, 768, 360] : [412, 1440]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 412 ? 823 : 900 },
        isMobile: width === 412,
        deviceScaleFactor: width === 412 ? 1.75 : 1,
        reducedMotion: 'reduce',
      })
      await page.coverage.startCSSCoverage()
      if (guarded) gate = Promise.withResolvers()
      await page.goto(origin + route, { waitUntil: 'commit' })
      if (guarded) {
        await page.waitForFunction(
          () =>
            document.querySelector('#sidepages-root') &&
            performance.getEntriesByName('first-contentful-paint').length,
        )
        const matches = await page.evaluate(
          (selectors) =>
            selectors.filter((selector) => {
              try {
                const query = selector.replace(
                  /::?(?:before|after|first-letter|first-line|marker|placeholder)\b/g,
                  '',
                )
                return !!document.querySelector(query)
              } catch {
                return true
              }
            }),
          [...selectors],
        )
        for (const selector of matches) inView.add(selector)
        gate.resolve()
        gate = undefined
      }
      await page.waitForSelector('#root[data-hydrated=true]', { state: 'attached' })
      await page.waitForTimeout(260)
      const styles = await page.coverage.stopCSSCoverage()
      if (fold) {
        const matches = await page.evaluate(
          (selectors) =>
            selectors.filter((selector) => {
              try {
                const query = selector.replace(
                  /::?(?:before|after|first-letter|first-line|marker|placeholder)\b/g,
                  '',
                )
                return [...document.querySelectorAll(query)].some((el) => {
                  const rect = el.getBoundingClientRect()
                  return rect.top < innerHeight * 1.25 && rect.bottom >= 0
                })
              } catch {
                return true
              }
            }),
          [...selectors],
        )
        for (const selector of matches) inView.add(selector)
      }
      for (const link of links)
        for (const entry of styles.filter((e) => e.url === origin + link.href)) {
          assert.equal(entry.text, read(link.href))
          link.ranges.push(...entry.ranges)
        }
      await page.close()
    }
    for (const l of links) {
      const text = read(l.href)
      assert.ok(!/<\/style|@import|@charset|sourceMappingURL/i.test(text))
      const css = postcss.parse(text)
      css.walkRules((r) => {
        if (r.parent.type === 'atrule' && r.parent.name.includes('keyframes')) return
        if (
          guarded
            ? !inView.has(r.selector)
            : (fold && !inView.has(r.selector)) ||
              !l.ranges.some(
                (range) => range.start < r.source.end.offset && range.end > r.source.start.offset,
              )
        )
          r.remove()
      })
      css.walkAtRules((r) => {
        if (r.nodes?.length === 0) r.remove()
      })
      l.critical = css.toString().trim()
    }
    assert.ok(links[0].critical)
    for (const g of groups.slice(1)) {
      const out = join(root, g, 'dist')
      let next = html,
        late = ''
      for (const [i, l] of links.entries()) {
        if (g === 'p' && !i) continue
        const content = g === 'r' ? read(l.href) : l.critical
        const inline = content ? '<style data-at-copy>' + content + '</style>' : ''
        const delayed = l.tag.replace(
          '<link ',
          '<link media="print" data-at-delay="' + (content ? 'copy' : 'none') + '" ',
        )
        if (g === 'd') next = next.replace(l.tag, () => inline + delayed)
        else {
          next = next.replace(
            l.tag,
            () => inline + (g === 'u' ? l.tag.replace('rel="stylesheet"', 'rel="preload" as="style"') : ''),
          )
          late += g === 'j' ? l.tag.replace('<link ', '<link fetchpriority="low" ') : l.tag
        }
      }
      if (g === 'd') {
        next = next.replace('</head>', '<script defer src="/' + controller.file + '"></script></head>')
        writeFileSync(join(out, controller.file), controller.source)
      } else next = next.replace('<script type="module" src=', () => late + '<script type="module" src=')
      assert.ok(next.includes('<script type="module" src='))
      assert.equal(
        next.slice(next.indexOf('<body>'), next.indexOf('</div><script type="application/json"')),
        html.slice(html.indexOf('<body>'), html.indexOf('</div><script type="application/json"')),
      )
      writeFileSync(join(out, file), next)
      log.push({ route, group: g, gzipDelta: gzipSync(next).length - gzipSync(html).length })
    }
    writeFileSync(join(root, 'cost.json'), JSON.stringify(log, null, 2))
    writeFileSync(join(root, 'ranges-' + routes.indexOf(route) + '.json'), JSON.stringify(links))
    console.log(
      route,
      links.map((l) => l.critical.length),
    )
  }
} finally {
  gate?.resolve()
  await browser.close()
  server.close()
}
