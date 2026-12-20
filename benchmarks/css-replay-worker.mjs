// Loopback-only lab, always a new test context with no existing origin controller.
export function install(url) {
  if (location.hostname !== '127.0.0.1' || !navigator.serviceWorker) return
  navigator.serviceWorker
    .getRegistration()
    .then((r) => {
      if (!r) return navigator.serviceWorker.register(url)
    })
    .catch((e) => console.warn('Registration failed', e.name))
}
export function worker(plan) {
  if (self.location.hostname !== '127.0.0.1') return
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
  self.addEventListener('fetch', (event) => {
    const r = event.request,
      u = new URL(r.url)
    if (
      r.destination !== 'style' ||
      r.method !== 'GET' ||
      u.origin !== self.location.origin ||
      u.search ||
      !Object.hasOwn(plan.parts, u.pathname) ||
      r.headers.has('range') ||
      ['no-store', 'reload', 'no-cache'].includes(r.cache)
    )
      return
    event.respondWith(extract(u.pathname).catch(() => fetch(r)))
  })
  async function extract(key) {
    const source = await fetch(plan.url, {
      mode: 'same-origin',
      credentials: 'include',
      cache: 'only-if-cached',
      redirect: 'error',
    })
    if (
      source.status !== 200 ||
      !/^text\/css\b/.test(source.headers.get('Content-Type')) ||
      !/max-age=[1-9]/i.test(source.headers.get('Cache-Control'))
    )
      throw Error()
    const bytes = await source.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    if (Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') !== plan.digest)
      throw Error()
    const [start, end, suffix] = plan.parts[key]
    return new Response(new Blob([bytes.slice(start, end), suffix]), {
      headers: { 'Content-Type': 'text/css;charset=utf-8', 'Cache-Control': 'no-store', 'X-Replay': 'slice' },
    })
  }
}
