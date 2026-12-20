import test from 'node:test'
import assert from 'node:assert/strict'
import { describeCssMapping } from '../dist/css-mapping.js'
import { site } from './ssg.fixture.mjs'

const left = 'assets/one.css',
  right = 'assets/two.css',
  aggregate = 'assets/page.css'
const a = '.one{color:red}',
  b = '.two{color:blue}'
function analyze(text, extra = []) {
  const files = new Map([[left, a], [right, b], [aggregate, text], ...extra])
  const chunk = (fileName, styles, imports = [], dynamicImports = []) => [
    fileName,
    {
      fileName,
      imports,
      dynamicImports,
      viteMetadata: { importedCss: new Set(styles) },
    },
  ]
  const chunks = new Map([
    chunk('router', ['assets/base.css'], [], ['both', 'partial', 'external']),
    chunk('both', [right], ['child', 'router']),
    chunk('partial', [right]),
    chunk('child', [left], ['both']),
    chunk(
      'other',
      extra.map(([name]) => name),
    ),
  ])
  return describeCssMapping(
    [[aggregate], [left, right], [left, undefined, right], [right, left], [left, right]],
    files,
    chunks,
  )
}
test('SSG report distinguishes ordered CSS fragments from their use across dynamic imports', () => {
  const data = analyze('  ' + a + '\n' + b)
  assert.deepEqual(data.composites, [
    {
      file: aggregate,
      pages: 1,
      parts: [
        { file: left, dynamicEdges: 1 },
        { file: right, dynamicEdges: 2 },
      ],
    },
  ])
  assert.equal(data.staticFiles, 3)
  assert.equal(data.clientFiles, 3)
  assert.deepEqual(data.adjacent, [
    {
      left,
      right,
      together: 2,
      otherLeft: 2,
      otherRight: 2,
      dynamicLeft: 1,
      dynamicRight: 2,
      dynamicTogether: 1,
    },
    {
      left: right,
      right: left,
      together: 1,
      otherLeft: 3,
      otherRight: 3,
      dynamicLeft: 2,
      dynamicRight: 1,
      dynamicTogether: 0,
    },
  ])
})
test('ignore ambiguous, partial and repeated fragments and respect the asset directory', () => {
  for (const value of [a + b + 'footer{}', a + a, a]) assert.deepEqual(analyze(value).composites, [])
  assert.deepEqual(analyze(a + b, [['assets/alias.css', a]]).composites, [])
  assert.equal(analyze(a + b, [['other/alias.css', a]]).composites.length, 1)
})
test('the mapping is descriptive in a real SidePages build, including audit mode', async (t) => {
  const f = await site(t)
  const report = await f.run({ report: 'detailed', mode: 'audit' })
  assert.equal(report.cssMapping.staticFiles, 2)
  assert.equal(report.cssMapping.clientFiles, 2)
  assert.equal(report.applied, 0)
  const before = await f.read('dist/first/index.html')
  const disabled = await f.run({ report: 'detailed', mode: 'audit', analyze: { css: false } })
  assert.equal(disabled.cssMapping, undefined)
  assert.equal(await f.read('dist/first/index.html'), before)
})
