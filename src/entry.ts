import { readFile, realpath, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { relative } from 'node:path'
import { traverseFast } from './visitors.js'
import type { File } from '@babel/types'
import { parseSfc, vueDom } from './vue.js'
import type { TemplateChildNode } from '@vue/compiler-dom'
import { moduleSheets, type Sheet } from './layout.js'
import { defaultRoot, resolveClasses } from './columns.js'
import { bindings, jsxFrames, jsxSites, namedAsset, program, vueSites, type Frame } from './sources.js'
import { inside, slash, sourceAsset, type Context, type Resolver } from './transform.js'

export type EntryPlan = {
  hero: string
  asset: string
  late: Map<string, { path: string; offset: number }>
  attribute: 'fetchPriority' | 'fetchpriority'
}
const unsafe =
  /(?:^|\s)(?:[\w-]+:)*!?-?(?:hidden|invisible|fixed|absolute|sticky|contents|(?:inline-)?grid|flex-row(?:-reverse)?|order-\S+|flex-col-reverse)(?:\s|$)/

// CSS can reorder whole sections at only one breakpoint. Never mark a
// later image lazy when a wrapper could change the apparent reading order.
function reordered(sheets: Sheet[], tag: string, classes = '', id = '', wrapper = true) {
  const tokens = classes.split(/\s+/)
  return sheets.some((sheet) =>
    sheet.geometry?.some(({ selector, props: p }) => {
      if (!(
        p.order ||
        p['grid-area'] ||
        p['grid-row'] ||
        p['flex-flow'] ||
        p['content-visibility'] ||
        p.visibility ||
        p.opacity === '0' ||
        /absolute|fixed|sticky|var\(/.test(p.position ?? '') ||
        /none|contents/.test(p.display ?? '') ||
        (wrapper &&
          (/grid|var\(/.test(p.display ?? '') ||
            (p.display === 'flex' && p['flex-direction'] !== 'column') ||
            (p['flex-direction'] && p['flex-direction'] !== 'column')))
      ))
        return false
      const tail = selector.includes('(') ? selector : (selector.split(/[\s>+~]/).at(-1) ?? '')
      return (
        tail === '*' ||
        tail.split(/[:.#[]/)[0] === tag ||
        tail.startsWith('[') ||
        [...tail.matchAll(/\.([\w-]+)/g)].some((m) => tokens.includes(m[1])) ||
        (!!id && [...tail.matchAll(/#([\w-]+)/g)].some((m) => m[1] === id))
      )
    }),
  )
}

// A flat, static landing page is the only case where source order is
// evidence of visual order. Reject repeated components, slots, props,
// branches and explicitly reordered or positioned sections.
function reactSections(ast: File, frames: Map<number, Frame>, sheets: Sheet[]) {
  const root = frames.get(defaultRoot(ast) ?? -1)
  if (!root) return
  const sections: string[] = []
  for (const f of frames.values()) {
    let parent: Frame | undefined = f
    while (parent && parent !== root) parent = parent.parent
    if (!parent) continue
    const { tag, attrs } = f.item
    if (f.variable || f.item.unsafe) return
    if (/^[A-Z]/.test(tag)) {
      if (attrs.length || f.children.length) return
      sections.push(tag)
    } else if (
      !/^(?:main|div|section)$/.test(tag) ||
      reordered(
        sheets,
        tag,
        attrs.find((a) => a.name === 'className')?.value,
        attrs.find((a) => a.name === 'id')?.value,
      ) ||
      attrs.some((a) => a.dynamic || !['className', 'id'].includes(a.name) || unsafe.test(a.value ?? ''))
    )
      return
  }
  return sections
}

function vueSections(code: string, sheets: Sheet[]) {
  const { parse: template, NodeTypes } = vueDom()
  const sections: string[] = []
  function visit(n: TemplateChildNode): boolean {
    if (n.type === NodeTypes.COMMENT || (n.type === NodeTypes.TEXT && !n.content.trim())) return true
    if (n.type !== NodeTypes.ELEMENT) return false
    if (/^[A-Z]/.test(n.tag)) {
      if (n.props.length || n.children.length) return false
      sections.push(n.tag)
      return true
    }
    const attr = (key: string) => {
      const p = n.props.find((p) => p.type === NodeTypes.ATTRIBUTE && p.name === key)
      return p?.type === NodeTypes.ATTRIBUTE ? p.value?.content : undefined
    }
    return (
      !reordered(sheets, n.tag, attr('class'), attr('id')) &&
      /^(?:main|div|section)$/.test(n.tag) &&
      n.props.every(
        (p) =>
          p.type === NodeTypes.ATTRIBUTE &&
          ['class', 'id'].includes(p.name) &&
          !unsafe.test(p.value?.content ?? ''),
      ) &&
      n.children.every(visit)
    )
  }
  if (template(code).children.every(visit)) return sections
}

// Resolve local modules only. Never import or execute the application.
export async function planEntry(
  ctx: Context,
  entry: string,
  resolver: Resolver,
): Promise<EntryPlan | undefined> {
  const root = ctx.config.root
  const read = async (id: string) => {
    if (
      !inside(root, id) ||
      /\/(?:node_modules|\.git)\//.test(slash(id)) ||
      (await realpath(id)) !== id ||
      (await stat(id)).size > 262144
    )
      throw Error('Unsupported entry')
    return readFile(id, 'utf8')
  }
  const source = await read(entry)
  if (/\b(?:router|Router|createRouter|RouterProvider|BrowserRouter|hydrateRoot|createSSRApp)\b/.test(source))
    return
  const vue = /\bcreateApp\s*\(/.test(source)
  if (!vue && !/\bcreateRoot\s*\(/.test(source)) return
  const main = program(source, /\.[tj]sx?$/.test(entry), entry.endsWith('x'))
  // The graph uses the identical parser dialect only for .tsx entries.
  if (entry.endsWith('.tsx')) ctx.parsed?.set(entry, { code: source, file: main })
  const roots: string[] = []
  traverseFast(main, (n) => {
    if (n.type !== 'CallExpression') return
    const a = n.arguments[0]
    if (vue && n.callee.type === 'Identifier' && n.callee.name === 'createApp' && a?.type === 'Identifier')
      roots.push(a.name)
    if (
      !vue &&
      n.callee.type === 'MemberExpression' &&
      n.callee.property.type === 'Identifier' &&
      n.callee.property.name === 'render' &&
      a?.type === 'JSXElement'
    ) {
      traverseFast(a, (x) => {
        if (x.type === 'JSXOpeningElement' && x.name.type === 'JSXIdentifier' && x.name.name !== 'StrictMode')
          roots.push(x.name.name)
      })
    }
  })
  if (roots.length !== 1) return
  const imp = bindings([main]).get(roots[0])
  if (!imp?.value || imp.symbol) return
  const app = await resolver(imp.value, entry)
  if (!app || !(vue ? app.endsWith('.vue') : /\.[jt]sx$/.test(app))) return
  const code = await read(app)
  if (!/Hero|Masthead/.test(code) || /\b(?:router|Router|Suspense|Teleport)\b/.test(code)) return
  const descriptor = vue ? parseSfc(code, { filename: app }).descriptor : undefined
  const ast = program(descriptor?.scriptSetup?.content ?? code, true, !vue)
  const sheets = [...ctx.styles.global, ...(await moduleSheets(root, app, code, ctx.styles, resolver))]
  let sections: string[] | undefined
  if (vue) {
    if (!descriptor?.template || !descriptor.scriptSetup) return
    sections = vueSections(descriptor.template.content, sheets)
  } else {
    const frames = jsxFrames(ast)
    await resolveClasses(ast, root, app, resolver, frames)
    sections = reactSections(ast, frames, sheets)
  }
  if (!sections || sections.length > 48 || new Set(sections).size !== sections.length) return
  const banner = /^(?:Hero|Masthead)(?:Section|Banner|Widget)?$/
  const first = sections.findIndex((s) => banner.test(s))
  if (
    first < 0 ||
    first > 1 ||
    (first === 1 && !/^(?:Nav|Navbar|Header|Navigation)$/i.test(sections[0])) ||
    sections.filter((s) => banner.test(s)).length !== 1
  )
    return
  const imports = bindings([ast])
  const component = async (name: string) => {
    const ref = imports.get(name)
    if (!ref?.value || !/^([./]|@\/|~\/)/.test(ref.value)) return
    let id = await resolver(ref.value, app)
    if (id && ref.symbol) {
      if (!/\.[jt]s$/.test(id)) return
      const target = namedAsset(await read(id), id, ref.symbol)
      if (!target?.startsWith('.')) return
      id = await resolver(target, id)
    }
    if (id && (vue ? id.endsWith('.vue') : /\.[jt]sx$/.test(id))) return id
  }
  // Leave the two closest sections completely untouched.
  const later = sections.slice(first + 3, first + 5)
  if (!later.length) return
  const ids = await Promise.all(sections.map(component))
  const hero = ids[first]
  if (!hero || ids.some((id) => !id) || new Set(ids).size !== ids.length) return
  const large = async (id: string) => {
    const code = await read(id)
    const localSheets = [...sheets, ...(await moduleSheets(root, id, code, ctx.styles, resolver))]
    let file: File | undefined
    const sites = vue
      ? vueSites(code, id)
      : jsxSites(code, id.endsWith('.tsx'), undefined, (ast) => {
          file = ast
        })
    const frames = file && jsxFrames(file)
    const top = file && defaultRoot(file)
    if (file && top == null) return
    const found: { path: string; offset: number }[] = []
    for (const s of sites) {
      if (
        s.protected ||
        s.conditional ||
        s.managedLoading ||
        s.attrs.some((a) => !/^(?:src|alt|className|class|width|height|id|decoding)$/.test(a.name))
      )
        continue
      let frame = frames?.get(s.elementStart ?? -1) ?? s.frame
      let reject = false
      while (frame) {
        if (
          frame.item.unsafe ||
          reordered(
            localSheets,
            frame.item.tag,
            frame.item.attrs.find((a) => a.name === 'class' || a.name === 'className')?.value,
            frame.item.attrs.find((a) => a.name === 'id')?.value,
            false,
          ) ||
          /^(?:aside|nav|template|dialog|details|footer|noscript)$/.test(frame.item.tag) ||
          frame.item.attrs.some(
            (a) =>
              /^(?:aria-hidden|hidden|style)$/.test(a.name) ||
              (/^(?:class|className)$/.test(a.name) &&
                /(?:^|\s)(?:[\w-]+:)*!?-?(?:fixed|absolute|sticky|invisible|hidden|opacity-0|sr-only|order-\S+)(?:\s|$)/.test(
                  a.value ?? '',
                )),
          )
        ) {
          reject = true
          break
        }
        if (!frame.parent && frames && frame !== frames.get(top!)) reject = true
        frame = frame.parent
      }
      if (reject) continue
      const src = s.attrs.find((a) => a.name === 'src')
      if (!src?.value || s.attrs.some((a) => a.name !== 'src' && (a.dynamic || unsafe.test(a.value ?? ''))))
        continue
      const asset = await sourceAsset(ctx.config, src, id, resolver)
      if (!asset || !/\.(?:png|jpe?g)$/i.test(asset.path) || ctx.protectedFiles.has(asset.path)) continue
      const d = ctx.options.decide(
        { kind: 'img', asset: asset.asset, public: asset.public, importer: slash(relative(root, id)) },
        ctx.modern,
      )
      if (!d.p.priority || !d.enabled.includes('responsive')) continue
      const size = (await stat(asset.path)).size
      if (size >= Math.max(131072, d.p.minBytes === 'auto' ? 0 : d.p.minBytes))
        found.push({ path: asset.path, offset: src.start })
    }
    if (found.length === 1) return found[0]
  }
  const asset = (await large(hero))?.path
  if (!asset) return
  const late: EntryPlan['late'] = new Map()
  for (const id of ids.slice(first + 3, first + 5)) {
    const path = id && (await large(id))
    if (id && path && path.path !== asset) late.set(id, path)
  }
  if (!late.size) return
  let attribute: EntryPlan['attribute'] = 'fetchpriority'
  if (!vue) {
    const pkg = createRequire(entry).resolve('react/package.json')
    const version = JSON.parse(await readFile(pkg, 'utf8')).version
    if (parseInt(version) >= 19) attribute = 'fetchPriority'
  }
  return { hero, asset, late, attribute }
}
