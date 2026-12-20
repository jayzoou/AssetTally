// Opt-in lab fixture, copied into an isolated Vite project by css-pilot.mjs.
// It may consume only a plan checked against the exact same site build.
import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

type Page = {
  html: string
  styles: { href: string; hash: string; critical: string }[]
}
const digest = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')
export default function cssPilot(): Plugin {
  return {
    name: 'css-coverage-experiment',
    enforce: 'post',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (this.environment.name !== 'client') return
        const plan: Record<string, Page> = JSON.parse(readFileSync('css-plan.json', 'utf8'))
        for (const [file, page] of Object.entries(plan)) {
          const output = bundle[file]
          if (output?.type !== 'asset' || !file.endsWith('index.html'))
            throw Error('Missing planned HTML ' + file)
          const html = Buffer.from(output.source).toString()
          const boundary = html.indexOf('</head>')
          const head = html.slice(0, boundary)
          const body = html.slice(boundary)
          const bare = head.replace(/<link rel="modulepreload" crossorigin href="[^"]+">/g, '') + body
          if (
            digest(bare) !== page.html ||
            !body.includes('<div id="sidepages-root">') ||
            !body.includes('</div><script type="application/json">')
          )
            throw Error('Stale plan ' + file)
          let next = head,
            links = ''
          for (const { href, hash, critical } of page.styles) {
            const asset = bundle[href.slice(1)]
            const tag = '<link rel="stylesheet" href="' + href + '">'
            if (
              !/^\/assets\/[\w-]+\.css$/.test(href) ||
              asset?.type !== 'asset' ||
              digest(asset.source) !== hash ||
              !head.includes(tag) ||
              /<\/style|@import|@charset/i.test(critical)
            )
              throw Error('Stale CSS ' + href)
            next = next.replace(tag, () => (critical ? '<style data-at-copy>' + critical + '</style>' : ''))
            links += tag
          }
          const marker = '<script type="module" src='
          if (body.split(marker).length !== 2 || !head.includes(links))
            throw Error('Unexpected page structure')
          output.source = next + body.replace(marker, () => links + marker)
        }
      },
    },
  }
}
