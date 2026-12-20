// Disposable lab fixture. Do not use when a blocked bootstrap must leave every rule active.
import { mkdirSync, cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const root = resolve(process.argv[2])
const out = join(root, 'atomic')
mkdirSync(out)
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'))
const pages = json('pilot/cost.json')
const script = `const links=[...document.querySelectorAll("link[data-at-delay]")]
const ready=link=>new Promise(resolve=>{
  if(link.sheet)return resolve()
  link.addEventListener("load",resolve,{once:true})
  link.addEventListener("error",resolve,{once:true})
})
Promise.all(links.map(ready)).then(()=>{
  for(const link of links)link.removeAttribute("media")
  if(links.every(link=>link.sheet))for(const style of document.querySelectorAll("style[data-at-copy]"))style.remove()
})`
const fileName = 'assets/activate-' + createHash('sha256').update(script).digest('hex').slice(0, 16) + '.js'
const log = []
for (const group of 'acgm') {
  const dir = join(out, group, 'dist')
  mkdirSync(join(out, group))
  cpSync(join(root, 'site/dist'), dir, { recursive: true })
  if (group !== 'a') writeFileSync(join(dir, fileName), script)
  for (const [i, { route, choice }] of pages.entries()) {
    const file = join(dir, route, 'index.html')
    const html = readFileSync(file, 'utf8')
    let next = html,
      originals = ''
    if (group !== 'a' && choice !== 'unchanged') {
      const links = json((group === 'g' ? 'guarded' : choice) + '/ranges-' + i + '.json')
      for (const [j, { href, critical }] of links.entries()) {
        const tag = '<link rel="stylesheet" href="' + href + '">'
        assert.ok(html.includes(tag))
        if (group === 'm' && j === 0) continue
        const inline = critical ? '<style data-at-copy>' + critical + '</style>' : ''
        next = next.replace(tag, () => inline + tag.replace('<link ', '<link media="print" data-at-delay '))
        originals += tag
      }
      next = next.replace(
        '</head>',
        () => '<noscript>' + originals + '</noscript><script defer src="/' + fileName + '"></script></head>',
      )
    }
    assert.equal(next.slice(next.indexOf('<body>')), html.slice(html.indexOf('<body>')))
    writeFileSync(file, next)
    log.push({ group, route, gzipDelta: gzipSync(next).length - gzipSync(html).length })
  }
}
writeFileSync(join(out, 'cost.json'), JSON.stringify(log, null, 2))
