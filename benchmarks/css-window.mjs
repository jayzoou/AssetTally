// Disposable experiments only, immediately after SidePages has emitted HTML.
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import postcss from 'postcss'
import { parse } from 'parse5'

const activate =
  'for(const l of document.querySelectorAll("link[data-at-delay]")){const a=()=>{l.removeAttribute("media");if(l.dataset.atDelay==="copy")l.previousElementSibling.remove()};if(l.sheet)a();else l.addEventListener("load",a,{once:true})}'
const file = 'assets/resume-' + createHash('sha256').update(activate).digest('hex').slice(0, 16) + '.js'
function classify(css, classes) {
  if (
    /@(?:font-face|import|charset|namespace|layer|keyframes|property|scope)|\b(?:url|src|image-set)\s*\(|<\/style|sourceMappingURL|\\/i.test(
      css,
    )
  )
    return
  const rules = postcss.parse(css)
  let active = false,
    invalid = false
  rules.walkAtRules((r) => {
    if (!['media', 'container', 'supports'].includes(r.name)) invalid = true
  })
  rules.walkRules((r) => {
    if (r.parent.type === 'rule') invalid = true
    // A missing class in the mandatory part of every selector rules out
    // initial matches. Do not use optional classes inside :not/:is etc.
    if (
      !r.selectors.every((q) => {
        if (/[\\'"]|\/\*/.test(q)) return false
        const plain = q
          .replace(/:has\((\.[\w-]+)(?:\[open\])?\)/g, ' $1')
          .split('(')[0]
          .split('[')[0]
        return [...plain.matchAll(/\.([\w-]+)/g)].some((m) => !classes.has(m[1]))
      })
    )
      active = true
  })
  if (!invalid) return { active, bytes: gzipSync(css).length }
}
export function schedule(html, read, variant) {
  const styles = [...html.matchAll(/<link rel="stylesheet" href="(\/assets\/[\w-]+\.css)">/g)]
  if (styles.length <= 6) return
  const classes = new Set(),
    queue = [parse(html)]
  for (const n of queue) {
    if (n.childNodes) queue.push(...n.childNodes)
    if (n.attrs)
      for (const a of n.attrs) if (a.name === 'class') for (const c of a.value.split(/\s+/)) classes.add(c)
  }
  const list = styles.flatMap(([tag, href]) => {
    const css = read(href)
    const cost = classify(css, classes)
    return cost ? [{ tag, href, css, ...cost }] : []
  })
  list.sort((a, b) => Number(a.active) - Number(b.active) || a.bytes - b.bytes)
  const keep = 6
  const selected = list.slice(0, styles.length - keep)
  if (selected.length < styles.length - keep) return
  let next = html
  const decisions = []
  for (const { tag, css, active, href } of selected) {
    const copy = active || variant === 'f'
    const inline = copy ? '<style data-at-copy>' + css + '</style>' : ''
    const delayed = tag.replace(
      '<link ',
      '<link media="print" data-at-delay="' + (copy ? 'copy' : 'none') + '" ',
    )
    next = next.replace(tag, () => inline + delayed)
    decisions.push({ href, copy })
  }
  let script = '<script defer src="/' + file + '"></script>'
  if (variant === 'j') script = '<script type="module">' + activate + '</script>'
  if (variant === 'k') script = '<script type="module" src="/' + file + '"></script>'
  if (variant === 'z') script = '<script>' + activate + '</script>'
  next = next.replace('</head>', () => script + '</head>')
  if (variant === 'z')
    next = next
      .replace(script, '')
      .replace('<script type="module" src=', () => script + '<script type="module" src=')
  return {
    html: next,
    decisions,
    extra: variant === 'j' || variant === 'z' ? null : { file, source: activate },
    delta: gzipSync(next).length - gzipSync(html).length,
  }
}
export const controller = { file, source: activate }
