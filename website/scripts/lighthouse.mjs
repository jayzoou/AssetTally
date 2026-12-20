import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { target } from './target.mjs'
import assert from 'node:assert/strict'
import lighthouse from 'lighthouse'

const site = await target()
const paths = process.argv.slice(2).filter((p) => p !== '--live')
const profile = mkdtempSync(join(tmpdir(), 'assettally-lh-'))
const chrome = spawn(
  chromium.executablePath(),
  [
    '--headless',
    '--no-first-run',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)
const done = once(chrome, 'exit')
let ok = true
try {
  const port = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Chrome start timeout')), 15000)
    chrome.stderr.on('data', (chunk) => {
      const value = chunk.toString().match(/DevTools listening on ws:\/\/127.0.0.1:(\d+)/)
      if (value) {
        clearTimeout(t)
        resolve(Number(value[1]))
      }
    })
  })
  for (const path of paths.length
    ? paths
    : ['', 'zh/', 'docs/', 'zh/benchmarks/', 'reports/hoobank/', 'zh/reports/hoobank/']) {
    const { lhr } = await lighthouse(site.url + path, {
      port,
      onlyCategories: ['performance', 'accessibility', 'seo'],
      logLevel: 'error',
      output: 'json',
    })
    const scores = Object.fromEntries(
      Object.entries(lhr.categories).map(([k, v]) => [k, Math.round(v.score * 100)]),
    )
    const lcp = lhr.audits['largest-contentful-paint'].numericValue,
      cls = lhr.audits['cumulative-layout-shift'].numericValue
    console.log(JSON.stringify({ path, lighthouse: lhr.lighthouseVersion, ...scores, lcp, cls }))
    for (const audit of Object.values(lhr.audits))
      if (audit.score === 0 && audit.scoreDisplayMode === 'binary') {
        console.log(
          audit.id,
          audit.details?.items?.slice(0, 4).map((i) => i.node?.snippet || i.explanation || i.url),
        )
      }
    if (lcp > 2500 || cls > 0.1 || Object.values(scores).some((s) => s < 95)) ok = false
  }
  assert.ok(ok, 'Lighthouse budget failed')
} finally {
  site.close()
  chrome.kill('SIGTERM')
  await done
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
