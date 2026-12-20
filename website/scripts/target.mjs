import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { serve } from './server.mjs'

export const live = process.argv.includes('--live')
const production = 'https://jayzoou.github.io/AssetTally/'

export async function target() {
  if (!live) return serve()
  const sha = process.env.GITHUB_SHA
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
  const url = new URL(production)
  if (sha) url.searchParams.set('verify', sha)
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
      assert.equal(response.status, 200)
      const html = await response.text()
      assert(html.includes('https://www.npmjs.com/package/assettally/v/' + version), 'Unexpected release')
      if (sha)
        assert(html.includes('<meta name="site-revision" content="' + sha + '">'), 'Waiting for ' + sha)
      break
    } catch (err) {
      if (attempt >= (sha ? 24 : 2)) throw err
      console.warn('Waiting for GitHub Pages:', err.message)
      await wait(10000)
    }
  }
  console.log('Testing', production, sha || '')
  return { url: production, close() {} }
}
