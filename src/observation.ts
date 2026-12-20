import { createHash } from 'node:crypto'
import type { ExternalMock } from './verify-options.js'
import type { Page, Request, Route } from 'playwright-core'

const responses = {
  json: ['application/json', 'fetch', 'xhr'],
  text: ['text/plain', 'fetch', 'xhr'],
  script: ['text/javascript', 'script'],
  css: ['text/css', 'stylesheet'],
  svg: ['image/svg+xml', 'image'],
}

// Mock only exact typed requests. Reports store an opaque environment identity,
// never fixture bodies, credentials, paths or query strings.
export function mockEnvironment(definitions: ExternalMock[] = []) {
  const mocks = new Map(definitions.map((m) => [(m.method ?? 'GET') + ' ' + new URL(m.url).href, { ...m }]))
  const keys = [...mocks.keys()].sort()
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify(
        keys.map((url) => {
          const m = mocks.get(url)!
          return [url, m.type, m.status ?? 200, m.delayMs ?? 0, m.body]
        }),
      ),
    )
    .digest('hex')
  return {
    fingerprint,
    session() {
      const used = new Map<
        number,
        { id: number; host: string; type: string; status: number; count: number }
      >()
      return {
        get summary() {
          return [...used.values()].sort((a, b) => a.id - b.id)
        },
        async respond(route: Route, url: URL, origin: string) {
          const req = route.request()
          const key = req.method() + ' ' + url.href
          const m = mocks.get(key)
          if (!m || !responses[m.type].slice(1).includes(req.resourceType())) return false
          const id = keys.indexOf(key)
          const status = m.status ?? 200
          const record = used.get(id) ?? { id, host: url.hostname, type: m.type, status, count: 0 }
          record.count++
          used.set(id, record)
          if (m.delayMs) await new Promise((resolve) => setTimeout(resolve, m.delayMs))
          await route.fulfill({
            status,
            headers: {
              'access-control-allow-origin': origin,
              'content-type': responses[m.type][0] + '; charset=utf-8',
            },
            body: m.body,
          })
          return true
        },
      }
    },
  }
}

type External = { host: string; type: string; count: number }
type Interference = { kind: 'fetch' | 'script'; host: string }

// Only record hostnames and kinds. The local runner intentionally denies
// outside traffic. Do not persist third-party paths, query strings or stacks.
export class OfflineRequests {
  readonly hosts = new Set<string>()
  readonly interference: Interference[] = []
  private counts = new Map<string, External>()
  private scripts = new Map<string, string>()
  private fetches: { at: number; host: string }[] = []
  constructor(private now = () => performance.now()) {}
  block(url: URL, type: string) {
    const host = url.hostname
    this.hosts.add(host)
    const id = host + ' ' + type
    const current = this.counts.get(id)
    if (current) current.count++
    else if (this.counts.size < 128) this.counts.set(id, { host, type, count: 1 })
    if (type === 'fetch') {
      this.fetches.push({ at: this.now(), host })
      if (this.fetches.length > 32) this.fetches.shift()
    }
    if (type === 'script' && this.scripts.size < 128) {
      const name = /^([a-z][\w-]{2,63})(?:\.bundle)?(?:\.min)?\.m?js$/i.exec(url.pathname.split('/').pop()!)
      if (name) this.scripts.set(name[1].toLowerCase(), host)
    }
  }
  get summary() {
    return [...this.counts.values()]
  }
  // Correlation is not proof of causality. Keep the run inconclusive, never
  // successful, and preserve independent exceptions, budgets and HTTP errors.
  matches(error: Error) {
    if (
      error.name === 'TypeError' &&
      error.message === 'Failed to fetch' &&
      this.fetches.length &&
      this.now() - this.fetches[this.fetches.length - 1].at <= 1000
    ) {
      this.interference.push({ kind: 'fetch', host: this.fetches.pop()!.host })
      return true
    }
    const symbol =
      error.name === 'ReferenceError' && /^([a-z][\w]{2,63}) is not defined$/i.exec(error.message)
    const host = symbol && this.scripts.get(symbol[1].toLowerCase())
    if (!host) return false
    this.interference.push({ kind: 'script', host })
    return true
  }
}

// Unlike the load-state event, these counters restart when a later fetch
// or a scroll-triggered image begins. Long-lived streams do not gate paint.
export class LocalActivity {
  private pending = new Set<Request>()
  private last = performance.now()
  constructor(
    page: Page,
    origin: string,
    issues: string[],
    private quietMs?: number,
  ) {
    page.on('request', (r) => {
      if (
        (!r.url().startsWith(origin + '/') && !r.url().startsWith('https://')) ||
        !['document', 'script', 'stylesheet', 'font', 'image', 'fetch', 'xhr'].includes(r.resourceType())
      )
        return
      this.pending.add(r)
      this.last = performance.now()
    })
    const finish = (r: Request) => {
      if (this.pending.delete(r)) this.last = performance.now()
    }
    page.on('requestfinished', finish)
    page.on('requestfailed', (r) => {
      if (
        this.pending.has(r) &&
        r.url().startsWith(origin + '/') &&
        r.failure()?.errorText !== 'net::ERR_ABORTED'
      )
        issues.push('local request failed: ' + new URL(r.url()).pathname)
      finish(r)
    })
  }
  async settle(page: Page, initial: boolean, explicit: boolean) {
    const start = performance.now()
    let change = start,
      signature = '',
      sawLoader = false
    for (;;) {
      const state = await page.evaluate(
        ({ initial, explicit }) => {
          const metrics = (
            window as Window & typeof globalThis & { __assetMetrics: { lcp: number; cls: number } }
          ).__assetMetrics
          const body = document.body
          const lcp = metrics?.lcp ?? 0
          let loading = false
          if (initial && !explicit && body) {
            // Check the visible covering element and its ancestors, not every
            // spinner in the document. Offscreen lazy widgets must not block LCP.
            const candidates = new Set<Element>()
            let node: Element | null = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
            for (; node; node = node.parentElement) candidates.add(node)
            // Pointer-transparent overlays are not part of hit testing.
            // Inspect a bounded number of additional likely indicators.
            const indicators = document.querySelectorAll(
              '[aria-busy="true"],[role="progressbar"],[id*="loader" i],[class*="loader" i],[class*="loading" i],[class*="splash" i],[class*="skeleton" i]',
            )
            for (let i = 0; i < Math.min(32, indicators.length); i++) {
              const e = indicators[i]
              if (candidates.has(e)) continue
              const style = getComputedStyle(e)
              if (style.pointerEvents === 'none' || e.getAttribute('aria-busy') === 'true') candidates.add(e)
            }
            for (const node of candidates) {
              const label = node.id + ' ' + (node.getAttribute('class') ?? '')
              if (
                node.getAttribute('aria-busy') !== 'true' &&
                node.getAttribute('role') !== 'progressbar' &&
                !/(?:^|[\s_-])(?:pre[-_]?loader|loading|loader|splash|skeleton)(?:$|[\s_-])/i.test(label)
              )
                continue
              // A permanent wrapper can still have a compound name such as
              // preloader-content-wrapper when the overlay itself is gone.
              const style = getComputedStyle(node)
              if (
                node.getAttribute('aria-busy') !== 'true' &&
                node.getAttribute('role') !== 'progressbar' &&
                !/(?:^|\s)(?:pre[-_]?loader|loading|loader|splash|skeleton)(?:$|\s)/i.test(label) &&
                !['fixed', 'absolute', 'sticky'].includes(style.position)
              )
                continue
              const r = node.getBoundingClientRect()
              if (
                Math.min(innerWidth, r.right) - Math.max(0, r.left) >= innerWidth * 0.6 &&
                Math.min(innerHeight, r.bottom) - Math.max(0, r.top) >= innerHeight * 0.5 &&
                node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
              ) {
                loading = true
                break
              }
            }
            if (!loading && body.childElementCount < 12)
              loading = /^(?:loading|please wait|加载中|正在加载)[\s.…!]*$/i.test(body.innerText.trim())
          }
          return {
            loading,
            lcp,
            cls: metrics?.cls ?? 0,
            children: body?.childElementCount,
            headline: document.querySelector('main h1,main h2,[role="main"] h1,h1')?.childElementCount,
            height: document.documentElement.scrollHeight,
            images: document.images.length,
            fonts: document.fonts.status,
            scripted: document.scripts.length > 0,
          }
        },
        { initial, explicit },
      )
      const now = performance.now()
      const next = JSON.stringify(state)
      if (signature !== next) {
        signature = next
        change = now
      }
      sawLoader ||= state.loading
      const reason = state.loading
        ? 'loader-visible'
        : initial && !state.lcp
          ? 'no-lcp'
          : this.pending.size
            ? 'pending-requests'
            : state.fonts === 'loading'
              ? 'pending-fonts'
              : undefined
      const elapsed = Math.round(now - start)
      const quiet = now - Math.max(change, this.last)
      if (
        !reason &&
        quiet >= (this.quietMs ?? (initial ? 500 : 350)) &&
        (!initial || explicit || !state.scripted || elapsed >= 1500)
      )
        return { waitMs: elapsed, sawLoader }
      if (
        elapsed >= 15000 ||
        (initial && !this.pending.size && !state.lcp && !state.loading && elapsed >= 5000)
      )
        return { waitMs: elapsed, sawLoader, reason: reason ?? 'unstable-layout' }
      await page.waitForTimeout(100)
    }
  }
}
