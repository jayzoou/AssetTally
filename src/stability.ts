import postcss, { type Declaration, type Rule } from 'postcss'
import MagicString from 'magic-string'
import { parseSfc, vueDom } from './vue.js'

const values = (rule: Rule, prop: string) =>
  rule.nodes.filter((n): n is Declaration => n.type === 'decl' && n.prop === prop)
const unsafe =
  /^(?:all|inset.*|bottom|translate|(?:-\w+-)?transform|scale|rotate|animation.*|transition-.+)$/i
const conflicting = (r: Rule) =>
  r.nodes.some((d) => d.type === 'decl' && (unsafe.test(d.prop) || d.important))
const offset = /^-?(?:\d+(?:\.\d+)?(?:s?vh|px)|0)$/

// Only a full-screen fixed overlay with a dedicated, one-way exit class.
// Preserve the resting top (including its vh fallback) and translate by
// the difference. Do not rewrite a normal-flow element or a keyframe.
export function stabilizeOverlay(
  css: string,
  proof?: LoaderProof,
  protect?: (base: string, selector: string, fixedChild: boolean) => boolean,
) {
  if (css.length > 512 * 1024 || !/\b(?:loader|preloader|splash)\b/i.test(css)) return
  let root
  try {
    root = postcss.parse(css, { from: undefined })
  } catch {
    return
  }
  const rules = root.nodes.filter((n): n is Rule => n.type === 'rule')
  const edits = new MagicString(css)
  const selectors: string[] = []
  for (const base of rules) {
    const match = /^(?:div|section|aside)?(\.[\w-]+)$/.exec(base.selector)
    if (!match || !/(?:^|[.-])(?:loader|preloader|splash)(?:$|-)/i.test(match[1])) continue
    const single = (prop: string) => {
      const a = values(base, prop)
      return a.length === 1 ? a[0].value : undefined
    }
    if (
      single('position') !== 'fixed' ||
      !['100vw', '100%'].includes(single('width') ?? '') ||
      conflicting(base)
    )
      continue
    const heights = values(base, 'height')
    if (
      !heights.length ||
      !heights.every((d) => /^\d+(?:\.\d+)?s?vh$/.test(d.value) && parseFloat(d.value) >= 100)
    )
      continue
    const rest = values(base, 'top')
    if (!rest.length || rest.length > 2 || rest.some((d) => !offset.test(d.value))) continue
    if (rest.length === 2 && rest[1].value !== rest[0].value.replace(/vh$/, 'svh')) continue
    const normal = values(base, 'transition')
    if (
      normal.some(
        (d) =>
          !/^(?:none|(?:opacity|\d*\.?\d+m?s)\s+[^,]+)$/.test(d.value) ||
          /\b(?:all|top|transform)\b/.test(d.value),
      )
    )
      continue
    const nested = base.nodes.filter((r): r is Rule => r.type === 'rule')
    const exits = [...rules, ...nested].filter((r) => {
      const selector = r.selector.replace(/^&/, base.selector)
      const compound = selector.startsWith(base.selector + match[1] + '-')
      const suffix = selector.slice(base.selector.length + (compound ? match[1].length : 0))
      return (
        selector.startsWith(base.selector) &&
        (compound || (proof?.name === match[1].slice(1) && proof.exits.includes(proof.name + suffix))) &&
        /^--?(?:(?:tween|slide|move)-)?(?:out|leave|leaving|exit|exiting)$/.test(suffix)
      )
    })
    if (exits.length !== 1 || (proof && match[1] !== '.' + proof.name)) continue
    const exit = exits[0],
      name = exit.selector.replace(/^&/, base.selector)
    if (
      conflicting(exit) ||
      exit.nodes.some(
        (n) =>
          n.type !== 'comment' &&
          (n.type !== 'decl' || !['top', 'transition', 'opacity', 'pointer-events'].includes(n.prop)),
      )
    )
      continue
    const [top, ...other] = values(exit, 'top'),
      [transition, ...more] = values(exit, 'transition')
    if (
      !top ||
      other.length ||
      !transition ||
      more.length ||
      !/^-\d+(?:\.\d+)?s?vh$/.test(top.value) ||
      parseFloat(top.value) > -100
    )
      continue
    const spec = transition.value
    if (
      !/(?:^|\s)top(?:\s|$)/.test(spec) ||
      !/\d+m?s\b/.test(spec) ||
      /[,$;{}]/.test(spec.replace(/cubic-bezier\([-\d.,\s]+\)/g, '')) ||
      /var\(/.test(spec)
    )
      continue
    let fixedChild = false
    let ambiguous = false
    const affected = new RegExp('\\.(?:' + match[1].slice(1) + '|' + name.split('.').at(-1) + ')(?![\\w-])')
    root.walkRules((r) => {
      if (r === base || r === exit) return
      if (affected.test(r.selector) || r.parent === base) {
        if (values(r, 'position').some((d) => d.value === 'fixed')) fixedChild = true
        if (
          r.nodes.some((d) => d.type === 'decl' && (unsafe.test(d.prop) || d.prop === 'height')) ||
          values(r, 'top').length ||
          values(r, 'position').length ||
          r.selector === base.selector ||
          r.selector === name
        )
          ambiguous = true
      }
    })
    if (protect?.(match[1], name, fixedChild)) continue
    if (ambiguous || base.nodes.some((n) => n.type === 'atrule')) continue
    const positions = rest.map((d) => {
      const v = d.value
      const delta =
        v === '0'
          ? top.value
          : 'calc(' + top.value + (v.startsWith('-') ? ' + ' + v.slice(1) : ' - ' + v) + ')'
      return 'transform:translateY(' + delta + ')'
    })
    const start = top.source?.start?.offset,
      end = top.source?.end?.offset,
      at = transition.source?.start?.offset,
      last = transition.source?.end?.offset
    if (start == null || end == null || at == null || last == null) continue
    edits.overwrite(start, end, positions.join(';') + ';')
    edits.overwrite(at, last, 'transition:' + spec.replace(/\btop\b/, 'transform') + ';')
    selectors.push(name)
  }
  if (!selectors.length) return
  return { edits, selectors }
}

export type LoaderProof = { name: string; exits: string[] }

// In scoped Vue styles the exit selector can be a separate BEM class.
// Require both classes on the same root before trusting that relationship.
export function loaderProof(code: string, id: string): LoaderProof | undefined {
  if (code.length > 262144 || /transition(?:end|cancel)|no-assetta/i.test(code)) return
  try {
    const sfc = parseSfc(code, { filename: id })
    if (sfc.errors.length || !sfc.descriptor.template) return
    const { parse, NodeTypes } = vueDom()
    const roots = parse(sfc.descriptor.template.content).children.filter((x) => x.type === NodeTypes.ELEMENT)
    if (roots.length !== 1) return
    const root = roots[0]
    const classes = root.props.find((a) => a.type === NodeTypes.ATTRIBUTE && a.name === 'class')
    if (classes?.type !== NodeTypes.ATTRIBUTE || !classes.value) return
    const names = classes.value.content
      .split(/\s+/)
      .filter((x) => /(?:^|-)(?:preloader|loader|splash)(?:-|$)/i.test(x))
    if (
      names.length !== 1 ||
      !/^[\w-]+$/.test(names[0]) ||
      sfc.descriptor.styles.length !== 1 ||
      !sfc.descriptor.styles[0].scoped ||
      root.props.some((a) =>
        a.type === NodeTypes.ATTRIBUTE
          ? a.name === 'style'
          : a.type === NodeTypes.DIRECTIVE &&
            a.name === 'bind' &&
            (!a.arg ||
              a.arg.type !== NodeTypes.SIMPLE_EXPRESSION ||
              !a.arg.isStatic ||
              a.arg.content === 'style'),
      )
    )
      return
    const binding = root.props.find(
      (a) =>
        a.type === NodeTypes.DIRECTIVE &&
        a.name === 'bind' &&
        a.arg?.type === NodeTypes.SIMPLE_EXPRESSION &&
        a.arg.isStatic &&
        a.arg.content === 'class',
    )
    if (binding?.type !== NodeTypes.DIRECTIVE || binding.exp?.type !== NodeTypes.SIMPLE_EXPRESSION) return
    const exits = Array.from(binding.exp.content.matchAll(/['"]([\w-]+)['"]\s*:/g), (x) => x[1])
    if (!exits.length) return
    return { name: names[0], exits }
  } catch {
    // Vue reports malformed templates itself.
  }
}
