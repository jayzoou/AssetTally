import { readSmall as readFile } from './cache-files.js'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { traverseFast } from './visitors.js'
import type { File } from '@babel/types'
import postcss from 'postcss'
import type { Layout } from './layout.js'
import { inside, type Context } from './transform.js'

type Slot = { field: string; selector: string; sheet: string }
export type Slots = Map<string, Slot | null>

// Some JSON-driven views name the rendering component rather than the
// final img. Accept a single thumbnail binding and a local stylesheet.
// Persist syntax only. Resolve the stylesheet relative to the current
// module and apply duplicate-owner rules again in graph order.
export type SlotFact = Slot | false | null
export function validSlot(value: SlotFact | undefined) {
  return (
    value === false ||
    value === null ||
    (!!value &&
      typeof value.field === 'string' &&
      typeof value.selector === 'string' &&
      /^[a-zA-Z][\w-]*$/.test(value.selector) &&
      typeof value.sheet === 'string' &&
      /^\.\/[\w.-]+\.(?:css|scss)$/.test(value.sheet))
  )
}
export function rememberSlot(slots: Slots, id: string, fact: SlotFact) {
  const name = basename(id).replace(/\.[jt]sx$/, '')
  if (slots.has(name)) slots.set(name, null)
  else if (slots.size < 128 && /^[A-Z]\w+$/.test(name) && fact !== false)
    slots.set(name, fact && { ...fact, sheet: resolve(dirname(id), fact.sheet) })
}
export function slotFact(ast: File): SlotFact {
  const sheets = ast.program.body.flatMap((n) =>
    n.type === 'ImportDeclaration' &&
    !n.specifiers.length &&
    /^\.\/[\w.-]+\.(?:css|scss)$/.test(n.source.value)
      ? [n.source.value]
      : [],
  )
  if (sheets.length !== 1) return false
  let found: Slot | undefined,
    contested = false
  traverseFast(ast, (n) => {
    if (
      n.type !== 'JSXOpeningElement' ||
      n.name.type !== 'JSXIdentifier' ||
      !/^(?:Avatar|Thumbnail|Thumb|Icon)(?:View|Image)?$/.test(n.name.name)
    )
      return
    if (!n.attributes.some((a) => a.type === 'JSXSpreadAttribute' || a.name.name === 'src')) return
    let field = '',
      selector = ''
    for (const a of n.attributes) {
      if (a.type !== 'JSXAttribute' || a.name.type !== 'JSXIdentifier') {
        contested = true
        return
      }
      const key = a.name.name
      const v = a.value?.type === 'JSXExpressionContainer' ? a.value.expression : a.value
      if (
        key === 'src' &&
        (v?.type === 'MemberExpression' || v?.type === 'OptionalMemberExpression') &&
        !v.computed &&
        v.object.type === 'Identifier' &&
        v.property.type === 'Identifier'
      )
        field = v.property.name
      else if (key === 'className') {
        if (v?.type === 'StringLiteral') selector = v.value
        if (v?.type === 'TemplateLiteral' && !v.expressions.length) selector = v.quasis[0].value.raw
      } else if (
        key === 'style' &&
        (v?.type === 'MemberExpression' || v?.type === 'OptionalMemberExpression') &&
        !v.computed &&
        v.property.type === 'Identifier' &&
        /iconStyle$/i.test(v.property.name)
      ) {
        // Icon-only decoration on a thumbnail that also supports a font glyph.
      } else if (/^(?:src|style|width|height|srcset|sizes|no-assetta)/i.test(key)) contested = true
    }
    if (!field || !/^[a-zA-Z][\w-]*$/.test(selector) || found) contested = true
    else found = { field, selector, sheet: sheets[0] }
  })
  return found ? (contested ? null : found) : false
}

// Narrow the upper bound only with a single owner and an ordered cascade
// of decreasing max-width rules. Mixed selectors/media keep the global max.
function responsiveSquare(root: postcss.Root, variable: string, max: number) {
  let owner: string | undefined,
    previous = Infinity,
    edge = max,
    unsafe = false
  const sizes: string[] = [],
    slots: number[] = []
  root.walkDecls(variable, (d) => {
    const rule = d.parent
    if (d.important || rule?.type !== 'rule' || !/^(?:[a-z]+)?\.[\w-]+$/.test(rule.selector)) {
      unsafe = true
      return
    }
    const parent = rule.parent
    const px = parseInt(d.value)
    if (!owner) {
      if (parent?.type !== 'root' || px !== max) unsafe = true
      owner = rule.selector
      return
    }
    if (
      owner !== rule.selector ||
      parent?.type !== 'atrule' ||
      parent.name !== 'media' ||
      parent.parent?.type !== 'root'
    ) {
      unsafe = true
      return
    }
    const bp = /^\(max-width:\s*(\d+(?:\.\d+)?)px\)$/.exec(parent.params)
    if (!bp || +bp[1] >= previous || +bp[1] < 416 || px > edge || px < 24 || sizes.length >= 8) {
      unsafe = true
      return
    }
    previous = +bp[1]
    edge = px
    sizes.unshift(parent.params + ' ' + d.value)
    slots.unshift(px)
  })
  if (!unsafe && slots.length) return { slots: [...slots, max], sizes: [...sizes, max + 'px'].join(', ') }
}

// A hidden preloader
// has no useful layout of its own and must use the same candidates as the UI.
export async function squareLayout(
  ctx: Context,
  slot: Slot,
  prior?: Promise<Layout | undefined>[],
): Promise<Layout | undefined> {
  const { sheet, selector } = slot
  if (!inside(ctx.config.root, sheet) || (await realpath(sheet)) !== sheet) return
  const info = await stat(sheet)
  if (!info.isFile() || info.size > 65536) return
  const css = await readFile(sheet, 'utf8')
  if (!sheet.endsWith('.scss')) return measure(ctx, css, selector)
  const { preprocessCSS } = await import('vite')
  const proof = ctx.options.cache
    ? await (await import('./scss-cache.js')).slotProof(ctx, css, sheet, selector).catch(() => undefined)
    : undefined
  if (proof) {
    const hit = await ctx.encoder.analysis.get<Pick<Layout, 'slots' | 'sizes'>>(proof.key, validMeasurement)
    if (hit) {
      if (ctx.runtime) ctx.runtime.sassHits = (ctx.runtime.sassHits ?? 0) + 1
      return {
        source: 'component',
        basis: 'container-bound',
        reserve: false,
        slots: hit.slots,
        sizes: hit.sizes,
      }
    }
  }
  if (prior?.length) {
    const parallel =
      proof?.embedded &&
      ctx.runtime?.schedule === 'cold' &&
      (await import('node:os')).availableParallelism() >= 6 &&
      process.memoryUsage.rss() < 384 * 1024 * 1024 &&
      (!process.availableMemory || process.availableMemory() > 1024 * 1024 * 1024)
    if (parallel && ctx.runtime) ctx.runtime.concurrentSass = true
    await Promise.all(parallel ? prior.slice(0, -1) : prior)
  }
  const end = ctx.clock?.enter('runtimeSass')
  if (ctx.runtime) ctx.runtime.sassProbes = (ctx.runtime.sassProbes ?? 0) + 1
  try {
    const result = await preprocessCSS(css, sheet, ctx.config)
    const layout = measure(ctx, result.code, selector)
    if (layout && proof?.matches(result.deps))
      ctx.encoder.analysis.put(proof.key, { slots: layout.slots, sizes: layout.sizes })
    return layout
  } finally {
    end?.()
  }
}

// Accept only the exact numeric sizes grammar produced below.
function validMeasurement(value: Pick<Layout, 'slots' | 'sizes'>) {
  if (
    !Array.isArray(value?.slots) ||
    value.slots.length < 1 ||
    value.slots.length > 9 ||
    typeof value.sizes !== 'string'
  )
    return false
  const parts = value.sizes.split(', ')
  if (parts.length !== value.slots.length) return false
  let edge = 0,
    previous = 0
  return value.slots.every((width, i) => {
    if (!Number.isInteger(width) || width < 24 || width > 256 || width < edge) return false
    edge = width
    if (i === parts.length - 1) return parts[i] === width + 'px'
    const bp = /^\(max-width:\s*(\d+(?:\.\d+)?)px\) (\d+)px$/.exec(parts[i])
    if (!bp || !Number.isFinite(+bp[1]) || +bp[1] < 416 || +bp[1] <= previous || +bp[2] !== width)
      return false
    previous = +bp[1]
    return true
  })
}
function measure(ctx: Context, css: string, selector: string): Layout | undefined {
  if (css.length > 512 * 1024) return
  const root = postcss.parse(css)
  const widths: string[] = []
  let unsafe = false
  root.walkRules((rule) => {
    if (!rule.selector.includes('.' + selector)) return
    const props = new Map<string, string>()
    for (const d of rule.nodes) {
      if (d.type !== 'decl') continue
      if (/^(?:transform|scale|zoom|inline-size|block-size|min-width|width|height|all)$/.test(d.prop)) {
        if (d.important || props.has(d.prop)) unsafe = true
        props.set(d.prop, d.value)
      }
    }
    if (!props.size) return
    if (
      !new RegExp('(?:^|\\s)(?:div|span|img)?\\.' + selector + '$').test(rule.selector) ||
      props.get('width') !== props.get('height') ||
      !props.has('width') ||
      [...props].some(([k, v]) => !['width', 'height', 'min-width'].includes(k) || v !== props.get('width'))
    )
      unsafe = true
    else widths.push(props.get('width')!)
  })
  if (unsafe || !widths.length) return
  let max = 0
  const variables = new Set<string | undefined>()
  for (const value of widths) {
    // A trailing thumbnail can be explicitly scaled down by a
    // unitless factor. Keep the larger edge as the upper bound.
    const scale = /^calc\((var\(--[\w-]+\))\s*\*\s*var\((--[\w-]+)\)\)$/.exec(value)
    if (scale) {
      const factors: string[] = []
      root.walkDecls(scale[2], (d) => {
        factors.push(d.value)
      })
      if (!factors.length || factors.some((x) => !/^(?:0?\.\d+|1)$/.test(x) || +x <= 0 || +x > 1)) return
    }
    const variable = /^var\((--[\w-]+)\)$/.exec(scale?.[1] ?? value)?.[1]
    variables.add(variable)
    const values: string[] = []
    if (variable)
      root.walkDecls(variable, (d) => {
        values.push(d.value)
      })
    else values.push(value)
    if (!values.length || values.some((v) => !/^\d{1,3}px$/.test(v))) return
    max = Math.max(max, ...values.map((v) => parseInt(v)))
  }
  if (max < 24 || max > 256) return
  const [variable] = variables
  const responsive =
    ctx.options.highDpr && variables.size === 1 && variable && responsiveSquare(root, variable, max)
  return {
    source: 'component',
    basis: 'container-bound',
    reserve: false,
    ...(responsive || { slots: [max], sizes: max + 'px' }),
  }
}
