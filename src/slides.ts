import type { Node, Program } from '@babel/types'
import type MagicString from 'magic-string'
import type { Context, RecordLine } from './transform.js'
import type { Site } from './sources.js'
import type { Sheet } from './layout.js'
import { applies } from './gallery-layout.js'

type Edit = { start: number; end: number; target: string; on: boolean }
type Switch = { pos: string; list: string; active: string; edits: Edit[]; loop: boolean }
const marker = 'data-assettally-slide'
const word = '[a-zA-Z_$][\\w$]*'
const index = '[a-zA-Z_]\\w*(?:\\s*-\\s*1)?'
const activation = new RegExp(
  '^((' +
    word +
    ')\\[(' +
    index +
    ')\\])\\.(?:classList\\.add\\(["\']([\\w-]+)["\']\\)|style\\.display\\s*=\\s*["\']block["\'])$',
)
const token = (n: Node, source: string) => source.slice(n.start!, n.end!).trim().replace(/;$/, '')
const part = (n: Node, target: string, on: boolean): Edit => ({ start: n.start!, end: n.end!, target, on })

// Only the two visual writes move together. The app still computes its
// index, updates its controls and processes each click synchronously.
function pair(block: Extract<Node, { type: 'BlockStatement' }>, source: string): Switch | undefined {
  const statements = block.body
  for (let j = 1; j < statements.length; j++) {
    const on = statements[j]
    if (on.type !== 'ExpressionStatement' || on.end! - on.start! > 256) continue
    const add = activation.exec(token(on.expression, source))
    if (!add) continue
    const [, target, list, pos, active = ''] = add
    if (!/^[a-zA-Z_]\w*$/.test(list)) continue
    const prev = statements[j - 1]
    if (!active && prev.type === 'ForStatement' && prev.body.type === 'BlockStatement') {
      const first = prev.body.body[0]
      if (first?.type !== 'ExpressionStatement') continue
      const hide = new RegExp(
        '^(' + list + '\\[(' + word + ')\\])\\.style\\.display\\s*=\\s*["\']none["\']$',
      ).exec(token(first.expression, source))
      if (!hide || prev.body.body.length > 2) continue
      const second = prev.body.body[1]
      if (second && !/^[a-zA-Z_]\w*\[\w+\]\.classList\.remove\(["'][\w-]+["']\)$/.test(token(second, source)))
        continue
      const i = hide[2]
      if (
        token(prev, source).split('{')[0].replace(/\s/g, '') !==
        'for(let' + i + '=0;' + i + '<' + list + '.length;' + i + '++)'
      )
        continue
      return {
        pos,
        list,
        active,
        loop: true,
        edits: [part(first.expression, hide[1], false), part(on.expression, target, true)],
      }
    }
    if (!active) continue
    if (prev.type === 'ExpressionStatement' && prev.expression.type === 'CallExpression') {
      const cb = prev.expression.arguments[0]
      if (
        cb?.type === 'ArrowFunctionExpression' &&
        cb.params.length === 1 &&
        cb.params[0].type === 'Identifier' &&
        token(prev.expression.callee, source) === list + '.forEach'
      ) {
        const item = cb.params[0].name
        if (token(cb.body, source).replaceAll("'", '"') === item + '.classList.remove("' + active + '")')
          return {
            pos,
            list,
            active,
            loop: false,
            edits: [part(cb.body, item, false), part(on.expression, target, true)],
          }
      }
    }
    // Index-based circular navigation: remove, change the index, optionally
    // wrap it, and add. No calls or exits may intervene.
    if (statements.length !== j + 1 || (j !== 2 && j !== 3) || !/^[a-zA-Z_]\w*$/.test(add[3])) continue
    const off = statements[0]
    if (
      off.type !== 'ExpressionStatement' ||
      token(off.expression, source).replaceAll("'", '"') !== target + '.classList.remove("' + active + '")'
    )
      continue
    const move = token(statements[1], source)
    if (move !== pos + '++' && move !== pos + '--') continue
    if (j === 3) {
      const branch = token(prev, source).replace(/[\s;{}]/g, '')
      if (
        branch !== 'if(' + pos + '>' + list + '.length-1)' + pos + '=0' &&
        branch !== 'if(' + pos + '<0)' + pos + '=' + list + '.length-1'
      )
        continue
    }
    return {
      pos,
      list,
      active,
      loop: j === 3,
      edits: [part(off.expression, target, false), part(on.expression, target, true)],
    }
  }
}

// Some stacks hide the outgoing image instantly even though the incoming
// one fades up from zero. Keep its painted pixels behind the new image.
// Follow the browser's actual opacity transition, including interruptions
// and reduced motion. No extra nodes, captured timers or inline styles.
const backdrop = `
let __atClear
function __atBehind(img,previous){
 __atClear?.()
 const fade=img.getAnimations?.().find(a=>a.transitionProperty==="opacity")
 if(!fade)return
 previous.setAttribute("${marker}","out")
 const clear=()=>{
  if(__atClear!==clear)return
  previous.setAttribute("${marker}","")
  __atClear=undefined
 }
 __atClear=clear
 fade.finished.then(clear,clear)
}
`
function helper(rows: RecordLine[], active: string, loop: boolean, selector: string, hold: boolean) {
  const count = rows.length
  // A small second forward step buys a full request of head start on
  // rapid navigation. Keep at least one photo cold even for circular lists.
  const bytes = rows.map((row) => row.replacementBytes ?? row.originalBytes ?? 0)
  const ahead =
    count > (loop ? 4 : 3) &&
    bytes[2] > 0 &&
    bytes[2] <= Math.min(512 * 1024, bytes.reduce((a, b) => a + b, 0) * 0.15)
  // Keep the same img, srcset, CSS transition and application index.
  // Publish only the last selection, even when decodes settle out of order.
  return `
const __atSlides=globalThis.Array.from(globalThis.document.querySelectorAll("img[${marker}]"));
const __atNodes=__atSlides.map(img=>${active ? 'img' : 'img.parentElement'});
const __atList=globalThis.document.querySelectorAll(${JSON.stringify(selector === '*' ? 'img' : '.' + selector)});
const __atEnabled=__atSlides.length===${count} && __atList.length===${count} && __atNodes.every((el,i)=>el===__atList[i]) && __atSlides[0].decode && "loading" in __atSlides[0];
let __atCurrent=0,__atTicket=0;
${hold ? backdrop : ''}
function __atPaint(el,on){
 ${active ? 'el.classList.toggle(' + JSON.stringify(active) + ',on)' : 'el.style.display=on?"block":"none"'}
}
// A superseded selection may raise priority before the load fails.
// Track the retry separately so a later real selection can still recover.
const __atRetry=new globalThis.WeakSet(__atSlides)
function __atWarm(i){
 const img=__atSlides[i];
 if(!img||img.loading!=="lazy")return
 img.fetchPriority="low"
 img.loading="eager"
 img.decode().catch(()=>{})
}
function __atShow(el,on){
 const i=__atNodes.indexOf(el)
 if(!__atEnabled||i<0)return __atPaint(el,on)
 if(!on){if(i!==__atCurrent)__atPaint(el,false);return}
 const ticket=++__atTicket,old=__atCurrent,img=__atSlides[i]
 if(i===old){__atPaint(el,true);return}
 const requested=img.loading==="eager"
 if(img.fetchPriority==="low")img.fetchPriority="auto"
 img.loading="eager"
 const display=()=>{
   if(ticket!==__atTicket||!img.complete||!img.naturalWidth)return
   ${active ? 'globalThis.getComputedStyle(img).opacity' : ''}
   __atPaint(__atNodes[old],false)
   __atPaint(el,true)
   ${hold ? '__atBehind(img,__atSlides[old])' : ''}
   __atCurrent=i
   if(i===old+1)__atWarm(i+1)
   if(i===old-1)__atWarm(i-1)
 }
 // A viewport change can cancel decode while the replacement srcset
 // candidate is still loading. Wait for that source, never a stale frame.
 const settle=()=>{
   if(ticket!==__atTicket)return
   if(img.complete)display()
   else img.addEventListener("load",display,{once:true})
 }
 img.decode().then(settle,()=>{
   if(ticket!==__atTicket)return
   // Only retry on selection after a previous request. A cold jump
   // must not retry by itself. Preserve the original source candidates.
   if(requested&&img.complete&&!img.naturalWidth&&__atRetry.delete(img)){
     const src=img.getAttribute("src"),set=img.getAttribute("srcset")
     if(!src)return
     img.removeAttribute("src")
     if(set){
       img.removeAttribute("srcset")
       img.setAttribute("srcset",set)
     }
     img.setAttribute("src",src)
     img.decode().then(settle,settle)
   }else settle()
 })
}
if(!__atEnabled){
 for(const img of __atSlides)img.removeAttribute("loading")
}else if(__atSlides[0].getClientRects().length){
 __atWarm(1)
 ${loop ? '__atWarm(__atSlides.length-1)' : ''}
 ${ahead ? 'if(!globalThis.navigator.connection?.saveData)__atWarm(2)' : ''}
}
`
}

export class SlidePlan {
  private lists = new Map<string, string>()
  private switches: Switch[] = []
  private sites: Site[] = []
  private selected?: Switch
  private rows: RecordLine[] = []
  private installed = false
  private hold = false
  private program?: Program
  private selector = ''
  private code?: string
  collect(node: Node, source: string) {
    if (node.type === 'Program') this.program = node
    if (
      node.type === 'VariableDeclarator' &&
      node.id.type === 'Identifier' &&
      node.init &&
      node.init.end! - node.init.start! < 256
    ) {
      const init = token(node.init, source)
      const sel =
        /^document\.querySelectorAll\(["']\.([\w-]+)["']\)$/.exec(init)?.[1] ??
        (init === 'Array.from(document.images)' ? '*' : undefined)
      if (sel) this.lists.set(node.id.name, this.lists.has(node.id.name) ? '' : sel)
    }
    if (node.type === 'BlockStatement') {
      const hit = pair(node, source)
      if (hit) {
        this.switches.push(hit)
        this.code = source
      }
    }
  }
  prepare(ctx: Context, sites: Site[], sheets: Sheet[]) {
    const hit = this.switches[0],
      code = this.code
    if (
      !hit ||
      !code ||
      !ctx.options.deferSections ||
      !ctx.options.inlineCss ||
      !ctx.config.build.copyPublicDir ||
      ctx.critical.managed ||
      ctx.critical.styleManaged ||
      !sheets.length ||
      /__at|\b(?:import|export|IntersectionObserver|ResizeObserver)\b|\.hidden\b|\b(?:naturalWidth|naturalHeight|complete|decode|onload|MutationObserver|transition(?:end|start|run|cancel)|animation(?:start|end|cancel)|currentSrc|fetchPriority)\b/.test(
        code,
      )
    )
      return
    const selector = this.lists.get(hit.list)
    if (
      /\.addEventListener\(\s*["'](?:load|error)["']|\bgetComputedStyle\s*\(|\.getBoundingClientRect\(|\.offset(?:Width|Height)|\.client(?:Width|Height)/.test(
        code,
      )
    )
      return
    if (
      !selector ||
      this.switches.some((h) => h.list !== hit.list || h.active !== hit.active || h.pos !== hit.pos)
    )
      return
    const pos = hit.pos.split(/\s*-/)[0]
    const init = hit.pos.includes('-') ? '1' : '0'
    const body = this.program?.body
    if (
      !body ||
      !body.some(
        (s) =>
          s.type === 'VariableDeclaration' &&
          s.kind !== 'const' &&
          s.declarations.some(
            (d) =>
              d.id.type === 'Identifier' &&
              d.id.name === pos &&
              d.init?.type === 'NumericLiteral' &&
              d.init.value === Number(init),
          ),
      )
    )
      return
    // When markup does not carry the initial selection, require a direct
    // startup call to the same renderer. A click-only list can be a grid.
    if (!hit.active || init === '1') {
      const owner = body.find(
        (s) =>
          s.type === 'FunctionDeclaration' &&
          s.body.start! < hit.edits[0].start &&
          s.body.end! > hit.edits[1].end,
      )
      if (owner?.type !== 'FunctionDeclaration' || !owner.id || owner.async || owner.generator) return
      const name = owner.id.name
      if (
        !body.some(
          (s) =>
            s.type === 'ExpressionStatement' &&
            s.expression.type === 'CallExpression' &&
            s.expression.callee.type === 'Identifier' &&
            s.expression.callee.name === name &&
            (s.expression.arguments.length === 0 ||
              (s.expression.arguments.length === 1 && token(s.expression.arguments[0], code) === pos)),
        )
      )
        return
    }
    if (!hit.active && (init !== '0' || selector === '*')) return
    if (!/^(?:\*|[a-zA-Z_][\w-]*)$/.test(selector) || selector === hit.active) return
    // Any read of the selected slide (including another selector or an
    // alias of the list) can observe the old frame during a pending decode.
    if (
      /\b(?:getElementsByClassName|querySelector(?:All)?)\s*\(\s*["'][^"']*\[(?:loading|fetchpriority|hidden|style|class)\b/i.test(
        code,
      )
    )
      return
    if (hit.active) {
      if (
        /\b(?:getElementsByClassName|className)\b|\.classList\s*(?:\.\s*(?:contains|item|value|length)\b|\[)|\.getAttribute\(\s*["']class["']/i.test(
          code,
        )
      )
        return
      if (new RegExp(`\\.classList\\.toggle\\(\\s*["']${hit.active}["']`).test(code)) return
    } else {
      // Only the recognized hide/show pair may touch display. Other
      // aliases can observe or overwrite the state before decode finishes.
      if (
        (code.match(/\.style\s*\.\s*display\b/g)?.length ?? 0) !== this.switches.length * 2 ||
        /\.getAttribute\(\s*["']style["']|\.style\s*\[/.test(code)
      )
        return
    }
    if (hit.active && new RegExp('\\.' + hit.active + '(?![\\w-])').test(code)) return
    const each = code.match(new RegExp('\\b' + hit.list + '\\.forEach', 'g'))?.length ?? 0
    if (each !== (init === '1' ? 1 : 0)) return
    if (new RegExp('\\b' + hit.list + '\\b(?!\\s*(?:=|\\[|\\.(?:length|forEach)\\b))').test(code)) return
    this.selector = selector
    const has = (s: Site, key: string) =>
      (hit.active ? s.frame : s.frame?.parent)?.item.attrs
        .find((a) => a.name === 'class')
        ?.value?.split(/\s+/)
        .includes(key)
    const imgs = sites.filter((s) => s.syntax === 'html' && (selector === '*' || has(s, selector)))
    if (
      imgs.length < 4 ||
      imgs.length > 16 ||
      imgs.some(
        (s) =>
          !s.frame ||
          s.protected ||
          s.conditional ||
          s.managedLoading ||
          s.attrs.some((a) =>
            /^(?:loading|decoding|hidden|fetchpriority|sizes|srcset|style|data-.*|no-.*|on.*|crossorigin|referrerpolicy|usemap|integrity)$/i.test(
              a.name,
            ),
          ),
      )
    )
      return
    const parent = (s: Site) => (hit.active ? s.frame!.parent : s.frame!.parent?.parent)
    const root = parent(imgs[0])
    if (
      !root ||
      imgs.some(
        (s) =>
          parent(s) !== root ||
          (!hit.active &&
            (s.frame?.parent?.children.length !== 1 ||
              s.frame.parent.item.attrs.some((a) => !/^(?:id|class)$/.test(a.name)))),
      )
    )
      return
    if (root.item.attrs.some((a) => a.name === 'hidden' || (a.name === 'role' && a.value === 'dialog')))
      return
    if (hit.active) {
      const rules = sheets.flatMap((s) => s.geometry ?? [])
      const relevant = (sel: string) => imgs.every((s) => applies(s.frame!, sel))
      const active = (sel: string) => {
        const base = sel.slice(0, -hit.active.length - 1)
        return relevant(!base || /\s$/.test(base) ? base + '*' : base)
      }
      if (
        !rules.some(
          (r) =>
            !r.media && relevant(r.selector) && r.props.opacity === '0' && r.props.position === 'absolute',
        ) ||
        !rules.some(
          (r) =>
            !r.media &&
            r.selector.endsWith('.' + hit.active) &&
            active(r.selector) &&
            r.props.opacity === '1',
        ) ||
        imgs.slice(1).some((s) => has(s, hit.active)) ||
        rules.some(
          (r) =>
            r.props.opacity &&
            r.props.opacity !== '0' &&
            imgs.slice(1).some((s) => applies(s.frame!, r.selector) !== false),
        )
      )
        return
      if (!has(imgs[0], hit.active) && init !== '1') return
      this.hold =
        rules.some((r) => !r.media && r.props.position === 'relative' && applies(root, r.selector)) &&
        rules.some(
          (r) =>
            !r.media &&
            r.props.visibility === 'hidden' &&
            r.props.position === 'absolute' &&
            relevant(r.selector),
        ) &&
        rules.some(
          (r) =>
            !r.media &&
            r.props.visibility === 'visible' &&
            r.props.position === 'relative' &&
            r.selector.endsWith('.' + hit.active) &&
            active(r.selector),
        )
    }
    // Other accesses can depend on the immediate visual state.
    const edits = this.switches.flatMap((h) => h.edits)
    for (const ref of code.matchAll(new RegExp('\\b' + hit.list + '\\s*\\[', 'g')))
      if (!edits.some((e) => e.start === ref.index)) return
    this.selected = { ...hit, edits }
    this.sites = imgs
  }
  register(rows: Map<Site, RecordLine>, edits: () => MagicString) {
    if (!this.selected) return
    const all = this.sites.map((s) => rows.get(s))
    if (
      all.some(
        (r, i) =>
          !r?.public ||
          r.ignore ||
          r.protection?.some((reason) => reason !== 'src-read') ||
          (i > 0 && r.priority) ||
          !r.methods?.includes('responsive') ||
          r.deferred ||
          (!['optimized', 'small', 'no-benefit'].includes(r.status) &&
            !(r.status === 'unsupported' && r.dimensions && /\.jpe?g$/i.test(r.asset ?? ''))),
      )
    )
      return
    this.rows = all as RecordLine[]
    this.sites.forEach((site, i) => {
      edits().appendLeft(
        site.attrs.find((a) => a.name === 'src')!.start,
        marker + ' ' + (i ? 'loading="lazy" ' : ''),
      )
      if (i) this.rows[i].deferredSlide = true
    })
  }
  patch(code: string, edits: MagicString) {
    if (this.code !== code || !this.selected || !this.rows.length) return
    for (const op of this.selected.edits)
      edits.overwrite(op.start, op.end, '__atShow(' + op.target + ',' + op.on + ')')
    edits.prepend(helper(this.rows, this.selected.active, this.selected.loop, this.selector, this.hold))
    this.installed = true
  }
  // Native lazy loading alone still fetches overlapping opacity-zero
  // slides before a slow module runs. Only hide deferred nodes while
  // scripting is enabled. Eager promotion also restores the original CSS.
  get style() {
    const previous = 'img[' + marker + '="out"]'
    const layer = this.hold
      ? '@supports selector(:has(*)){:has(>' +
        previous +
        '){isolation:isolate}' +
        previous +
        '{visibility:visible!important;top:0;left:0;pointer-events:none;z-index:-1}}'
      : ''
    return (
      '<style media="(scripting: enabled)">img[' +
      marker +
      '][loading="lazy"]{display:none}' +
      layer +
      '</style>'
    )
  }
  get active() {
    return !!this.rows.length
  }
  rollback(chunks: string[]) {
    if (!this.active || (this.installed && chunks.some((s) => s.includes(marker)))) return
    for (const row of this.rows) row.deferredSlide = undefined
    return marker
  }
}
