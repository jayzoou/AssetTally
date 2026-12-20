import test from 'node:test'
import { join } from 'node:path'
import { defaultRoot } from '../dist/columns.js'
import { prepareBridges } from '../dist/bridges.js'
import assert from 'node:assert/strict'
import { fixture, containerFixture } from './fixtures.mjs'
import { configure } from '../dist/config.js'
import { moduleSheets, loadSheets, inferLayout } from '../dist/layout.js'
import { htmlSites, vueSites, jsxFrames, jsxSites } from '../dist/sources.js'

for (const kind of ['html', 'react', 'vue'])
  for (const mode of ['grid', 'flex']) {
    test(
      kind + ' production ' + mode + ' subtracts gutters before dividing and respects manual settings',
      async (t) => {
        const f = await fixture(kind)
        t.after(f.clean)
        await containerFixture(f, kind, mode)
        const image = async (images = {}) =>
          (await f.run({ images })).references.find((x) => x.kind === 'img')
        const row = await image()
        assert.equal(row.layout.geometry.mode, mode)
        assert.equal(
          row.sizes,
          mode === 'grid'
            ? '(min-width: 720px) min(calc(33.33333vw - 21.33333px), 285.33333px), min(calc(50vw - 22px), 438px)'
            : '(min-width: 720px) min(calc(50vw - 32px), 428px), min(calc(50vw - 30px), 430px)',
        )
        assert.equal(row.layout.geometry.mobileWidth, mode === 'grid' ? 186 : 178)
        assert.equal(row.layout.geometry.wideWidth, mode === 'grid' ? 193 : 185)
        assert.ok(row.widths.includes(mode === 'grid' ? 592 : 560))
        assert.ok(row.widths.includes(mode === 'grid' ? 384 : 368))
        assert.equal(row.layout.reserve, true)
        const fallback = await image({ containerSizes: false, widths: [320] })
        assert.equal(fallback.sizes, '100vw')
        assert.equal(fallback.layout.geometry, undefined)
        assert.equal((await image({ sizes: '160px', widths: [160] })).layout, undefined)
      },
    )
  }

const layout = async (
  style,
  wrapper = '<div class="row"><div class="item"><img class="hero"></div><div class="item"></div></div>',
) => {
  const site = htmlSites(wrapper).sites[0]
  const sheets = await loadSheets('', '', {}, async () => {}, [], ['.hero{width:100%;height:auto}' + style])
  return inferLayout(site, sheets)
}
test('sample the actual CSS branch on both sides of the wide phone breakpoint', async () => {
  const hint = await layout(
    '.row{width:100%;display:grid;grid-template-columns:repeat(2,1fr);gap:16px}.item{min-width:0}@media(min-width:420px){.row{grid-template-columns:repeat(3,1fr)}}',
  )
  assert.equal(hint.geometry.compactWidth, 176)
  assert.equal(hint.geometry.mobileWidth, 200)
  assert.equal(hint.geometry.wideWidth, 133)
})
test('content and border boxes, nested caps, rem units and max-width media', async () => {
  assert.throws(() => configure({ images: { containerSizes: 'yes' } }), /containerSizes/)
  assert.equal(
    (
      await layout(
        'html{font-size:14px}.row{box-sizing:border-box;width:100%;max-width:700px;padding:1rem;border:2px solid blue}.item{width:50%}',
      )
    ).sizes,
    'min(calc(50vw - 16px), 334px)',
  )
  assert.equal(
    (
      await layout(
        '.row{width:100%;padding:20px;max-width:900px}.item{padding-inline:4px 8px;margin:4px auto}',
      )
    ).sizes,
    'min(calc(100vw - 12px), 888px)',
  )
  assert.equal(
    (
      await layout(
        '.row{display:grid;grid-template-columns:1fr 1fr;column-gap:16px}.item{min-width:0}@media (max-width:620px){.row{display:block}}',
      )
    ).sizes,
    '(max-width: 620px) 100vw, calc(50vw - 8px)',
  )
  assert.equal(
    (await layout('.row{padding-left:10px;padding-right:20px}.item{margin-inline:2px}')).sizes,
    'calc(100vw - 34px)',
  )
})
test('dynamic children, spans, conflicting cascades and intrinsic minimums keep the safe viewport estimate', async () => {
  const grid = '.row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}'
  const flex = '.row{display:flex}.item{flex:1;min-width:0}'
  for (const css of [
    grid + '.item{grid-column:1/-1}',
    grid + '.row{gap:var(--g)}',
    grid + '.item{transform:scale(1.2)}',
    '.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(5px,1fr))}',
    '.row{display:grid;grid-template-columns:1fr 1fr}',
    '.row{display:flex}.item{flex:1}',
    flex + '.row{flex-wrap:wrap}',
    flex + '.row{flex-direction:var(--dir)}',
    grid + '.row > * {grid-column:span 2}',
    flex + '.item{max-width:800px}',
    flex + '.item:first-child{flex:2}',
    flex + '.item{flex-basis:50%}',
    '.row{padding:10px}.row{padding:2px}',
    '.row{padding:10px;margin:0 -10px}',
    '@media(min-width:640px){.row{padding:20px}}.row{padding:10px}',
    'div.row{padding:10px}@media(min-width:600px){.row{padding:30px}}',
    '.row{padding:4px}@container panel (min-width:600px){.row{padding:16px}}',
  ]) {
    assert.equal((await layout(css)).sizes, '100vw', css)
  }
  const sheets = await loadSheets('', '', {}, async () => {}, [], ['.hero{width:100%}' + flex])
  for (const src of [
    '<div class="row"><div class="item"><img class="hero"/></div><div v-if="show" class="item"/></div>',
    '<div :class="classes"><img class="hero"/></div>',
  ]) {
    const site = vueSites('<template>' + src + '</template>', 'App.vue')[0]
    assert.equal(inferLayout(site, sheets).sizes, '100vw')
  }
  let frames
  const jsx = jsxSites(
    '<div className="row"><div className="item"><img className="hero"/></div>{list.map(view)}</div>',
    true,
    undefined,
    (ast) => {
      frames = jsxFrames(ast)
    },
  )[0]
  jsx.frame = frames.get(jsx.elementStart)
  assert.equal(inferLayout(jsx, sheets).sizes, '100vw')
})

test('static Tailwind grid and gutters follow the rem size of a local Sass entry', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put('app.scss', "@use './_theme';")
  await f.put('_theme.scss', 'html {font-size:14px;}\n@use "./app.scss";')
  const sheets = await moduleSheets(
    f.root,
    join(f.root, 'main.ts'),
    "import './app.scss'",
    {},
    async () => {},
    true,
  )
  sheets.push({ rules: [], utilities: true, preflight: true, screens: new Map([['md', '768px']]) })
  const site = vueSites(
    '<template><div class="px-6"><section class="grid grid-cols-2 gap-4 md:grid-cols-3"><div><img class="w-full"/></div></section></div></template>',
    'Card.vue',
  )[0]
  const hint = inferLayout(site, sheets)
  assert.equal(hint.geometry.mode, 'grid')
  assert.equal(hint.sizes, '(min-width: 768px) calc(33.33333vw - 23.33333px), calc(50vw - 28px)')
})
test('a single JSX call through a named re-export can supply gutters, reuse cancels the hint', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  const entry = join(f.root, 'main.tsx')
  const child = join(f.root, 'Photo.tsx')
  await f.put('Photo.tsx', 'export default ()=> <img src="/hero.png" className="w-full" />')
  await f.put('barrel.ts', "export {default as Picture} from './Photo.tsx'")
  await f.put('theme.ts', "export default {wrap:'px-6'}")
  const read = async (second) => {
    await f.put(
      'main.tsx',
      "import {Picture} from './barrel.ts';import styles from './theme.ts';export default ()=> <div className={styles.wrap}><Picture/>" +
        second +
        '</div>',
    )
    const sheets = [{ rules: [], preflight: true, utilities: true, screens: new Map() }]
    const ctx = {
      config: { root: f.root },
      options: configure({}),
      bridges: { parents: new Map(), coverParents: new Map(), styles: new Map(), pending: new Set() },
      styles: { global: sheets },
    }
    await prepareBridges(ctx, [entry], async (url) => join(f.root, url))
    const parent = ctx.bridges.parents.get(child)
    if (!parent) return parent
    let frames, root
    const img = jsxSites(await f.read('Photo.tsx'), true, undefined, (ast) => {
      frames = jsxFrames(ast)
      root = defaultRoot(ast)
    })[0]
    assert.equal(root, img.elementStart)
    img.frame = frames.get(img.elementStart)
    img.frame.parent = parent
    return inferLayout(img, sheets).sizes
  }
  assert.equal(await read(''), 'calc(100vw - 48px)')
  assert.equal(await read('<Picture/>'), null)
})
