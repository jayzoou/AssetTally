import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'
import { gzipSync } from 'node:zlib'
import { once } from 'node:events'

// Exercise directory indexes and a real 404, without Vite fallback rewrites.
export async function serve() {
  const files = new Set(readdirSync('dist', { recursive: true }))
  const base = JSON.parse(readFileSync('dist/sidepages.json')).base
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.woff2': 'font/woff2',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.xml': 'application/xml',
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')
    const file = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null
    if (file && files.has(file + '/index.html')) {
      response.writeHead(301, { location: url.pathname + '/' + url.search }).end()
      return
    }
    let key = file === null ? null : !file || file.endsWith('/') ? file + 'index.html' : file
    const found = files.has(key) && extname(key) in types
    if (!found) key = '404.html'
    const type = extname(key)
    const compress = type !== '.woff2' && request.headers['accept-encoding']?.includes('gzip')
    const raw = readFileSync('dist/' + key)
    const bytes = compress ? gzipSync(raw) : raw
    response.writeHead(found ? 200 : 404, {
      'Content-Type': types[type],
      'Content-Length': bytes.length,
      ...(compress ? { 'Content-Encoding': 'gzip' } : {}),
    })
    // Exercise a committed navigation with the screenshot payload still in flight.
    if (key === 'hoobank.html' && request.method === 'GET') {
      response.write(bytes.subarray(0, 4096))
      setTimeout(() => response.end(bytes.subarray(4096)), 150)
      return
    }
    response.end(request.method === 'HEAD' ? undefined : bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + base,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
