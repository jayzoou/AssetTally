import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

// The component API handles titles and descriptions. Document language
// and the alternate URL pairs belong to the website build, outside hydration.
const site = JSON.parse(readFileSync('dist/sidepages.json', 'utf8'))
const root = new URL(site.base, process.env.SITE_ORIGIN || 'https://jayzoou.github.io')
const url = (path) => new URL(path.slice(1), root).href
const font = readdirSync('dist/assets').find((f) => f.endsWith('.woff2'))
assert(font)
const preload =
  '<link rel="preload" as="font" type="font/woff2" crossorigin href="' + site.base + 'assets/' + font + '">'
const revision = process.env.GITHUB_SHA
if (revision) assert.match(revision, /^[0-9a-f]{40}$/)
const marker = revision ? '<meta name="site-revision" content="' + revision + '">' : ''
// Only index public document URLs, excluding the 404.
const entries = Object.keys(site.pages)
  .sort()
  .map((path) => '<url><loc>' + url(path) + '</loc></url>')
writeFileSync(
  'dist/sitemap.xml',
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n'),
)
for (const [path, file] of Object.entries(site.pages)) {
  const zh = path.startsWith('/zh/')
  const en = zh ? path.slice(3) : path
  const cn = '/zh' + en
  assert.ok(site.pages[en] && site.pages[cn], 'Missing translation for ' + path)
  const tags = [
    '<link rel="canonical" href="' + url(path) + '">',
    ...[
      ['en', en],
      ['zh-CN', cn],
      ['x-default', en],
    ].map(([lang, route]) => '<link rel="alternate" hreflang="' + lang + '" href="' + url(route) + '">'),
  ].join('')
  const html = readFileSync('dist/' + file, 'utf8')
  assert.ok(html.includes('<html>') && html.includes('</head>'))
  writeFileSync(
    'dist/' + file,
    html
      .replace('<html>', '<html lang="' + (zh ? 'zh-CN' : 'en') + '">')
      .replace('</head>', marker + tags + preload + '</head>'),
  )
}
const error = 'dist/' + site.notFound
writeFileSync(
  error,
  readFileSync(error, 'utf8')
    .replace('<html>', '<html lang="en">')
    .replace('</head>', '<meta name="robots" content="noindex"></head>'),
)
console.log('Localized', Object.keys(site.pages).length, 'pages')
