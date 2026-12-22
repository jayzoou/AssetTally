import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { once } from 'node:events'
const types = {
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.ico': 'image/x-icon',
}

export async function projectPage(browser, root, width, dpr, delay, open) {
  const log = [],
    issues = [],
    external = []
  const server = createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://localhost').pathname
      const file = resolve(root, '.' + (p === '/' ? '/index.html' : p))
      if (!file.startsWith(root + sep) || !types[extname(file)]) throw Error('invalid')
      const content = await readFile(file)
      const gzip = /\.(css|html|svg|js)$/.test(file)
      const buf = gzip ? gzipSync(content) : content
      if (delay) await delay(p, buf.length)
      res.writeHead(200, {
        'content-type': types[extname(file)],
        'cache-control': 'no-store',
        'content-length': buf.length,
        ...(gzip ? { 'content-encoding': 'gzip' } : {}),
      })
      log.push({ p, bytes: buf.length })
      res.end(buf)
    } catch (e) {
      res.writeHead(404)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const shutdown = () => {
    server.close()
    server.closeAllConnections()
  }
  let page, release
  try {
    if (open) ({ page, release } = await open(origin))
    else
      page = await browser.newPage({
        viewport: { width, height: 900 },
        deviceScaleFactor: dpr,
        serviceWorkers: 'block',
      })
    page.setDefaultTimeout(6000)
    page.on('response', (r) => {
      if (r.status() >= 400) issues.push([r.status(), r.url()])
    })
    page.on('pageerror', (e) => issues.push(e.message))
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url())
      if (u.origin === origin) return r.continue()
      external.push(u.host)
      return r.abort()
    })
  } catch (error) {
    try {
      await page?.close()
    } finally {
      shutdown()
      release?.()
    }
    throw error
  }
  return {
    log,
    issues,
    external,
    origin,
    page,
    close: async () => {
      try {
        await page.close()
      } finally {
        shutdown()
        release?.()
      }
    },
  }
}

// Compare every emitted raster, including unused density rungs. Run after
// timing both builds. Intended only for changes that preserve encoded assets.
export async function compareOutputs(root) {
  const { readdir } = await import('node:fs/promises')
  const { deepStrictEqual, ok } = await import('node:assert/strict')
  const files = async (dir) =>
    (await readdir(resolve(root, dir), { recursive: true }))
      .filter((f) => /\.(?:jpe?g|png|webp)$/i.test(f))
      .sort()
  const old = await files('old')
  deepStrictEqual(await files('candidate'), old)
  for (const file of old)
    ok(
      (await readFile(resolve(root, 'old', file))).equals(await readFile(resolve(root, 'candidate', file))),
      file,
    )
  return old.length
}
