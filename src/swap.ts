import type { Node } from '@babel/types'
import type MagicString from 'magic-string'
import type { Rollup } from 'vite'
import { dirname, relative } from 'node:path'
import { slash, type Context, type RecordLine } from './transform.js'
import { Gallery, type Choice } from './gallery.js'
import { SlidePlan } from './slides.js'

// Rewrite direct writes in the document's own module. Evaluate the receiver
// and the RHS once, in source order, and preserve the expression result.
type Write = {
  selectors: string[]
  start: number
  end: number
  receiver: string
  value: string
  candidates: ReturnType<Gallery['read']>
  attribute: boolean
}
const marker = 'data-assettally-swap'
function runtime(tables: string[]) {
  const lookup = tables.length ? `const __atSwapTables=[${tables.join(',')}];` : ''
  return `
${lookup}
const __atSwapState=new globalThis.WeakMap();
for(const img of globalThis.document.querySelectorAll("img[${marker}]")){
 const set=img.getAttribute("srcset")
 __atSwapState.set(img,{url:img.src,set,active:set,sizes:img.getAttribute("sizes")${tables.length ? ',table:__atSwapTables[img.getAttribute("' + marker + '")]' : ''}})
}
function __atSwap(img,value,attr){
 let state=__atSwapState.get(img)
 if(state && img.getAttribute("srcset")!==state.active){
   __atSwapState.delete(img)
   state=null
 }
 let next
 if(state && typeof value==="string"){
   let url
   try{url=new globalThis.URL(value,img.baseURI)}catch{}
   if(url && url.href===state.url)next=state.set
   ${tables.length ? 'else if(url && state.table && url.href===globalThis.location.origin+url.pathname)next=state.table[1][url.pathname]' : ''}
   if(next && next!==state.active){
     const sizes=state.sizes${tables.length ? '||state.table?.[0]' : ''}
     if(sizes&&!img.hasAttribute("sizes"))img.sizes=sizes
     img.srcset=next
     state.active=next
   }
 }
 const result=attr?img.setAttribute("src",value):(img.src=value)
 if(state && state.active && !next && (img.src!==state.url||state.active!==state.set)){
   img.removeAttribute("srcset")
   if(img.sizes===(state.sizes${tables.length ? '||state.table?.[0]' : ''}))img.removeAttribute("sizes")
   state.active=null
 }
 return result
}
`
}
export class SwapPlan {
  private readonly stack = new SlidePlan()
  get slides() {
    if (!this.unsafe) return this.stack
  }
  readonly gallery = new Gallery()
  private tables: string[] = []
  private files = new Map<string, string>()
  private source?: string
  private writes: Write[] = []
  private selected = new Set<Write>()
  private rows: RecordLine[] = []
  private unsafe = false
  private installed = false
  constructor(readonly entry: string) {}

  invalidate() {
    this.unsafe = true
  }

  inspect(file: string, source: string) {
    if (/srcset/i.test(source) || (file === this.entry && /__atSwap|\bglobalThis\b|^#!/.test(source)))
      this.unsafe = true
  }

  observe(file: string, source: string, node: Node, receiver: Node, selectors: string[]) {
    if (this.unsafe || file !== this.entry || !selectors.length) {
      this.unsafe = true
      return
    }
    const attribute = node.type === 'CallExpression'
    const value =
      attribute && node.arguments.length === 2
        ? node.arguments[1]
        : node.type === 'AssignmentExpression' && node.operator === '='
          ? node.right
          : undefined
    if (
      !value ||
      value.type === 'SpreadElement' ||
      node.start == null ||
      node.end == null ||
      receiver.start == null ||
      receiver.end == null ||
      value.start == null ||
      value.end == null ||
      source.slice(node.start, node.end).includes('?.') ||
      (this.writes.at(-1)?.end ?? 0) > node.start
    ) {
      this.unsafe = true
      return
    }
    this.source = source
    this.writes.push({
      selectors,
      candidates: this.gallery.read(value),
      start: node.start,
      end: node.end,
      receiver: source.slice(receiver.start, receiver.end),
      value: source.slice(value.start, value.end),
      attribute,
    })
  }

  match(selectors: string[]) {
    if (this.unsafe || !selectors.length) return
    const writes = this.writes.filter((w) => w.selectors.some((s) => selectors.includes(s)))
    if (!writes.length) return
    return {
      sources: writes.map((w) => w.candidates),
      register: (row: RecordLine, sizes: string, choices: Choice[]) => {
        for (const write of writes) this.selected.add(write)
        this.rows.push(row)
        row.swap = 'responsive'
        if (!choices.length) return marker + ' '
        const ref = (path: string) => {
          const name = this.files.get(path) ?? '__atSwapFile' + this.files.size
          this.files.set(path, name)
          return name
        }
        const table = choices.map((choice) => {
          const parts = choice.variants.map((file) => ref(file.path) + '+" ' + file.width + 'w, "')
          parts.push(
            (choice.full ? ref(choice.full) : JSON.stringify(choice.url)) + '+" ' + choice.width + 'w"',
          )
          return JSON.stringify(choice.url) + ':' + parts.join('+')
        })
        const data = '[' + JSON.stringify(sizes) + ',{' + table.join(',') + '}]'
        let idx = this.tables.indexOf(data)
        if (idx === -1) idx = this.tables.push(data) - 1
        return marker + '="' + idx + '" '
      },
    }
  }

  async patch(ctx: Context, code: string, edits?: MagicString) {
    const swaps = this.selected.size && this.source === code
    if (!swaps && !this.stack.active) return edits
    const out = edits ?? new (await import('magic-string')).default(code)
    this.stack.patch(code, out)
    if (!swaps) return out
    for (const w of this.selected)
      out.overwrite(
        w.start,
        w.end,
        '__atSwap((' + w.receiver + '),(' + w.value + ')' + (w.attribute ? ',true' : '') + ')',
      )
    const imports = []
    for (const [path, name] of this.files) {
      const url = slash(relative(dirname(this.entry), path))
      imports.push(
        'import ' +
          name +
          ' from ' +
          JSON.stringify((url.startsWith('../') ? '' : './') + url + '?no-inline') +
          ';',
      )
      ctx.emitted.add(path)
    }
    out.prepend(imports.join('\n') + runtime(this.tables))
    this.installed = true
    return out
  }

  // An earlier Vite plugin may have replaced the module after preflight.
  // Keep the original src in that case, never ship an unmanaged source set.
  async finish(bundle: Rollup.OutputBundle) {
    if (!this.rows.length && !this.stack.active) return
    const chunks = Object.values(bundle).flatMap((f) => (f.type === 'chunk' ? [f.code] : []))
    const stack = this.stack.rollback(chunks)
    const undo = this.rows.length && !(this.installed && chunks.some((code) => code.includes(marker)))
    if (!undo && !this.stack.active) return
    const { htmlSites } = await import('./markup.js')
    const { default: MagicString } = await import('magic-string')
    for (const file of Object.values(bundle)) {
      if (file.type !== 'asset' || !file.fileName.endsWith('.html')) continue
      const html = Buffer.from(file.source).toString()
      const out = new MagicString(html)
      const doc = htmlSites(html)
      if (!stack && this.stack.active && doc.headEnd !== undefined)
        out.appendLeft(doc.headEnd, this.stack.style)
      for (const site of doc.sites) {
        if (site.syntax !== 'html') continue
        if (stack && site.attrs.some((a) => a.name === stack))
          for (const attr of site.attrs)
            if (attr.name === stack || attr.name === 'loading') out.remove(attr.start, attr.end)
        if (!undo || !site.attrs.some((a) => a.name === marker)) continue
        for (const attr of site.attrs)
          if ([marker, 'srcset', 'sizes'].includes(attr.name)) out.remove(attr.start, attr.end)
      }
      if (out.hasChanged()) file.source = out.toString()
    }
    if (!undo) return
    for (const row of this.rows) {
      row.status = 'unsupported'
      row.reason = 'Image writer changed after preflight'
      row.swap = 'fallback'
      row.swapSources = undefined
      row.jpegQuality = undefined
      row.widths = row.variants = row.sizes = row.retainedSrc = undefined
      row.replacementBytes = row.variantsBytes = undefined
    }
  }
}
