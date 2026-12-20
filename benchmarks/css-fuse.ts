// Isolated experiment for one measured graph, no runtime patch of Vite.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import type { Plugin } from 'vite'
type Plan = { file: string; names: string[]; count: number; pages: { file: string; hints: string[] }[] }
const load = (file: string) => readFileSync('../a/' + file, 'utf8')
const base = (f: string) => load('dist/' + f)
export function fuse(group: string): Plugin {
  const { file, names, count, pages } = JSON.parse(readFileSync('plan.json', 'utf8')) as Plan
  assert.equal(names.length, 2)
  assert.equal(base(file).trim(), names.map((n) => base(n).trim()).join(''))
  for (const f of [file, ...names]) assert.match(f, /^assets\/[\w-]+\.css$/)
  const compact = 'klqtunv'.includes(group)
  const redirect = 'dqrtuve'.includes(group)
  const hook = !'kn'.includes(group)
  const mapping = new Set<string>()
  assert.ok(count > 0)
  const safe = 'rtuve'.includes(group)
  const integrity = 'sha384-' + createHash('sha384').update(base(file)).digest('base64')
  const gate = 've'.includes(group)
  const id = 'at-' + file.split('-').pop()!.slice(0, -4)
  const select = 'document.getElementById("' + id + '")'
  const expr = gate
    ? `(l=>l&&(l.dataset.again??=""))(${select})||`
    : safe
      ? `(()=>{try{const l=document.querySelector('link[rel=stylesheet][crossorigin][integrity][href="/${file}"]');return !l.media&&!l.sheet.disabled&&l.sheet.cssRules.length===${count}}catch{return false}})()?"/${file}#again":`
      : 'document.querySelector(\'link[rel=stylesheet][href="/' +
        file +
        '"]\')?.sheet?.cssRules.length===' +
        count +
        '?"/' +
        file +
        '#again":'
  // This trial needs one ordered async import site. Assert it against the
  // deployment manifest, then operate on its JS import expression before bundling.
  const mf = JSON.parse(base('.vite/manifest.json')) as Record<
    string,
    { name: string; css?: string[]; dynamicImports?: string[] }
  >
  const owners = Object.keys(mf).filter((k) => mf[k].css?.includes(names[1]))
  assert.equal(owners.length, 1)
  const hosts = Object.values(mf).filter((v) => v.dynamicImports?.includes(owners[0]))
  assert.equal(hosts.length, 1)
  let applied = 0
  const guard = `
 let pendingReapply
 function replayMerged(){
   const l=${select}
   if(!l || l.dataset.again!=null || l.media || !l.integrity || l.crossOrigin===null || !l.sheet || l.sheet.disabled || l.sheet.cssRules.length!==${count})return
   return pendingReapply??=new Promise(resolve=>{
     const c=l.cloneNode()
     c.removeAttribute('id')
     c.href+='#again'
     c.onload=()=>{
       if(l.dataset.again!=null)c.remove()
       else l.dataset.again=c.href
       resolve()
     }
     c.onerror=()=>{c.remove();resolve()}
     document.head.append(c)
   })
 }`
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([group, expr, names]))
    .digest('hex')
  return {
    name: 'css-fuse-experiment',
    enforce: 'post',
    config() {
      return {
        ...(compact
          ? {
              build: {
                rolldownOptions: {
                  output: {
                    chunkFileNames(chunk: { name: string; isDynamicEntry: boolean; isEntry: boolean }) {
                      return chunk.name.length > 10 &&
                        (!'unv'.includes(group) || (!chunk.isEntry && !chunk.isDynamicEntry))
                        ? 'assets/[hash].js'
                        : 'assets/[name]-[hash].js'
                    },
                  },
                },
              },
            }
          : {}),
        ...(hook
          ? {
              experimental: {
                renderBuiltUrl(name: string, ctx: { hostType: string; ssr: boolean; hostId: string }) {
                  if (ctx.hostType !== 'js' || ctx.ssr || !name.startsWith('assets/')) return
                  if (redirect && names.includes(name)) {
                    mapping.add(name)
                    return { runtime: expr + JSON.stringify('/' + name) }
                  }
                },
              },
            }
          : {}),
      }
    },
    transform(code, path) {
      if (!gate || !path.endsWith('/' + hosts[0].name + '.tsx')) return
      const tree = this.parse(code)
      const targets: { start: number; end: number }[] = []
      JSON.stringify(tree, (_, node) => {
        if (node?.type === 'ImportExpression' && node.source.value?.split('/').pop() === mf[owners[0]].name)
          targets.push(node)
        return node
      })
      assert.equal(targets.length, 1)
      const { start, end } = targets[0]
      applied++
      return {
        code:
          code.slice(0, start) +
          '(await replayMerged(),' +
          code.slice(start, end) +
          ')' +
          code.slice(end) +
          '\n' +
          guard,
        map: null,
      }
    },
    augmentChunkHash(chunk) {
      if (hook && chunk.dynamicImports.length) return fingerprint
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (this.environment.name !== 'client') return
        const read = (name: string) => {
          const item = bundle[name]
          assert.ok(item?.type === 'asset', name)
          return Buffer.from(item.source).toString()
        }
        for (const f of [file, ...names]) assert.equal(read(f), base(f))
        if (gate) assert.equal(applied, 1)
        if (redirect) assert.deepEqual(mapping, new Set(names))
        const chunks = Object.values(bundle).filter((x) => x.type === 'chunk')
        let hints = 0
        // Custom URLs make the package withhold preload hints. Reproduce A's
        // exact hints from the deployed markup for an otherwise fair comparison.
        if (hook)
          for (const page of pages) {
            const applied = page.hints
            if (!applied.length) continue
            const html = read(page.file)
            const entry = html.match(/<script type="module" src="\/([^"]+)"/)?.[1]
            assert.ok(entry)
            const graph = new Set([entry])
            for (const id of graph) {
              const item = bundle[id]
              if (item?.type === 'chunk') for (const dep of item.imports) graph.add(dep)
            }
            const tags = applied.map((from) => {
              const matches = chunks.filter(
                (c) => graph.has(c.fileName) && 'assets/' + c.name === from.slice(0, -12),
              )
              assert.equal(matches.length, 1, from + ' ' + matches.map((c) => c.fileName))
              const tag = '<link rel="modulepreload" crossorigin href="/' + matches[0].fileName + '">'
              assert.ok(!html.includes(tag))
              hints++
              return tag
            })
            const out = bundle[page.file]
            assert.ok(out.type === 'asset')
            out.source = html.replace('</head>', tags.join('') + '</head>')
          }
        if (hook)
          assert.equal(
            hints,
            pages.reduce((n, page) => n + page.hints.length, 0),
          )
        if (safe) {
          const link = '<link rel="stylesheet" href="/' + file + '">'
          const next =
            '<link ' +
            (gate ? 'id="' + id + '" ' : '') +
            'crossorigin integrity="' +
            integrity +
            '" rel="stylesheet" href="/' +
            file +
            '">'
          let affected = 0
          for (const page of pages) {
            const item = bundle[page.file]
            const html = read(page.file)
            if (item?.type === 'asset' && html.includes(link)) {
              assert.equal(html.split(link).length, 2)
              item.source = html.replace(link, next)
              affected++
            }
          }
          assert.equal(affected, pages.filter((p) => base(p.file).includes(link)).length)
        }
        writeFileSync(
          'fuse.json',
          JSON.stringify(
            {
              group,
              file,
              names,
              hints,
              mapping: [...mapping],
              chunks: chunks.map((c) => ({
                file: c.fileName,
                name: c.name,
                imports: c.imports,
                modules: c.moduleIds.map((m) => m.replace(process.cwd(), '<root>')),
              })),
            },
            null,
            2,
          ),
        )
      },
    },
  }
}
