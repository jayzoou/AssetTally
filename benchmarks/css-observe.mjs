// Can a progressive enhancement leave ordinary links working if an inline bootstrap is blocked?
import { mkdirSync, cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2]),
  out = join(root, 'observe')
mkdirSync(out)
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'))
const pages = json('pilot/cost.json')
const log = []
for (const group of 'ao') {
  const dir = join(out, group, 'dist')
  mkdirSync(join(out, group))
  cpSync(join(root, 'site/dist'), dir, { recursive: true })
  for (const [i, { route }] of pages.entries()) {
    const file = join(dir, route, 'index.html')
    const html = readFileSync(file, 'utf8')
    let next = html
    if (group === 'o') {
      const links = json('guarded/ranges-' + i + '.json')
      const tags = links.map((l) => '<link rel="stylesheet" href="' + l.href + '">').join('')
      assert.ok(html.includes(tags))
      const css = links.map((l) => l.critical).join('\n')
      assert.doesNotMatch(css, /<\/style/i)
      // Start with a dormant copy and real stylesheet links. A rejected script
      // leaves all links untouched. Activate only when the style itself was accepted.
      const code = `(()=>{
const css=document.currentScript.previousElementSibling
if(!css.sheet)return
const links=[]
const observer=new MutationObserver(records=>{
for(const record of records)for(const el of record.addedNodes){
  if(el.tagName!=="LINK"||el.rel!=="stylesheet")continue
  links.push(el)
  css.removeAttribute("media")
  el.media="print"
  if(links.length===${links.length}){
    observer.disconnect()
    const ready=l=>new Promise(resolve=>{
      if(l.sheet)return resolve()
      l.addEventListener("load",resolve,{once:true})
      l.addEventListener("error",resolve,{once:true})
    })
    Promise.all(links.map(ready)).then(()=>{
      for(const l of links)l.removeAttribute("media")
      css.remove()
    })
    return
  }
}
})
observer.observe(document.head,{childList:true})
})()`
      next = html.replace(
        tags,
        () => '<style data-at-copy media="not all">' + css + '</style><script>' + code + '</script>' + tags,
      )
    }
    assert.equal(next.slice(next.indexOf('<body>')), html.slice(html.indexOf('<body>')))
    writeFileSync(file, next)
    log.push({ group, route, gzipDelta: gzipSync(next).length - gzipSync(html).length })
  }
}
writeFileSync(join(out, 'cost.json'), JSON.stringify(log, null, 2))
