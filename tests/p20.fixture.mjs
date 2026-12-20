import { createHash } from 'node:crypto'
import { startup } from './p18.fixture.mjs'
// Keep both the raw and compressed fixture size deterministic. Long distinct
// selectors prevent the minifier from folding the rules into a single block.
export function styleSample(count = 960) {
  let css = '#app {color:rgb(18,52,86)}'
  for (let i = 0; i < count; i++) {
    const key = createHash('sha256')
      .update('case-' + i)
      .digest('hex')
    css += '.x' + key.slice(0, 24) + '{color:#' + key.slice(24, 30) + '}'
  }
  return css
}
export async function entryStyle(f, kind) {
  const entry = await startup(f, kind)
  await f.put('delay.css', styleSample())
  return entry
}
