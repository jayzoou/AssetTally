import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, symlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { build } from 'vite'
import { fixture } from './fixtures.mjs'
import { BuildClock } from '../dist/timing.js'
import { Screens, writeHtml } from '../dist/html-report.js'
import { sharedTheme } from '../dist/scss-cache.js'
import { reliability } from '../dist/reliability.js'

test('phase attribution charges concurrent waits once and preserves earlier snapshots', () => {
  let now = 0
  const c = new BuildClock(0, () => now)
  now = 2
  c.next('modules')
  const outer = c.enter('transform')
  now = 3
  const end = c.enter('runtimeLayouts')
  now = 5
  const sass = c.enter('runtimeSass')
  now = 6
  const image = c.enter('imageRequests')
  now = 10
  const mid = c.snapshot()
  now = 12
  c.next('drain')
  now = 15
  sass()
  end()
  now = 18
  image()
  outer()
  end()
  now = 20
  const final = c.snapshot()
  assert.deepEqual(mid.attribution.modules, { otherTracked: 1, layout: 2, sass: 1, concurrent: 4 })
  assert.deepEqual(final.attribution.drain, { concurrent: 3, images: 3, untracked: 2 })
  assert.equal(final.pending, 0)
  for (const [k, v] of Object.entries(final.phases))
    assert.equal(
      Object.values(final.attribution[k]).reduce((a, b) => a + b, 0),
      v,
    )
})

test('offline report escapes page text, does not invent a baseline, and only embeds matching local PNG files', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const screens = new Screens()
  const data = await import('node:fs/promises').then((fs) => fs.readFile(join(f.root, 'source.png')))
  const digest = createHash('sha256').update(data).digest('hex')
  await f.put('viewport-0.png', data)
  assert.equal(await screens.get(f.root, 0, digest), data.toString('base64'))
  assert.equal(await screens.get(f.root, 0, 'a'.repeat(64)), undefined)
  await symlink(join(f.root, 'source.png'), join(f.root, 'viewport-1.png'), 'file')
  assert.equal(await screens.get(f.root, 1, digest), undefined)
  const payload = '</div><script>alert("x")</script>'
  const metrics = { bytes: 4096, afterBytes: 9000, imageBytes: 1024, fcp: 90, lcp: 120, cls: 0 }
  const samples = [
    {
      before: { ...metrics, requests: [{ path: payload, bytes: 19 }] },
      after: { bytes: 9000 },
      mocked: [],
      blocked: [payload],
    },
  ]
  const page = {
    metrics,
    route: payload,
    issues: [],
    reasons: [payload],
    viewport: { width: 360, height: 720 },
    samples,
    reliability: reliability(samples, false),
  }
  await writeHtml(
    f.root,
    {
      status: 'inconclusive',
      pages: [page, page],
      environment: {
        platform: 'linux',
        arch: 'arm64',
        browser: '1',
        mobile: { untilWidth: 600, latencyMs: 80, downBytesSec: 500000, cpu: 4 },
        simulation: 'mock',
      },
    },
    screens,
  )
  const doc = await f.read('report.html')
  assert.doesNotMatch(doc, /<script|Improved|Regressed|NaN|Infinity/)
  assert.match(doc, /&lt;script&gt;/)
  assert.match(doc, /default-src 'none'/)
  assert.match(doc, /Current measurements only/)
  assert.match(doc, /Simulated responses/)
  assert.match(doc, /#view-1/)
})

for (const kind of ['react', 'vue', 'html'])
  test(kind + ' reports have disjoint attribution without enabling browser verification', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const { timings } = await f.run()
    for (const [k, v] of Object.entries(timings.phases))
      assert.ok(Math.abs(v - Object.values(timings.attribution[k] ?? {}).reduce((a, b) => a + b, 0)) < 0.001)
    await assert.rejects(f.read('.assettally/report.html'), { code: 'ENOENT' })
  })

test('standalone Sass replays emitted theme CSS, rechecks dependencies and rejects unsafe suffixes', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  if (process.env.ASSETTALLY_TEST_EMBEDDED) {
    await mkdir(join(f.root, 'node_modules'), { recursive: true })
    await symlink(process.env.ASSETTALLY_TEST_EMBEDDED, join(f.root, 'node_modules/sass-embedded'), 'dir')
  }
  const prefix = '@import "/theme.scss";'
  await f.put('theme.scss', '@import "./palette"; .base {color:$ink;} .another {color:$ink;}')
  await f.put('_palette.scss', '$ink:red;')
  async function run() {
    let config, result
    await build({
      root: f.root,
      logLevel: 'silent',
      configFile: false,
      build: { write: false, cssMinify: true },
      css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } },
      plugins: [
        ...f.plugins(),
        {
          name: 'test-live-sheets',
          configResolved(c) {
            config = c
          },
          async buildStart() {
            const ctx = {
              config,
              runtime: { schedule: 'cached' },
              options: { cache: true },
              encoder: { analysis: { get: async () => false, put() {} } },
            }
            const sheet = (suffix, n = 0) =>
              sharedTheme(ctx, prefix + suffix, join(f.root, 'part' + n + '.scss'))
            assert.equal(await sheet('.test{display:block}'), undefined)
            const literal = await sheet('.test{display:block}', 1)
            const blocks = await Promise.all([2, 3, 4].map((i) => sheet('.test' + i + '{color:$ink}', i)))
            for (const invalid of [
              '.a{@extend .base}',
              '$ink:blue !global;',
              '.a{background:url(pic.png)}',
              '@import "extra";',
            ])
              assert.equal(await sheet(invalid), undefined)
            result = [literal, ...blocks]
          },
        },
      ],
    })
    return result
  }
  const first = await run()
  if (!process.env.ASSETTALLY_TEST_EMBEDDED && !first[0]) {
    assert.ok(first.every((x) => !x))
    return
  }
  for (const x of first) assert.match(x.code, /\.base\s*\{\s*color: red/)
  assert.ok(first.slice(1).every((x) => x.batched))
  await f.put('_palette.scss', '$ink:blue;')
  for (const x of await run()) assert.match(x.code, /color: blue/)
  await f.put('_palette.scss', '$ink:blue; .leak {background:url(leak.png)}')
  assert.ok((await run()).every((x) => !x))
})
