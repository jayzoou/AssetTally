import type { Node } from '@babel/types'
import type { Attr } from './sources.js'

function literal(n: Node | undefined) {
  if (n?.type === 'StringLiteral') return n.value
  if (n?.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked
}

function member(n: Node) {
  if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression')
    return !n.computed && n.property.type === 'Identifier' ? n.property.name : literal(n.property)
}

function matches(attrs: Attr[], selector: string, src?: string) {
  // Only narrow to a particular image when the selector identifies it.
  const last = selector
    .trim()
    .split(/[ >+~]+/)
    .at(-1)!
  const key = /^(?:img)?([#.])([\w-]+)/.exec(last)
  if (key) {
    const a = attrs.find((x) => (key[1] === '#' ? x.name === 'id' : /^(class|className)$/.test(x.name)))
    return a?.dynamic || !!a?.value?.split(/\s+/).includes(key[2])
  }
  const attr = /^(?:img)?\[([\w-]+)(?:=["']?([^"'\]]+)["']?)?\]/.exec(last)
  if (attr) {
    const a = attrs.find((x) => x.name === attr[1])
    return attr[1] === 'src'
      ? !attr[2] || src === attr[2]
      : !!a && (!attr[2] || a.dynamic || a.value === attr[2])
  }
  return /^(?:img\b|\*|:)/i.test(last)
}

export class Interactions {
  swaps?: import('./swap.js').SwapPlan
  readonly slideIds = new Set<string>()
  private writers = new Set<string>()
  private indirect = new Set<string>()
  private readers = new Set<string>()
  private positions = new Set<string>()
  private urls = new Set<string>()
  private partial = new Set<string>()
  private property = false
  private transition = false
  private listeners = new Set<string>()
  private fixed = new Set<string>()
  private descendants = new Map<string, Set<string>>()
  readonly overlays: { importer: string; selector: string; reason: string }[] = []
  // A transform changes the containing block for fixed descendants.
  descendant(loader: string, names: string[], style?: string) {
    const tokens = this.descendants.get(loader) ?? new Set<string>()
    for (const name of names) tokens.add(name)
    if (style && /position\s*:\s*fixed\b/i.test(style)) tokens.add('*')
    this.descendants.set(loader, tokens)
  }

  overlay(base: string) {
    if (this.positions.has(base) || this.positions.has('*')) return 'position-read'
    const descendants = this.descendants.get(base)
    if (descendants && (descendants.has('*') || [...descendants].some((key) => this.fixed.has(key))))
      return 'fixed-descendant'
    if (
      this.property &&
      this.transition &&
      (!this.listeners.size || this.listeners.has('*') || this.listeners.has(base))
    )
      return 'transition-property'
  }

  styles(code: string) {
    this.selectors(code)
    if (/fixed/i.test(code))
      for (const m of code.matchAll(/(?:^|[{}])([^{}]+)\{[^{}]*?position\s*:\s*fixed\b/gi)) {
        for (const name of m[1].match(/[.#][\w-]+/g) ?? []) this.fixed.add(name)
        for (const selector of m[1].split(',')) {
          const tag = /(?:^|[\s>+~])([a-z][\w-]*)\s*$/i.exec(selector)?.[1]
          if (tag) this.fixed.add(tag.toLowerCase())
        }
      }
  }

  events(code: string) {
    if (/\b(?:on)?transition(?:end|cancel|start|run)\b/i.test(code)) this.transition = true
    if (/\bontransition(?:end|cancel|start|run)\b/i.test(code)) this.listeners.add('*')
    if (/\bpropertyName\b/.test(code)) this.property = true
  }

  selectors(text: string) {
    if (!text.includes('[')) return
    for (const match of text.matchAll(
      /\[\s*src\s*([*^$]?)=\s*(?:"([^"]+)"|'([^']+)'|([^\s\]]+))\s*(?:[is]\s*)?\]/gi,
    )) {
      const value = match[2] ?? match[3] ?? match[4]
      if (match[1]) this.partial.add(match[1] + value)
      else this.urls.add(value)
    }
  }

  // Keep aliases local to the script. Multiple assignments are a union of
  // possible targets, never a reason to forget an earlier target.
  visitor(file: string, source: string) {
    // Functions may be declared before the elements they close over.
    // Resolve uses only after visiting the file, in original write order.
    const uses: Array<() => void> = []
    const aliases = new Map<string, Node[]>()
    const assigned = new WeakSet<Node>()
    const computed = new Map<string, Node>()
    const remember = (name: string, node: Node) => {
      const bindings = aliases.get(name)
      if (bindings) bindings.push(node)
      else aliases.set(name, [node])
    }
    const targets = (n: Node, seen = new Set<string>()): Iterable<string> => {
      if (n.type === 'Identifier') {
        if (seen.has(n.name)) return []
        seen.add(n.name)
        const selectors = new Set<string>()
        for (const binding of aliases.get(n.name) ?? [])
          for (const s of targets(binding, seen)) selectors.add(s)
        return selectors
      }
      if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
        if (member(n) === 'images' && n.object.type === 'Identifier' && n.object.name === 'document')
          return ['img']
        if (n.computed) return targets(n.object, seen)
      }
      if (n.type === 'TSAsExpression' || n.type === 'TSNonNullExpression') return targets(n.expression, seen)
      if (n.type !== 'CallExpression' && n.type !== 'OptionalCallExpression') return []
      if (
        member(n.callee) === 'from' &&
        n.callee.type === 'MemberExpression' &&
        n.callee.object.type === 'Identifier' &&
        n.callee.object.name === 'Array' &&
        n.arguments.length === 1
      )
        return targets(n.arguments[0], seen)
      const value = literal(n.arguments[0])
      if (!value) return []
      switch (member(n.callee)) {
        case 'getElementById':
          return ['#' + value]
        case 'getElementsByClassName':
          return ['.' + value]
        case 'getElementsByTagName':
          return value.toLowerCase() === 'img' ? ['img'] : []
        case 'querySelectorAll':
        case 'querySelector':
        case 'closest':
          return value.split(',')
        default:
          return []
      }
    }
    const computedTarget = (n: Node) => {
      if (n.type === 'Identifier') return computed.get(n.name)
      if (
        n.type === 'CallExpression' &&
        (n.callee.type === 'Identifier' ? n.callee.name : member(n.callee)) === 'getComputedStyle'
      )
        return n.arguments[0]
    }
    const protectPosition = (target?: Node) => {
      if (!target) return
      const selectors = [...targets(target)]
      if (!selectors.length && this.transition) this.positions.add('*')
      for (const s of selectors) {
        const cls = s.match(/\.[\w-]*(?:loader|splash)[\w-]*/i)?.[0]
        if (cls) this.positions.add(cls)
        else if (s.startsWith('#')) this.positions.add('*')
      }
    }
    const read = (el: Node) =>
      uses.push(() => {
        for (const s of targets(el)) this.readers.add(s)
      })
    const indirect = (el: Node) =>
      uses.push(() => {
        for (const s of targets(el)) this.indirect.add(s)
      })
    const gallery = this.swaps?.entry === file ? this.swaps.gallery : undefined
    const slides =
      gallery && /\]\.(?:classList\.add|style\.display)/.test(source) ? this.swaps?.slides : undefined
    const visit = (node: Node) => {
      if (node.type === 'Program' || node.type === 'BlockStatement' || node.type === 'VariableDeclarator')
        slides?.collect(node, source)
      gallery?.collect(node)
      if (node.type === 'StringLiteral' || node.type === 'TemplateLiteral')
        this.selectors(literal(node) ?? '')
      const variable =
        node.type === 'VariableDeclarator'
          ? node.id
          : node.type === 'AssignmentExpression'
            ? node.left
            : undefined
      const value =
        node.type === 'VariableDeclarator'
          ? node.init
          : node.type === 'AssignmentExpression'
            ? node.right
            : undefined
      if (variable?.type === 'ArrayPattern' && value?.type === 'ArrayExpression') {
        for (const [i, left] of variable.elements.entries()) {
          const right = value.elements[i]
          if (left?.type === 'Identifier' && right) remember(left.name, right)
        }
      }
      if (variable?.type === 'Identifier' && value) {
        remember(variable.name, value)
        const el = computedTarget(value)
        if (el) computed.set(variable.name, el)
      }
      if (node.type === 'ForOfStatement' && node.left.type === 'VariableDeclaration') {
        const id = node.left.declarations[0]?.id
        if (id?.type === 'Identifier') remember(id.name, node.right)
      }
      const call = node.type === 'CallExpression' || node.type === 'OptionalCallExpression' ? node : undefined
      const method = call && member(call.callee)
      if (
        call &&
        (call.callee.type === 'MemberExpression' || call.callee.type === 'OptionalMemberExpression')
      ) {
        const receiver = call.callee.object,
          first = call.arguments[0]
        if (
          method === 'addEventListener' &&
          /^transition(end|cancel|start|run)$/i.test(literal(first) ?? '')
        ) {
          uses.push(() => {
            const selectors = [...targets(receiver)]
            if (!selectors.length) this.listeners.add('*')
            for (const s of selectors)
              this.listeners.add(/^\.[\w-]*(?:loader|splash)[\w-]*$/i.test(s) ? s : '*')
          })
        }
        if (
          method === 'forEach' &&
          (first?.type === 'ArrowFunctionExpression' || first?.type === 'FunctionExpression') &&
          first.params[0]?.type === 'Identifier'
        )
          remember(first.params[0].name, receiver)
        if (method === 'getPropertyValue' && literal(first) === 'top')
          uses.push(() => protectPosition(computedTarget(receiver)))
        // These writes cannot be replaced by the simple assignment helper.
        if (
          method === 'assign' &&
          receiver.type === 'Identifier' &&
          receiver.name === 'Object' &&
          first &&
          call.arguments
            .slice(1)
            .some(
              (a) =>
                a.type === 'ObjectExpression' &&
                a.properties.some(
                  (p) =>
                    p.type === 'ObjectProperty' &&
                    (p.key.type === 'Identifier' && !p.computed ? p.key.name : literal(p.key)) === 'src',
                ),
            )
        )
          indirect(first)
        if (
          (method === 'setAttributeNS' || method === 'removeAttributeNS') &&
          literal(call.arguments[1])?.toLowerCase() === 'src'
        )
          indirect(receiver)
        if (method === 'getAttribute' && literal(first)?.toLowerCase() === 'src') read(receiver)
      }
      if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
        const key = member(node)
        if (key === 'top') uses.push(() => protectPosition(computedTarget(node.object)))
        if (key === 'offsetTop') uses.push(() => protectPosition(node.object))
        if (key === 'src' && !assigned.has(node)) read(node.object)
      }
      const left =
        node.type === 'AssignmentExpression' && member(node.left) === 'src'
          ? node.left
          : call &&
              /^(?:set|remove|toggle)Attribute$/.test(method ?? '') &&
              literal(call.arguments[0])?.toLowerCase() === 'src'
            ? call.callee
            : undefined
      if (left?.type === 'MemberExpression' || left?.type === 'OptionalMemberExpression') {
        assigned.add(left)
        uses.push(() => {
          const selectors = [...targets(left.object)]
          for (const selector of selectors) this.writers.add(selector)
          if (call && method !== 'setAttribute') this.swaps?.invalidate()
          else this.swaps?.observe(file, source, node, left.object, selectors)
        })
      }
    }
    return {
      visit,
      finish: () => {
        for (const use of uses) use()
      },
    }
  }

  private preserve(src: string) {
    if (this.urls.has(src)) return true
    for (const entry of this.partial) {
      const part = entry.slice(1)
      if (
        entry[0] === '^' ? src.startsWith(part) : entry[0] === '$' ? src.endsWith(part) : src.includes(part)
      )
        return true
    }
    return false
  }

  image(attrs: Attr[], src?: string, code?: string) {
    const managed =
      (this.indirect.size > 0 && [...this.indirect].some((s) => matches(attrs, s, src))) ||
      attrs.some(
        (a) =>
          /^(?:ref|onerror)$/i.test(a.name) ||
          (/^on/i.test(a.name) &&
            /(?:\.src\s*=|(?:set|remove|toggle)Attribute\s*\()/.test(
              a.value ?? code?.slice(a.start, a.end) ?? '',
            )),
      )
    const selectors = this.writers.size ? [...this.writers].filter((s) => matches(attrs, s, src)) : []
    const mutable = managed || !!selectors.length
    const selector = !!src && this.preserve(src)
    const swap = !managed && !selector ? this.swaps?.match(selectors) : undefined
    // A writer may also read the original URL to derive a key or another
    // filename, even when the encoder only finds a same-width replacement.
    const read = !selector && this.readers.size > 0 && [...this.readers].some((s) => matches(attrs, s, src))
    const preserve = selector || read
    if (mutable || preserve) return { mutable, preserve, read, readOnly: read && !mutable, swap }
  }
}
