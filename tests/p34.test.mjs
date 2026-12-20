import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { stat, utimes, mkdir, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
import { fixture } from './fixtures.mjs'
import { sharedTheme } from '../dist/scss-cache.js'
import { jsxElements, jsxFrames, program, vueSites } from '../dist/sources.js'
import assetTally from '../dist/index.js'

const prefix = '@import "/theme.scss";'
const css = { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } }
async function setup(t) {
  const f = await fixture('vue')
  t.after(f.clean)
  if (process.env.ASSETTALLY_TEST_SASS) {
    await mkdir(join(f.root, 'node_modules'), { recursive: true })
    await symlink(process.env.ASSETTALLY_TEST_SASS, join(f.root, 'node_modules/sass'), 'dir')
  }
  try {
    createRequire(join(f.root, 'package.json')).resolve('sass')
  } catch {
    return t.skip('Sass unavailable')
  }
  await f.put(
    'theme.scss',
    '@import "./vars"; @mixin box { color:$ink; @media(max-width:600px){width:42px} }',
  )
  await f.put('_vars.scss', '/** Palette **/ $ink: red;')
  return f
}
// Use the live config inside Vite's own build so each root gets its
// own Sass resolver instead of preprocessCSS's shared fallback worker.
async function probe(f, visit, style = css) {
  let config, result
  await build({
    configFile: false,
    root: f.root,
    css: style,
    logLevel: 'silent',
    build: { write: false, cssMinify: true },
    plugins: [
      ...f.plugins(),
      {
        name: 'theme-probe',
        configResolved(c) {
          config = c
        },
        async generateBundle() {
          result = await visit({
            config,
            options: { cache: true },
            batchThemes: true,
            encoder: {
              analysis: {
                async get() {
                  return true
                },
                put() {},
              },
            },
          })
        },
      },
    ],
  })
  return result
}
const run = (f, ctx, body, i = 0) =>
  sharedTheme(ctx, prefix + body, join(f.root, 'View' + i + '.vue') + '?vue&type=style&index=0&lang.scss')
async function batch(f, ctx) {
  // The first import-only block establishes a verified theme.
  await run(f, ctx, '')
  return Promise.all(Array.from({ length: 6 }, (_, i) => run(f, ctx, '.card' + i + '{@include box;}', i)))
}
test('Sass batches use the live transitive theme, keep each selector separate and discard prior build facts', async (t) => {
  const f = await setup(t)
  if (!f) return
  const rows = await probe(f, async (ctx) => {
    const results = await batch(f, ctx)
    assert.equal(ctx.themeBatches, 1)
    return results
  })
  for (const [i, r] of rows.entries()) {
    assert.ok(r?.batched)
    assert.match(r.code, /color: red/)
    assert.match(r.code, /width: 42px/)
    assert.deepEqual([...new Set(r.code.match(/\.card\d/g))], ['.card' + i])
    assert.doesNotMatch(r.code, /assettally-split/)
    assert.ok(r.deps.includes(join(f.root, '_vars.scss')))
  }
  const path = join(f.root, '_vars.scss')
  const time = await stat(path)
  await f.put('_vars.scss', '/** Palette **/ $ink: tan;')
  await utimes(path, time.atime, time.mtime)
  const changed = await probe(f, (ctx) => batch(f, ctx))
  assert.ok(changed.every((r) => r?.code.includes('color: tan')))
  await f.put('_vars.scss', '$ink: red; .real{color:blue}')
  assert.ok((await probe(f, (ctx) => batch(f, ctx))).every((x) => !x))
})
test('Sass batches skip custom transforms, mutable globals and selector extension', async (t) => {
  const f = await setup(t)
  if (!f) return
  const custom = await probe(f, (ctx) => batch(f, ctx), {
    preprocessorOptions: { scss: { additionalData: (code) => code } },
  })
  assert.ok(custom.every((x) => !x))
  for (const value of ['$ink: blue !global;', '$ink:blue; %hidden { @extend .card1 !optional; }']) {
    await f.put('_vars.scss', value)
    assert.ok((await probe(f, (ctx) => batch(f, ctx))).every((x) => !x))
  }
})
test('Sass dynamic syntax, small groups and failures fall back without poisoning the next group', async (t) => {
  const f = await setup(t)
  if (!f) return
  await probe(f, async (ctx) => {
    for (const body of [
      '.a{color:$ink}',
      '.a{width: url(./path.jpg); color:$ink}',
      '.a{color:$ink; position:fixed}',
      '.x{color:v-bind(color);background:$ink}',
      '$ink:green;.b{color:$ink}',
      '.a{@extend .b}',
      '.a{color:$ink} .b{',
      '.a{color:$ink;/*xx*/}',
    ]) {
      assert.equal(await run(f, ctx, body), undefined, body)
    }
    const bad = await Promise.all([0, 1, 2].map((i) => run(f, ctx, '.bad' + i + '{color:$missing}', i)))
    assert.ok(bad.every((x) => !x))
    assert.ok((await batch(f, ctx)).every((x) => x?.batched))
  })
})
test('Vue scoped Sass output matches the standard pipeline across theme edits and config changes', async (t) => {
  const f = await setup(t)
  if (!f) return
  const names = Array.from({ length: 12 }, (_, i) => 'Item' + i)
  for (const n of names)
    await f.put(
      n + '.vue',
      '<template><div class="' +
        n +
        '">label</div></template><style scoped lang="scss">' +
        prefix +
        '.' +
        n +
        '{ @include box; }</style>',
    )
  await f.put(
    'App.vue',
    '<script setup>\n' +
      names.map((n) => 'import ' + n + ' from "./' + n + '.vue"').join('\n') +
      '\n</script><template><main><img src="/hero.png">' +
      names.map((n) => '<' + n + '/>').join('') +
      '</main></template>',
  )
  const run = (extra = {}, opts = {}) => f.run({ images: {}, ...opts }, { css, ...extra })
  const styles = async () =>
    (
      await Promise.all(
        (await f.files()).filter((s) => s.endsWith('.css')).map((file) => f.read('dist/' + file)),
      )
    ).join('')
  const first = await run()
  assert.equal(first.buildTier, 'graph')
  const warm = await run()
  const compiled = await styles()
  assert.match(compiled, /\.Item11\[data-v-/)
  assert.doesNotMatch(compiled, /assettally-split/)
  assert.equal(first.buildId, warm.buildId)
  assert.equal((await run({}, { cache: false })).batchedStyles, 0)
  assert.equal(await styles(), compiled)
  await f.put('_vars.scss', '$ink: yellow;')
  await run()
  assert.notEqual(await styles(), compiled)
  assert.equal((await run({ build: { sourcemap: true } })).batchedStyles, 0)
})
test('JSX layout reuses node indexes but caller edits and rewritten modules cannot share frames', () => {
  const code = 'import X from "./Card";export default ()=><main className="a"><X/><img src="/a.png"/></main>'
  const ast = program(code, false, true)
  const items = jsxElements(ast)
  assert.equal(items, jsxElements(ast))
  assert.equal(items.length, 3)
  const first = jsxFrames(ast)
  first.get(items[0].start).item.attrs[0].value = 'stale'
  assert.equal(jsxFrames(ast).get(items[0].start).item.attrs[0].value, 'a')
  const other = program(code.replace('<X/>', ''), false, true)
  assert.equal(jsxElements(other).length, 2)
  assert.notEqual(jsxElements(other), items)
})
test('Vue slot boundaries exclude inherited values but not local collections', () => {
  const sites = vueSites(
    '<script setup>const rows=[]</script><template><List><template #item="row"><div><img :src="row.image"/></div></template></List><img v-for="row in rows" :src="row.image"/></template>',
    'App.vue',
  )
  assert.deepEqual(
    sites.map((s) => !!s.slot),
    [true, false],
  )
})
test('direct Vue reachability resolves dynamic imports without loading JSX visitors', () => {
  const path = new URL('../dist/hero.js', import.meta.url).href
  const out = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
 import {createRequire} from 'node:module'
 import {warmDirectHero} from '${path}'
 const seen=[]
 const src=new Map([['/main.js','const load=()=>import("./Hero.vue");/*import("./OtherHero.vue")*/']])
 await warmDirectHero({bridges:{},options:{priority:false}},'/main.js',src,['/Hero.vue',''],async s=>{seen.push(s);return '/Hero.vue'})
 console.log(JSON.stringify([seen,Object.keys(createRequire(import.meta.url).cache).some(s=>s.includes('/@babel/types/'))]))
 `,
    ],
    { encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(out), [['./Hero.vue'], false])
})
test('Vite code filter retains every family of supported transforms', () => {
  const rule = assetTally().transform.filter.code
  for (const code of [
    '<img src="a.png">',
    '<Avatar/>',
    'background:url(a.png)',
    'div{position:fixed}',
    'innerWidth',
    'fetch("x.json")',
    'el.src = x',
    '@import "/x.scss";',
    'no-assettally',
  ])
    assert.ok(rule.test(code), code)
  for (const code of ['export const count = 42', 'body{color:red}']) assert.equal(rule.test(code), false)
})
