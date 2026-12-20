// Run from the AssetTally checkout. The argument contains a/dist, b/dist, c/dist.
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { createSecureServer } from 'node:http2'
import { createServer as httpsServer } from 'node:https'
import { X509Certificate, createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join, extname, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2])
const groups = [...(process.env.GROUPS_TO_RUN || 'abc')]
const routes = (
  process.env.ROUTES ||
  '/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/'
).split(' ')
const runs = Number(process.env.RUNS || 6)
const samples = [],
  paths = [],
  issues = []
const mime = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const tls = process.env.TLS_DIR
const credentials = tls && {
  cert: readFileSync(join(tls, 'local.crt')),
  key: readFileSync(join(tls, 'local.key')),
}
const protocol = process.env.HTTP2 ? 'h2' : 'http/1.1'
if (process.env.HTTP2) assert.ok(tls)
const servers = new Map()
for (const group of groups) {
  const dir = join(root, group, 'dist')
  const files = new Map()
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue
    const path = join(f.parentPath, f.name),
      ext = extname(path)
    const raw = readFileSync(path),
      gzip = /^\.(html|js|mjs|css|json|svg)$/.test(ext)
    const body = gzip ? gzipSync(raw) : raw
    files.set('/' + relative(dir, path).replaceAll('\\', '/'), {
      body,
      headers: {
        'Content-Type': mime[ext] || 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control':
          ext === '.html'
            ? 'no-cache'
            : ext === '.css' && process.env.CSS_NO_STORE
              ? 'no-store'
              : 'public, max-age=3600',
        ...(process.env.INJECT_SCRIPT_POLICY && ext === '.html'
          ? { 'Content-Security-Policy': "script-src 'self'" }
          : {}),
        ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      },
    })
  }
  const requests = []
  if (process.env.ACTIVITY_FIXTURE)
    files.set('/api/activity', {
      body: Buffer.from('[]'),
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': 2 },
    })
  let serving = files
  const serve = (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const hit = serving.get(path.endsWith('/') ? path + 'index.html' : path)
    if (!hit) {
      issues.push({ group, path })
      res.writeHead(404).end()
      return
    }
    requests.push({ path, bytes: hit.body.length })
    res.writeHead(200, hit.headers).end(hit.body)
  }
  const server = credentials
    ? (process.env.HTTP2 ? createSecureServer : httpsServer)(credentials, serve)
    : createServer(serve)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  servers.set(group, {
    files,
    select(source) {
      serving = servers.get(source).files
    },
    server,
    requests,
    origin: (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port,
  })
}
const args = []
if (credentials) {
  const key = new X509Certificate(credentials.cert).publicKey.export({ format: 'der', type: 'spki' })
  args.push('--ignore-certificate-errors-spki-list=' + createHash('sha256').update(key).digest('base64'))
}
const browser = await chromium.launch({ executablePath: process.env.CHROME, chromiumSandbox: true, args })
async function visit(group, width, routes, round, spa = false) {
  const { origin, requests } = servers.get(group)
  const mobile = width === 412
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 823 : 900 },
    isMobile: mobile,
    deviceScaleFactor: mobile ? 1.75 : 1,
    serviceWorkers: process.env.REPLAY_CSS ? 'allow' : 'block',
    reducedMotion: 'reduce',
  })
  try {
    const page = await context.newPage()
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) issues.push({ group, url: page.url(), message: m.text() })
    })
    page.on('pageerror', (e) => issues.push({ group, url: page.url(), message: e.message }))
    page.on('requestfailed', (r) => issues.push({ group, url: r.url(), failure: r.failure() }))
    if (mobile) {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 80,
        downloadThroughput: 500000,
        uploadThroughput: 125000,
      })
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    }
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('#root[data-hydrated=true]')) {
          window.hydratedAt = performance.now()
          window.pendingAtHydration = [...document.querySelectorAll('link[data-at-delay]')].filter(
            (l) => !l.sheet || l.media === 'print',
          ).length
          observer.disconnect()
        }
      })
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-hydrated'] })
      new PerformanceObserver((list) => {
        window.lcp = list.getEntries().at(-1).startTime
        window.lcpElement = list.getEntries().at(-1).element?.tagName
      }).observe({ type: 'largest-contentful-paint', buffered: true })
    })
    await page.addInitScript(() => {
      window.layoutScore = 0
      window.shifts = []
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (!e.hadRecentInput) {
            window.layoutScore += e.value
            window.shifts.push({
              time: e.startTime,
              value: e.value,
              sources: e.sources.map(({ node, previousRect, currentRect }) => ({
                node: node?.tagName,
                class: node?.getAttribute?.('class'),
                from: [previousRect.x, previousRect.y, previousRect.width, previousRect.height],
                to: [currentRect.x, currentRect.y, currentRect.width, currentRect.height],
              })),
            })
          }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    requests.length = 0
    const steps = []
    for (const [index, route] of routes.entries()) {
      const before = requests.length
      if (process.env.FUSE_UPGRADE) {
        servers.get(group).select(index ? group : 'a')
        await page.goto(origin + route)
      } else if (!spa && index > 0 && index === routes.length - 1) {
        await page.goBack()
        await page.waitForURL(origin + route)
      } else if (!spa || !index) await page.goto(origin + route)
      else {
        if (process.env.FUSE_NAV && index === 1) {
          await page.evaluate(
            (title) => {
              const watch = new MutationObserver(() => {
                if (document.title !== title) return
                watch.disconnect()
                window.titleAt = performance.now() - window.navStart
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    window.paintAfterTitle = performance.now() - window.navStart
                  }),
                )
              })
              watch.observe(document.head, { subtree: true, childList: true, characterData: true })
              document.addEventListener(
                'click',
                () => {
                  window.navStart = performance.now()
                },
                { capture: true, once: true },
              )
            },
            readFileSync(join(root, group, 'dist', route, 'index.html'), 'utf8').match(
              /<title>(.*?)<\/title>/,
            )[1],
          )
        }
        if (index === routes.length - 1) await page.goBack()
        else
          await page.evaluate((path) => {
            const matching = [...document.links].filter((a) => a.pathname === path && !a.hash && !a.target)
            const link = matching.find((a) => a.hasAttribute('data-discover')) ?? matching[0]
            if (!link) throw Error('No link to ' + path)
            link.click()
          }, route)
        await page.waitForURL(origin + route)
      }
      await page.waitForSelector('#root[data-hydrated=true]', { state: 'attached' })
      if (spa && index)
        await page.waitForFunction(
          (title) => document.title === title,
          readFileSync(join(root, group, 'dist', route, 'index.html'), 'utf8').match(
            /<title>(.*?)<\/title>/,
          )[1],
        )
      await page.waitForTimeout(routes.length > 1 ? 650 : 240)
      const result = await page.evaluate(() => ({
        protocol: performance.getEntriesByType('navigation')[0].nextHopProtocol,
        hydration: window.hydratedAt,
        delayed: window.pendingAtHydration,
        unactivated: document.querySelectorAll('link[data-at-delay][media]').length,
        temporary: document.querySelectorAll('style[data-at-copy]').length,
        inactive: document.querySelectorAll('link[rel=stylesheet][media=print]').length,
        activeCopies: document.querySelectorAll('style[data-at-copy]:not([media])').length,
        fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        lcp: window.lcp,
        lcpElement: window.lcpElement,
        cls: window.layoutScore,
        shifts: window.shifts,
        disabled: [...document.querySelectorAll('link[rel=stylesheet][disabled]')].map(
          (l) => new URL(l.href).pathname,
        ),
        title: document.title,
        document: performance.timeOrigin,
        styles: [...document.styleSheets].map((s) => (s.href ? new URL(s.href).pathname : 'inline')),
        resources: performance.getEntriesByType('resource').map((r) => ({
          path: new URL(r.name).pathname,
          start: r.startTime,
          end: r.responseEnd,
          bytes: r.encodedBodySize,
          transfer: r.transferSize,
          blocking: r.renderBlockingStatus,
          initiator: r.initiatorType,
        })),
      }))
      if (process.env.REPLAY_CSS || process.env.FUSE_CSS) {
        const replay = await page.evaluate(() => {
          function rules(sheet) {
            return [...sheet.cssRules].flatMap((r) =>
              r.type === CSSRule.IMPORT_RULE ? rules(r.styleSheet) : [r.cssText],
            )
          }
          const active = [...document.styleSheets].filter((s) => s.href || s.ownerNode?.dataset.replay)
          // When the HTTP cache reuses a response, sheet.href may inherit
          // the earlier request fragment. Keep both identities for comparison.
          const urls = active.map((s) => s.href?.slice(location.origin.length) ?? null)
          const styles = active.map((s) =>
            s.href ? s.ownerNode.href.slice(location.origin.length) : 'copy:' + s.ownerNode.dataset.replay,
          )
          return {
            styles,
            urls,
            list: active.flatMap(rules),
            controlled: !!navigator.serviceWorker?.controller,
          }
        })
        result.styles = replay.styles
        result.sheetUrls = replay.urls
        assert.equal(replay.styles.length, replay.urls.length)
        for (const [index, href] of replay.urls.entries())
          if (href) assert.equal(href.split('#')[0], replay.styles[index].split('#')[0])
        result.cssRules = replay.list.length
        result.cssDigest = createHash('sha256').update(JSON.stringify(replay.list)).digest('hex')
        result.controlled = replay.controlled
      }
      if (process.env.FUSE_NAV && spa && index === 1) {
        Object.assign(
          result,
          await page.evaluate(() => ({ toTitle: window.titleAt, toFrame: window.paintAfterTitle })),
        )
        assert.ok(result.toTitle > 0 && result.toFrame >= result.toTitle)
      }
      // History can reuse a cached HTML response without negotiating a protocol.
      if (process.env.MAP_CAPTURE) {
        const ruleSets = await page.evaluate(() =>
          [...document.styleSheets]
            .filter((s) => s.href)
            .map((s) => ({
              path: new URL(s.href).pathname,
              disabled: s.disabled,
              rules: [...s.cssRules].map((rule) => rule.cssText),
            })),
        )
        assert.ok(ruleSets.every((s) => !s.disabled))
        const digest = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')
        const all = ruleSets.flatMap((s) => s.rules)
        if (process.env.MAP_TITLE) {
          result.heading = await page.evaluate(() => {
            const title = document.querySelector('h1')
            const style = getComputedStyle(title)
            return {
              text: title.textContent,
              rect: title.getBoundingClientRect().toJSON(),
              computed: Object.fromEntries([...style].map((key) => [key, style.getPropertyValue(key)])),
            }
          })
        }
        result.cssDigest = digest(all)
        result.cssRules = all.length
        result.ruleDigests = ruleSets.map((s) => [s.path, digest(s.rules)])
        if (round === 0) {
          const folder = join(root, process.env.MAP_CAPTURE)
          mkdirSync(folder, { recursive: true })
          const key = Number(spa) + '-' + width + '-' + routes[0].replaceAll('/', '_') + '-' + index
          await page.screenshot({
            path: join(folder, group + '-' + key + '.png'),
            animations: 'disabled',
            scale: 'css',
          })
        }
      }
      const sent = requests.slice(before)
      if (sent.some((s) => s.path === route) || !index) assert.equal(result.protocol, protocol)
      assert.ok(result.hydration > 0)
      assert.equal(
        new Set(result.styles.filter((x) => x !== 'inline')).size,
        result.styles.filter((x) => x !== 'inline').length,
      )
      steps.push({ route, ...result, sent, bytes: sent.reduce((n, r) => n + r.bytes, 0) })
    }
    if (spa) assert.equal(new Set(steps.map((s) => s.document)).size, 1)
    if (routes.length === 1) samples.push({ group, width, round, ...steps[0] })
    else
      paths.push({
        group,
        width,
        round,
        spa,
        steps,
        bytes: steps.reduce((n, s) => n + s.bytes, 0),
        requests: requests.length,
      })
    writeFileSync(
      join(root, process.env.RESULT || 'navigation.json'),
      JSON.stringify({ version: browser.version(), samples, paths, issues }),
    )
  } finally {
    await context.close()
  }
}
try {
  for (const width of process.env.MOBILE_ONLY ? [412] : process.env.DESKTOP_ONLY ? [1440] : [412, 1440]) {
    if (process.env.FUSE_UPGRADE) {
      for (const route of routes) for (const group of groups) await visit(group, width, [route, route], 0)
      continue
    }
    if (!process.env.ONLY_CACHE)
      for (const route of routes) {
        for (let i = process.env.SCAN_TRANSFER ? 0 : -1; i < runs; i++) {
          const rotation = process.env.ROTATE && i >= 0 ? i % groups.length : 0
          const rotated = groups.slice(rotation).concat(groups.slice(0, rotation))
          const order = i % 2 === 1 ? rotated.reverse() : rotated
          for (const group of order) await visit(group, width, [route], i)
        }
        console.log(
          width,
          route,
          groups.map((group) =>
            samples
              .filter((s) => s.group === group && s.width === width && s.route === route)
              .map((s) => s.hydration),
          ),
        )
      }
    if (!process.env.ROUTES && !process.env.SKIP_CACHE)
      for (let i = 0; i < Number(process.env.CACHE_RUNS || 3); i++)
        for (const group of process.env.FUSE_NAV && i % 2 ? [...groups].reverse() : groups) {
          if (process.env.MAP_PATHS) {
            const runs = JSON.parse(readFileSync(process.env.MAP_PATHS, 'utf8'))
            for (const { spa, steps } of process.env.FUSE_NAV ? runs.slice(0, 1) : runs)
              await visit(group, width, steps, i, spa)
            continue
          }
          if (process.env.CSS_PATHS) {
            await visit(
              group,
              width,
              [
                '/posts/js_core/',
                '/posts/frontend/react-for-vue/',
                '/posts/ai/llm-sse-streaming-chat/',
                '/posts/algorithm/array/',
                '/posts/algorithm/hash/',
                '/posts/algorithm/array/',
              ],
              i,
            )
            await visit(
              group,
              width,
              ['/posts/algorithm/array/', '/posts/algorithm/sliding_window/', '/posts/algorithm/array/'],
              i,
              true,
            )
            await visit(
              group,
              width,
              [
                '/posts/frontend/click-to-screen/',
                '/posts/frontend/react-for-vue/',
                '/posts/frontend/click-to-screen/',
              ],
              i,
              true,
            )
            continue
          }
          await visit(
            group,
            width,
            ['/', '/posts/js_core/', '/posts/frontend/react-for-vue/', '/posts/js_core/'],
            i,
          )
          await visit(
            group,
            width,
            [
              '/',
              '/posts/frontend/react-for-vue/',
              '/posts/frontend/click-to-screen/',
              '/posts/frontend/react-for-vue/',
            ],
            i,
            true,
          )
        }
  }
  console.log(issues)
} finally {
  await browser.close()
  for (const { server } of servers.values()) server.close()
}
