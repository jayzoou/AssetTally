import type { Node } from '@babel/types'
import { relative, resolve } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import type { Site } from './sources.js'
import { inferLayout, type Layout, type Sheet } from './layout.js'
import { galleryLayouts } from './gallery-layout.js'
import { inside, slash, type Context, type RecordLine } from './transform.js'

type Source = { urls?: string[]; copy?: boolean; pattern?: [string, string] }
export type Choice = {
  url: string
  width: number
  full?: string
  variants: { path: string; width: number; bytes: number }[]
}
const maxFiles = 16
const raster = /^(?:\.\/|\/)?[\w-][\w./-]*\.(?:png|jpe?g)$/i
function literal(n?: Node | null) {
  if (n?.type === 'StringLiteral') return n.value
  if (n?.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked
}
function key(n: Node) {
  return n.type === 'Identifier' ? n.name : literal(n)
}

export class Gallery {
  private arrays = new Map<string, Node[]>()
  private groups = new Set<string>()
  private copies = new Map<string, string[]>()
  readonly thumbs = new Map<Site, Site>()
  layouts: ReturnType<typeof galleryLayouts> = new Map()
  private numbers = new Set<string>()
  private probes = new Set<string>()
  private bytes = 0
  private emitted = new Set<string>()

  // Read data only. No globbing, evaluation of JS expressions or directory scans.
  collect(node: Node) {
    if (
      node.type === 'VariableDeclarator' &&
      node.id.type === 'Identifier' &&
      node.init?.type === 'ArrayExpression'
    ) {
      const elements = node.init.elements
      if (
        elements.length <= maxFiles &&
        this.arrays.size < 64 &&
        elements.every((x) => x && x.type !== 'SpreadElement')
      )
        this.arrays.set(node.id.name, elements as Node[])
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      key(node.callee.property) === 'querySelectorAll'
    ) {
      const group = /^\.([\w-]+)\s+img$/.exec(literal(node.arguments[0]) ?? '')
      if (group && this.groups.size < 16) this.groups.add(group[1])
    }
  }

  read(n: Node): Source {
    const url = literal(n)
    if (url) return { urls: [url] }
    if (n.type === 'TemplateLiteral' && n.expressions.length === 1) {
      const [a, b] = n.quasis.map((q) => q.value.cooked)
      if (a && b && raster.test(a + '1' + b)) return { pattern: [a, b] }
    }
    if (n.type === 'ConditionalExpression')
      return {
        urls: [...(this.read(n.consequent).urls ?? []), ...(this.read(n.alternate).urls ?? [])].slice(
          0,
          maxFiles,
        ),
      }
    if (n.type !== 'MemberExpression') return {}
    if (
      !n.computed &&
      key(n.property) === 'src' &&
      n.object.type === 'MemberExpression' &&
      key(n.object.property) === 'target'
    )
      return { copy: true }
    const field = !n.computed && key(n.property)
    const index = field ? n.object : n
    if (index.type !== 'MemberExpression' || !index.computed || index.object.type !== 'Identifier') return {}
    const items = this.arrays.get(index.object.name)
    const urls: string[] = []
    for (const item of items ?? []) {
      const prop =
        field && item.type === 'ObjectExpression'
          ? item.properties.find((p) => p.type === 'ObjectProperty' && !p.computed && key(p.key) === field)
          : undefined
      const value = literal(!field ? item : prop?.type === 'ObjectProperty' ? prop.value : undefined)
      if (value && raster.test(value)) urls.push(value)
    }
    return { urls }
  }

  prepare(ctx: Context, sites: Site[], sheets: Sheet[]) {
    this.numbers = ctx.interactions!.slideIds
    const bySource = new Map<string, Site[]>()
    const writers = new Set<Site>()
    const entries = new Map<string, Site[]>()
    const mains = new Map<string, Site>()
    for (const site of sites) {
      if (
        site.syntax !== 'html' ||
        site.protected ||
        site.attrs.some((a) =>
          /^(no-assetta(?:ii|ll)y|srcset|sizes|on\w+|data-src|data-srcset)$/i.test(a.name),
        )
      )
        continue
      const url = site.attrs.find((a) => a.name === 'src')?.value
      if (!url || !raster.test(url)) continue
      const parent = site.frame?.parent?.item.attrs ?? []
      const guard = ctx.interactions?.image(site.attrs, url)
      if (
        site.frame?.parent &&
        (!guard || guard.readOnly || guard.swap) &&
        !site.attrs.some((a) => /^(style|width|height|usemap|crossorigin|integrity)$/.test(a.name))
      ) {
        const list = bySource.get(url) ?? []
        list.push(site)
        bySource.set(url, list)
        if (guard?.swap) writers.add(site)
      }
      if (guard?.swap?.sources.some((s) => s.copy)) mains.set(url, site)
      if (guard && !guard.readOnly) continue
      for (const c of parent.find((a) => a.name === 'class')?.value?.split(/\s+/) ?? []) {
        if (!this.groups.has(c)) continue
        const list = entries.get(c) ?? []
        if (list.length <= maxFiles) list.push(site)
        entries.set(c, list)
      }
    }
    if (ctx.options.containerSizes && ctx.options.autoSizes && writers.size && sheets.length)
      this.layouts = galleryLayouts(bySource, writers, sheets)
    for (const list of entries.values()) {
      if (list.length < 2 || list.length > maxFiles) continue
      const urls = list.map((s) => s.attrs.find((a) => a.name === 'src')!.value!)
      const first = urls.filter((u) => mains.has(u))
      if (first.length !== 1) continue
      this.copies.set(first[0], urls)
      for (const t of list) this.thumbs.set(t, mains.get(first[0])!)
    }
  }

  // Only cap a fluid image when nested in a simple static block whose
  // own width is explicitly bounded. Avoid flex, transformed and media layouts.
  cap(site: Site, hint: Layout, sheets: Sheet[]) {
    if (hint.sizes !== '100vw') return hint
    const classes = new Set<string>()
    for (let f = site.frame?.parent; f; f = f.parent) {
      if (
        !['div', 'body', 'html', 'main', 'section'].includes(f.item.tag) ||
        f.item.attrs.some((a) => a.name === 'style' || a.name === 'id')
      )
        return hint
      for (const c of f.item.attrs.find((a) => a.name === 'class')?.value?.split(/\s+/) ?? []) classes.add(c)
    }
    let cap: number | undefined
    for (const sheet of sheets)
      for (const { selector, props, media } of sheet.geometry ?? []) {
        if (Object.keys(props).every((k) => k === 'opacity' || k === 'visibility')) continue
        if (/^\.[\w-]+ img$/.test(selector) && Object.keys(props).every((k) => k === 'width')) continue
        if (/^\.[\w-]+$/.test(selector) && !classes.has(selector.slice(1))) continue
        if (
          media ||
          Object.keys(props).some(
            (k) => !['margin', 'padding', 'border', 'max-width', 'box-sizing'].includes(k),
          )
        )
          return hint
        const max = props['max-width']
        if (!max) continue
        if (cap || !/^\d+px$/.test(max) || !/^\.[\w-]+$/.test(selector)) return hint
        cap = parseInt(max)
      }
    return cap ? { ...hint, sizes: 'min(100vw, ' + cap + 'px)' } : hint
  }

  thumbnail(site: Site, main: Site, hint: Layout, sheets: Sheet[], containers: boolean) {
    if (!containers || hint.sizes !== '100vw') return hint
    const parent = site.frame?.parent
    if (
      !parent ||
      parent.variable ||
      parent.children.some(
        (c) => c.tag !== 'img' || c.attrs.some((a) => /^(?:style|width|height|class|id)$/.test(a.name)),
      )
    )
      return hint
    const name = parent.item.attrs.find((a) => a.name === 'class')?.value
    if (
      !name ||
      !/^([\w-]+)$/.test(name) ||
      parent.item.attrs.some((a) => a.name === 'style' || a.name === 'id')
    )
      return hint
    let columns = 0
    for (const sheet of sheets)
      for (const { selector, props, media } of sheet.geometry ?? []) {
        if (selector === '.' + name) {
          const grid = /^repeat\((\d+),1fr\)$/.exec(props['grid-template-columns']?.replace(/\s+/g, '') ?? '')
          if (
            media ||
            columns ||
            !grid ||
            props.display !== 'grid' ||
            Object.keys(props).some(
              (k) => !['display', 'grid-template-columns', 'gap', 'grid-gap', 'column-gap'].includes(k),
            )
          )
            return hint
          columns = Number(grid[1])
        } else if (
          (selector.includes('.' + name) && selector !== '.' + name + ' img') ||
          (selector.endsWith('img') && Object.keys(props).some((k) => k !== 'width'))
        )
          return hint
      }
    if (columns < 2 || columns > 8 || parent.children.length < columns) return hint
    // Do not infer a fractional slot in a scrolling, overflowing or
    // transformed ancestor. Use only a common bounded block for both uses.
    const bounds = this.cap({ ...site, frame: parent }, hint, sheets)
    if (!bounds.sizes.startsWith('min(100vw,')) return hint
    // A shared first source should fetch one file even on high-density screens.
    const src = (s: Site) => s.attrs.find((a) => a.name === 'src')?.value
    const shared = inferLayout(main, sheets, containers, undefined, true)
    if (!shared || !shared.sizes.includes('100vw') || main.frame?.parent?.parent !== parent.parent)
      return hint
    const primary = this.cap(main, { ...shared, gallery: true }, sheets)
    if (src(site) === src(main)) return primary
    const max = /, (\d+)px\)$/.exec(bounds.sizes)
    const fluid = Math.ceil(10000 / columns) / 100 + 'vw'
    return {
      ...hint,
      sizes: max ? 'min(' + fluid + ', ' + Math.ceil(Number(max[1]) / columns) + 'px)' : fluid,
    }
  }

  urls(sources: Source[], first: string, base: string, slides?: string[]) {
    const found = new Set<string>()
    const addPublic = (u: string) => found.add(u.startsWith('/') ? base + u.slice(1) : u)
    slides?.forEach(addPublic)
    for (const source of sources) {
      for (const u of source.urls ?? []) if (raster.test(u)) found.add(u)
      // Vite rebases public HTML attributes. A copied .src already includes
      // the deployment base at the time the event handler reads it.
      if (source.copy) this.copies.get(first)?.forEach(addPublic)
      if (source.pattern) {
        const [prefix, suffix] = source.pattern
        const file = first.split('/').pop()!
        const stem = prefix.split('/').pop()!
        if (
          stem &&
          file.startsWith(stem) &&
          file.endsWith(suffix) &&
          /^\d+$/.test(file.slice(stem.length, -suffix.length))
        )
          for (const n of this.numbers) found.add(prefix + n + suffix)
      }
    }
    return [...found].slice(0, maxFiles)
  }

  async plan(
    ctx: Context,
    id: string,
    row: RecordLine,
    urls: string[],
    hint: Layout | undefined,
    sizes: string,
  ) {
    const out: Choice[] = []
    const { config: c, options } = ctx
    const pub = c.publicDir
    if (
      !urls.length ||
      !pub ||
      !inside(c.root, pub) ||
      !c.build.copyPublicDir ||
      !/^\/(?:[\w-]+\/)*$/.test(c.base)
    )
      return out
    const page = slash(relative(c.root, id))
    if (!/^[\w./-]+$/.test(page)) return out
    // Submit independent photos to the encoder's bounded queue together.
    // Apply the shared byte cap in source order, even on partial cache hits.
    const jobs = new Map<
      string,
      Promise<{ asset: string; result: import('./images.js').Result } | undefined>
    >()
    for (const input of urls) {
      if (!raster.test(input) || input.length > 256 || input.includes('..') || input.includes('//')) continue
      const url = new URL(input, 'https://local.invalid' + c.base + page).pathname
      // HTML URLs have already been rebased by Vite. A leading slash in a
      // JS string, however, always addresses the origin root.
      if (!url.startsWith(c.base)) continue
      const path = resolve(pub, url.slice(c.base.length))
      const asset = slash(relative(c.root, path))
      if (
        asset === row.asset ||
        jobs.has(url) ||
        !inside(pub, path) ||
        inside(resolve(c.root, c.build.outDir), path) ||
        /\/(?:node_modules|\.)/.test('/' + asset) ||
        ctx.protectedFiles.has(path)
      )
        continue
      const d = options.decide(
        { asset, kind: 'img', importer: row.importer, public: true, ignore: row.ignore },
        ctx.modern,
      )
      if (
        !d.enabled.length ||
        !d.p.responsive ||
        !d.p.maxVariantBytes ||
        !d.p.maxVariantPixels ||
        (d.p.sizes && d.p.sizes !== sizes)
      )
        continue
      if (!this.probes.has(path) && this.probes.size >= 24) continue
      this.probes.add(path)
      jobs.set(
        url,
        (async () => {
          if ((await realpath(path)) !== path || !(await stat(path)).isFile()) return
          const result = await ctx.encoder.optimize(path, d.p, hint, false, undefined, true, d.autoQuality)
          return { asset, result }
        })().catch(() => undefined),
      )
    }
    for (const [url, job] of jobs) {
      const entry = await job
      if (!entry) continue
      const { asset, result } = entry
      if (
        !result.width ||
        (hint?.galleryLayout && hint.sizes.replaceAll('intrinsic', result.width + 'px') !== sizes) ||
        (hint?.squareCover && result.width !== result.height) ||
        (!result.full && !result.variants?.length) ||
        (result.variants?.length && result.sizes !== sizes)
      )
        continue
      const variants = result.variants ?? []
      const bytes = variants.reduce((n, f) => n + f.bytes, result.full?.bytes ?? 0)
      const added = [...variants, ...(result.full ? [result.full] : [])].filter(
        (f) => !this.emitted.has(f.path),
      )
      const extra = added.reduce((n, f) => n + f.bytes, 0)
      if (this.bytes + extra > 8 * 1024 * 1024) continue
      for (const file of added) this.emitted.add(file.path)
      this.bytes += extra
      out.push({ url, width: result.width, full: result.full?.path, variants })
      ;(row.swapSources ??= []).push({
        asset,
        bytes,
        widths: variants.map((f) => f.width),
        jpegQuality: result.jpegQuality,
      })
    }
    return out
  }
}
