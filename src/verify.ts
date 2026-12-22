import { Screens, writeHtml } from './html-report.js'
import type { BuildSummary } from './timing.js'
import { reliability, compareEvidence, unstableTransfer, type Reliability } from './reliability.js'
import { OfflineRequests, LocalActivity, mockEnvironment } from './observation.js'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { replaceFile } from './cache-files.js'
import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { extname, resolve, join, dirname } from 'node:path'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'
import type { Browser } from 'playwright-core'
import { validateVerify, type VerifyOptions, type Viewport } from './verify-options.js'
export { validateVerify, type VerifyOptions, type Viewport } from './verify-options.js'
import { inside } from './transform.js'

type CanvasSample = { time: number; box: number[]; bitmap: number[] }
type Shift = {
  time: number
  score: number
  sources: {
    selector: string
    hint: 'fixed-overlay' | 'unsized-image' | 'canvas-resize' | 'moved'
    canvas?: CanvasSample[]
    from: number[]
    to: number[]
  }[]
}

const mime: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
  gif: 'image/gif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  json: 'application/json',
}
async function serve(root: string, base: string, spa: boolean) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!url.pathname.startsWith(base)) throw Error()
      const rel = decodeURIComponent(url.pathname.slice(base.length))
      let file = resolve(root, rel)
      if (!inside(root, file)) throw Error()
      const info = await stat(file).catch(() => undefined)
      const navigation = req.headers['sec-fetch-dest'] === 'document'
      if (info?.isDirectory()) file = join(file, 'index.html')
      else if (!info && navigation && spa && !extname(rel)) file = join(root, 'index.html')
      file = await realpath(file)
      if (!inside(root, file) || !(await stat(file)).isFile()) throw Error()
      const ext = extname(file).slice(1)
      res.setHeader('Content-Type', mime[ext] ?? 'application/octet-stream')
      if (/^(js|html|svg|css|json|mjs)$/.test(ext)) {
        res.setHeader('Content-Encoding', 'gzip')
        res.end(gzipSync(await readFile(file)))
      } else
        createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res)
    } catch {
      res.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('No local server')
  return { server, origin: 'http://127.0.0.1:' + addr.port }
}

async function sample(
  browser: Browser,
  origin: string,
  url: string,
  viewport: Viewport,
  mocks: ReturnType<typeof mockEnvironment>,
  quietMs?: number,
  screenshot?: string,
  readySelector?: string,
) {
  const mobile = viewport.width <= 600
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: mobile,
    deviceScaleFactor: viewport.dpr ?? 1,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  const offline = new OfflineRequests()
  const mock = mocks.session()
  const reasons = new Set<string>()
  const issues: string[] = []
  try {
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url())
      if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return route.continue()
      if (await mock.respond(route, u, origin)) return
      offline.block(u, route.request().resourceType())
      return route.abort()
    })
    await context.routeWebSocket('**/*', (ws) => {
      offline.block(new URL(ws.url()), 'websocket')
      void ws.close()
    })
    const page = await context.newPage()
    const activity = new LocalActivity(page, origin, issues, quietMs)
    page.on('pageerror', (error) => {
      if (!offline.matches(error)) issues.push('script error')
    })
    page.on('response', (r) => {
      if (r.status() >= 400) {
        const u = new URL(r.url())
        if (u.origin === origin) issues.push(r.status() + ' ' + u.pathname)
        else reasons.add('mock-http-error')
      }
    })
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
      const metrics = {
        lcp: 0,
        element: '',
        cls: 0,
        layoutShifts: [] as Shift[],
        longTasks: [] as { start: number; duration: number }[],
      }
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (metrics.longTasks.length >= 64) break
            metrics.longTasks.push({
              start: Math.round(entry.startTime),
              duration: Math.round(entry.duration),
            })
          }
        }).observe({ type: 'longtask', buffered: true })
      }
      performance.setResourceTimingBufferSize(10000)
      Object.assign(window, { __assetMetrics: metrics })
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          metrics.lcp = entry.startTime
          metrics.element = (entry as PerformanceEntry & { element?: Element }).element?.tagName ?? ''
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true })
      // LayoutShift rectangles are clipped to the viewport. ResizeObserver
      // also sees the un-clipped CSS content box of a newly mounted canvas.
      const history = new WeakMap<Element, CanvasSample[]>()
      if (typeof ResizeObserver === 'function') {
        const sizing = new ResizeObserver((entries) => {
          for (const entry of entries) {
            const el = entry.target
            if (!(el instanceof HTMLCanvasElement)) continue
            const samples = history.get(el)
            if (!samples) continue
            samples.push({
              time: Math.round(performance.now()),
              box: [entry.contentRect.width, entry.contentRect.height].map(Math.round),
              bitmap: [el.width, el.height],
            })
            if (samples.length > 3) samples.shift()
          }
        })
        let observed = 0
        const attach = (el: Element) => {
          if (observed >= 32 || history.has(el)) return
          history.set(el, [])
          sizing.observe(el)
          observed++
        }
        const mounts = new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes) {
              if (!(node instanceof Element)) continue
              if (node.tagName === 'CANVAS') attach(node)
              else if (node.childElementCount)
                for (const child of node.getElementsByTagName('canvas')) attach(child)
              if (observed >= 32) {
                mounts.disconnect()
                return
              }
            }
        })
        mounts.observe(document, { childList: true, subtree: true })
      }
      let shifts: Shift[] = []
      let start = -1,
        last = 0,
        sum = 0
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const e = entry as PerformanceEntry & {
            hadRecentInput: boolean
            value: number
            sources?: { node?: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[]
          }
          if (e.hadRecentInput || !(e.value > 0)) continue
          if (start < 0 || e.startTime - last >= 1000 || e.startTime - start >= 5000) {
            start = e.startTime
            sum = 0
            shifts = []
          }
          last = e.startTime
          sum += e.value
          // Keep only the largest contributions to the winning CLS window.
          // Shifted nodes are evidence, not necessarily the root cause.
          if (shifts.length < 8 || e.value > shifts[7].score) {
            const rect = (r: DOMRectReadOnly) => [r.x, r.y, r.width, r.height].map(Math.round)
            const token = (s: string) => /^[a-zA-Z_][\w-]{0,47}$/.test(s)
            const sources: Shift['sources'] = []
            for (const s of (e.sources ?? []).slice(0, 5)) {
              const el = s.node instanceof Element ? s.node : s.node?.parentElement
              if (!el) continue
              const selector =
                el.tagName.toLowerCase() +
                (token(el.id) ? '#' + el.id : '') +
                [...el.classList]
                  .filter(token)
                  .slice(0, 3)
                  .map((c) => '.' + c)
                  .join('')
              const canvas = history.get(el)?.slice()
              const recent = canvas && canvas.length > 1 && Math.abs(canvas.at(-1)!.time - e.startTime) < 250
              const hint = recent
                ? 'canvas-resize'
                : el.isConnected && getComputedStyle(el).position === 'fixed'
                  ? 'fixed-overlay'
                  : el.tagName === 'IMG' && (!el.hasAttribute('width') || !el.hasAttribute('height'))
                    ? 'unsized-image'
                    : 'moved'
              sources.push({ selector, hint, canvas, from: rect(s.previousRect), to: rect(s.currentRect) })
            }
            shifts.push({ time: Math.round(e.startTime), score: e.value, sources })
            shifts.sort((a, b) => b.score - a.score)
            if (shifts.length > 8) shifts.pop()
          }
          if (sum > metrics.cls) {
            metrics.cls = sum
            metrics.layoutShifts = shifts.slice()
          }
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.goto(origin + url, { timeout: 45000 })
    if (readySelector)
      await page
        .locator(readySelector)
        .first()
        .waitFor({ state: 'attached', timeout: 20000 })
        .catch(() => reasons.add('selector-timeout'))
    const initial = await activity.settle(page, true, !!readySelector)
    if (initial.reason) reasons.add(initial.reason)
    const read = () =>
      page.evaluate(() => {
        const entries = [
          ...performance.getEntriesByType('navigation'),
          ...performance.getEntriesByType('resource'),
        ] as PerformanceResourceTiming[]
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
        const metrics = (
          window as Window &
            typeof globalThis & {
              __assetMetrics: {
                lcp: number
                cls: number
                element: string
                layoutShifts: Shift[]
                longTasks: { start: number; duration: number }[]
              }
            }
        ).__assetMetrics
        const cutoff = metrics.lcp || fcp
        const blockers: { path: string; start: number; end: number }[] = []
        const chains: { path: string; start: number; end: number }[][] = []
        let chain: typeof blockers = []
        for (const e of entries) {
          if (
            e.entryType !== 'resource' ||
            !e.name.startsWith(location.origin + '/') ||
            e.startTime >= cutoff ||
            !e.responseEnd
          )
            continue
          const item = {
            path: new URL(e.name).pathname,
            start: Math.round(e.startTime),
            end: Math.round(e.responseEnd),
          }
          if (
            (e as PerformanceResourceTiming & { renderBlockingStatus?: string }).renderBlockingStatus ===
              'blocking' &&
            e.startTime < fcp
          )
            blockers.push(item)
          if (!['fetch', 'xmlhttprequest'].includes(e.initiatorType) || !item.path.endsWith('.json')) continue
          const previous = chain.at(-1)
          // A timing correlation is only a diagnostic, never proof that it
          // is safe to change the application's data dependencies.
          if (previous && (item.start < previous.end || item.start - previous.end > 50)) {
            if (chain.length >= 2) chains.push(chain)
            chain = []
          }
          chain.push(item)
        }
        if (chain.length >= 2) chains.push(chain)
        const renderBlocking = {
          domContentLoaded: Math.round(
            (entries[0] as PerformanceNavigationTiming | undefined)?.domContentLoadedEventEnd ?? 0,
          ),
          blockers: blockers.sort((a, b) => b.end - a.end).slice(0, 12),
          sequentialJson: chains.slice(0, 4).map((group) => group.slice(0, 16)),
          longTasks: metrics.longTasks.filter((t) => t.start < cutoff).slice(0, 16),
        }
        const requests = entries
          .filter((e) => e.name.startsWith(location.origin + '/'))
          .map((e) => ({
            path: new URL(e.name).pathname,
            bytes: e.encodedBodySize,
            initiator: e.initiatorType,
            ms: Math.round(e.startTime),
          }))
        const seen = new Set<string>()
        const duplicates = new Set<string>()
        for (const r of requests) {
          if (seen.has(r.path)) duplicates.add(r.path)
          seen.add(r.path)
        }
        const images = Array.from(document.images, (i) => {
          const rect = i.getBoundingClientRect()
          return {
            src: i.currentSrc.startsWith(location.origin + '/') ? new URL(i.currentSrc).pathname : '',
            naturalWidth: i.naturalWidth,
            naturalHeight: i.naturalHeight,
            width: rect.width,
            height: rect.height,
            top: Math.round(rect.y + scrollY),
            broken: !!(i.src || i.currentSrc) && i.complete && !i.naturalWidth,
          }
        })
        return {
          requests,
          images,
          duplicatePaths: [...duplicates],
          bytes: requests.reduce((n, r) => n + r.bytes, 0),
          imageBytes: requests.reduce(
            (n, r) => n + (/\.(png|webp|jpe?g|avif|gif|svg)$/i.test(r.path) ? r.bytes : 0),
            0,
          ),
          fcp,
          renderBlocking,
          lcp: metrics.lcp,
          element: metrics.element,
          cls: metrics.cls,
          layoutShifts: metrics.layoutShifts,
        }
      })
    const before = await read()
    let screen
    if (screenshot) {
      const bytes = await page.screenshot({
        animations: 'disabled',
        scale: 'css',
        timeout: 8000,
      })
      await replaceFile(screenshot, bytes)
      screen = createHash('sha256').update(bytes).digest('hex')
    }
    const scroll = () =>
      page.evaluate(async () => {
        for (let i = 0; i < 60 && scrollY + innerHeight < document.documentElement.scrollHeight - 1; i++) {
          scrollBy({ top: innerHeight * 0.8, behavior: 'instant' })
          await new Promise((done) => setTimeout(done, 110))
        }
        return scrollY + innerHeight >= document.documentElement.scrollHeight - 1
      })
    let bottom = await scroll()
    let afterScroll = await activity.settle(page, false, false)
    const reachedEnd = () =>
      page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1)
    // A lazy section may extend a page after the first scroll. Allow one
    // bounded recovery. A true infinite feed must remain inconclusive.
    let extended = false
    if (bottom && !afterScroll.reason && !(await reachedEnd())) {
      extended = true
      bottom = await scroll()
      afterScroll = await activity.settle(page, false, false)
    }
    if (afterScroll.reason) reasons.add(afterScroll.reason)
    if (!bottom || !(await reachedEnd())) reasons.add('scroll-incomplete')
    const after = await read()
    if (after.images.some((i) => i.broken && i.src)) issues.push('broken local image')
    if (after.images.some((i) => i.broken && !i.src)) reasons.add('unresolved-image')
    const stable = !reasons.size
    if (offline.hosts.size) reasons.add('external-blocked')
    if (offline.interference.length) reasons.add('possible-external-error')
    return {
      before,
      after,
      screen,
      issues,
      blocked: [...offline.hosts],
      stable,
      readiness: { initial, afterScroll, extended },
      mocked: mock.summary,
      external: offline.summary,
      interference: offline.interference,
      reasons: [...reasons],
    }
  } finally {
    await context.close()
  }
}

type Sample = Awaited<ReturnType<typeof sample>>
type Metrics = {
  bytes: number
  imageBytes: number
  afterBytes: number
  lcp: number
  fcp: number
  cls: number
}
type PageReport = {
  route: string
  viewport: Viewport
  metrics: Metrics
  observed: boolean
  reliability: Reliability
  comparison?: ReturnType<typeof compareEvidence>
  reasons: string[]
  issues: string[]
  delta?: Metrics & { screenChanged: boolean; layoutChanged: boolean; addedPaths: string[] }
  impact?: ReturnType<typeof transferImpact>
  samples: Sample[]
}

function sampleMetrics(samples: Sample[]) {
  const runs = samples.length
  const median = (key: keyof Metrics) => {
    const values = samples
      .map((x) => (key === 'afterBytes' ? x.after.bytes : x.before[key]))
      .sort((a, b) => a - b)
    return (values[Math.floor(runs / 2)] + values[Math.floor((runs - 1) / 2)]) / 2
  }
  return {
    bytes: median('bytes'),
    imageBytes: median('imageBytes'),
    afterBytes: median('afterBytes'),
    lcp: median('lcp'),
    cls: median('cls'),
    fcp: median('fcp'),
  }
}
// Verify the report's claims against its per-run samples before using it
// as a baseline. An unreadable page should not discard the new measurements.
function baselinePage(
  candidate: PageReport | undefined,
  runs: number,
  route: string,
  viewport: Viewport,
  current: Metrics,
) {
  const valid =
    candidate?.observed === true &&
    candidate.route === route &&
    JSON.stringify(candidate.viewport) === JSON.stringify(viewport) &&
    Array.isArray(candidate.issues) &&
    !candidate.issues.length &&
    Object.keys(current).every((key) => {
      const v = candidate.metrics?.[key as keyof Metrics]
      return Number.isFinite(v) && v >= 0
    }) &&
    candidate.metrics.lcp > 0 &&
    Array.isArray(candidate.samples) &&
    candidate.samples.length === runs &&
    candidate.samples.every(
      (s) =>
        s?.stable === true &&
        Array.isArray(s.mocked) &&
        s.mocked.every(
          (m) =>
            m &&
            Number.isInteger(m.id) &&
            m.id >= 0 &&
            Number.isInteger(m.count) &&
            m.count > 0 &&
            m.status === 200,
        ) &&
        Array.isArray(s.interference) &&
        !s.interference.length &&
        Array.isArray(s.external) &&
        !s.external.length &&
        Array.isArray(s.reasons) &&
        !s.reasons.length &&
        Array.isArray(s.blocked) &&
        !s.blocked.length &&
        s.before?.lcp > 0 &&
        s.after &&
        [s.before.bytes, s.before.imageBytes, s.before.fcp, s.before.lcp, s.before.cls, s.after.bytes].every(
          (v) => Number.isFinite(v) && v >= 0,
        ) &&
        Array.isArray(s.issues) &&
        !s.issues.length,
    ) &&
    Array.isArray(candidate.samples[0].before.images) &&
    candidate.samples[0].before.images.every(
      (i) => i && Number.isFinite(i.width) && Number.isFinite(i.height) && Number.isFinite(i.top),
    ) &&
    Array.isArray(candidate.samples[0].after?.requests) &&
    candidate.samples[0].after.requests.every((r) => typeof r?.path === 'string')
  if (!valid) return
  if (unstableTransfer(reliability(candidate.samples, true))) return
  const measured = sampleMetrics(candidate.samples)
  if (
    Object.keys(measured).every((k) => measured[k as keyof Metrics] === candidate.metrics[k as keyof Metrics])
  )
    return candidate
}
// Resolve the nearest existing parent before recursive mkdir. A symlink
// can point inside the site even when the requested directory is new.
async function prepareReport(root: string, dest: string) {
  const outside = (path: string) => {
    if (inside(root, path)) throw Error('Reports must be outside the site')
  }
  let parent = resolve(dest)
  outside(parent)
  for (;;) {
    try {
      outside(await realpath(parent))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(parent) === parent) throw error
      parent = dirname(parent)
    }
  }
  await mkdir(dest, { recursive: true })
  outside(await realpath(dest))
}

export async function verify(
  directory: string,
  options: VerifyOptions = {},
  dest = resolve('.assettally'),
  build?: BuildSummary,
) {
  validateVerify(options)
  const root = await realpath(directory)
  if (!(await stat(root)).isDirectory()) throw Error('Verification requires a site directory')
  await prepareReport(root, dest)
  const base = !options.base || options.base === './' ? '/' : options.base.replace(/\/?$/, '/')
  const endpoints = options.paths ?? ['/']
  const viewports = options.viewports ?? [
    { width: 412, height: 823, dpr: 1.75 },
    { width: 1440, height: 900, dpr: 1 },
  ]
  const mocks = mockEnvironment(options.mocks)
  const runs = options.runs ?? 1
  const previous = options.baseline ? JSON.parse(await readFile(options.baseline, 'utf8')) : undefined
  const { chromium } = await import('playwright-core')
  const { server, origin } = await serve(root, base, !!options.spa)
  let browser: Browser | undefined
  try {
    browser = await chromium.launch({ executablePath: options.executablePath, chromiumSandbox: true })
    const environment = {
      browser: browser.version(),
      platform: process.platform,
      arch: process.arch,
      base,
      viewports,
      endpoints,
      spa: !!options.spa,
      readySelector: options.readySelector,
      network: 'local-gzip-v1',
      observation: 'activity-v2',
      quietMs: options.quietMs,
      simulation: options.mocks?.length ? mocks.fingerprint : undefined,
      mobile: { untilWidth: 600, downBytesSec: 500000, upBytesSec: 125000, latencyMs: 80, cpu: 4 },
    }
    const comparable =
      previous?.schema === 1 &&
      JSON.stringify(previous.environment) === JSON.stringify(environment) &&
      previous.status === 'passed' &&
      Number.isInteger(previous.runs) &&
      previous.runs >= 3 &&
      Array.isArray(previous.pages) &&
      previous.pages.length === endpoints.length * viewports.length &&
      runs >= 3
    let failed = false,
      incomplete = !!options.baseline && !comparable
    const pages: PageReport[] = []
    const screens = new Screens()
    for (const route of endpoints)
      for (const viewport of viewports) {
        // A previous report can share this destination. Capture its
        // verified thumbnail before the current run overwrites it.
        const index = pages.length
        const oldScreen =
          comparable && options.baseline
            ? await screens.get(dirname(options.baseline), index, previous.pages[index]?.samples?.[0]?.screen)
            : undefined
        const samples: Sample[] = []
        for (let i = 0; i < runs; i++)
          samples.push(
            await sample(
              browser,
              origin,
              base + route.slice(1),
              viewport,
              mocks,
              options.quietMs,
              i === 0 ? join(dest, 'viewport-' + pages.length + '.png') : undefined,
              options.readySelector,
            ),
          )
        const metrics = sampleMetrics(samples)
        const old = comparable
          ? baselinePage(previous.pages[pages.length], previous.runs, route, viewport, metrics)
          : undefined
        const complete = samples.every(
          (s) => s.stable && !s.blocked.length && s.before.lcp > 0 && !s.issues.length,
        )
        const quality = reliability(samples, complete)
        const reasons = [...new Set(samples.flatMap((s) => s.reasons))]
        if (quality.mixed) reasons.push('mock-usage-changed')
        else if (unstableTransfer(quality)) reasons.push('transfer-varies')
        const observed = complete && !unstableTransfer(quality)
        const sameMocks = !old || JSON.stringify(old.samples[0].mocked) === JSON.stringify(samples[0].mocked)
        if (!sameMocks) reasons.push('mock-baseline-mismatch')
        if (options.baseline && !old) reasons.push('baseline-mismatch')
        const issues = samples.flatMap((s) => s.issues)
        for (const [key, limit] of Object.entries(options.budgets ?? {}))
          if (metrics[key as keyof typeof metrics] > limit!) issues.push(key + ' budget exceeded')
        if (issues.length) failed = true
        if (!observed || !sameMocks || (options.baseline && !old)) incomplete = true
        const layout = (s: Sample) => JSON.stringify(s.before.images.map((i) => [i.width, i.height, i.top]))
        const previousPaths = new Set(old?.samples[0].after.requests.map((r) => r.path))
        const delta =
          old && sameMocks && observed && !issues.length
            ? {
                bytes: metrics.bytes - old.metrics.bytes,
                imageBytes: metrics.imageBytes - old.metrics.imageBytes,
                afterBytes: metrics.afterBytes - old.metrics.afterBytes,
                lcp: metrics.lcp - old.metrics.lcp,
                fcp: metrics.fcp - old.metrics.fcp,
                cls: metrics.cls - old.metrics.cls,
                layoutChanged: layout(samples[0]) !== layout(old.samples[0]),
                addedPaths: [
                  ...new Set(
                    samples[0].after.requests.map((r) => r.path).filter((p) => !previousPaths.has(p)),
                  ),
                ],
                screenChanged: samples[0].screen !== old.samples[0].screen,
              }
            : undefined
        const impact = old && delta ? transferImpact(old.metrics, metrics) : undefined
        const comparison = old && delta ? compareEvidence(reliability(old.samples, true), quality) : undefined
        screens.pages.push({
          before: delta ? oldScreen : undefined,
          after: await screens.get(dest, index, samples[0].screen),
        })
        pages.push({
          route,
          viewport,
          metrics,
          observed,
          reasons,
          issues,
          delta,
          impact,
          samples,
          reliability: quality,
          comparison,
        })
      }
    const status = failed ? 'failed' : incomplete ? 'inconclusive' : 'passed'
    const result = {
      schema: 1,
      environment,
      runs,
      status,
      scope: { interactions: 'untested', budgets: Object.keys(options.budgets ?? {}) },
      pages,
    }
    await replaceFile(join(dest, 'verify.json'), JSON.stringify(result, null, 2) + '\n')
    await writeHtml(dest, result, screens, build)
    return result
  } finally {
    server.close()
    server.closeAllConnections()
    await browser?.close()
  }
}

// Positive savings mean less traffic. Preserve signed deltas separately
// so regressions and metrics without a usable denominator remain visible.
type Transfer = { bytes: number; imageBytes: number; afterBytes: number }
export function transferImpact(before: Transfer, after: Transfer) {
  function saving(a: number, b: number) {
    return { savedBytes: a - b, savedPercent: a > 0 ? Number((((a - b) * 100) / a).toFixed(2)) : null }
  }
  return {
    initial: saving(before.bytes, after.bytes),
    images: saving(before.imageBytes, after.imageBytes),
    afterScroll: saving(before.afterBytes, after.afterBytes),
  }
}
export function verificationStatus(status: string) {
  return 'Load checks and configured budgets ' + status + ' · Interactions not tested'
}

export function verificationLines(result: Awaited<ReturnType<typeof verify>>) {
  function change(s: { savedBytes: number; savedPercent: number | null }) {
    return (
      (s.savedBytes < 0 ? 'up ' : s.savedBytes > 0 ? 'down ' : '') +
      Math.abs(s.savedBytes) +
      ' B' +
      (s.savedPercent === null ? '' : ' (' + Math.abs(s.savedPercent) + '%)')
    )
  }
  return result.pages.map(
    ({ route, viewport, metrics, delta, impact, reasons, issues, reliability: quality, comparison }) => {
      const label = route + ' ' + viewport.width + 'px @' + (viewport.dpr ?? 1) + 'x'
      const text =
        (result.environment?.simulation ? '[simulated] ' : '') +
        label +
        ' ' +
        metrics.bytes +
        ' B · LCP ' +
        metrics.lcp +
        ' ms · CLS ' +
        metrics.cls +
        (quality ? ' · ' + quality.level + ' (n=' + quality.runs + ')' : '')
      if (!delta || !impact) {
        const detail = [...new Set([...(issues ?? []), ...(reasons ?? [])])].slice(0, 5)
        return text + (detail.length ? ' · ' + detail.join(', ') : '') + ' · no comparable baseline'
      }
      const signed = (x: number) => (x > 0 ? '+' : '') + Number(x.toFixed(3))
      return (
        text +
        ' · initial ' +
        change(impact.initial) +
        ' · images ' +
        change(impact.images) +
        ' · after scroll ' +
        change(impact.afterScroll) +
        ' · ΔFCP ' +
        signed(delta.fcp) +
        ' ms · ΔLCP ' +
        signed(delta.lcp) +
        ' ms · ΔCLS ' +
        signed(delta.cls) +
        (comparison
          ? ' · FCP ' + comparison.fcp + ' · LCP ' + comparison.lcp + ' · CLS ' + comparison.cls
          : '') +
        (delta.layoutChanged ? ' · image layout changed' : '') +
        (delta.screenChanged ? ' · screenshot changed' : '')
      )
    },
  )
}
