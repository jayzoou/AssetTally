import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fixture, componentFixture, photo } from './fixtures.mjs'
import { entryStyle, styleSample } from './p20.fixture.mjs'
import { configure } from '../dist/config.js'
import { inlineEntry } from '../dist/entry-style.js'
import { AnalysisCache } from '../dist/analysis-cache.js'
import assetTally from '../dist/index.js'
for (const kind of ['react', 'vue']) {
  test(kind + ' waits for shared image plans before transforming callers and leaves', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await componentFixture(f, kind)
    const entry = kind === 'react' ? 'main.tsx' : 'main.ts'
    const path = kind === 'react' ? './Picture' : './Picture.vue'
    await f.put(entry, "import '" + path + "'\n" + (await f.read(entry)))
    const expected = await f.read(entry)
    const cold = await f.run()
    assert.equal(cold.componentImages.responsive, 2)
    assert.equal(cold.concurrentPlans, 2)
    const warm = await f.run()
    assert.equal(warm.encoded, 0)
    assert.equal(warm.buildId, cold.buildId)
    assert.equal((await f.run({ cache: false })).buildId, cold.buildId)
    assert.equal(await f.read(entry), expected)
    await photo(join(f.root, 'source.png'), '#6144ff')
    assert.notEqual((await f.run()).buildId, cold.buildId)
    assert.equal((await f.run({ images: { componentResponsive: false } })).concurrentPlans, 0)
  })
  test(kind + ' invalidates negative component facts without skipping native image changes', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    const vue = kind === 'vue'
    const name = vue ? 'Page.vue' : 'Page.tsx'
    const original = vue
      ? '<script setup>import Label from "./Label.vue";const title="hello"</script><template><Label :text="title"/><img src="/hero.png"/></template>'
      : 'import Label from "./Label";const label="hello";export default function Page(){return <><Label text={label}/><img src="/hero.png"/></>}'
    await f.put(name, original)
    await f.put(
      vue ? 'Label.vue' : 'Label.tsx',
      vue
        ? '<template><span>label</span></template>'
        : 'export default function Label(props){return <span>{props.text}</span>}',
    )
    if (vue)
      await f.put(
        'App.vue',
        '<script setup>import Page from "./Page.vue"</script><template><Page/></template>',
      )
    else
      await f.put(
        'main.tsx',
        'import Page from "./Page";import{createRoot}from"react-dom/client";createRoot(document.querySelector("#app")!).render(<Page/>)',
      )
    const cold = await f.run()
    const warm = await f.run()
    assert.ok(warm.moduleAnalysisSkips > 0)
    assert.equal(warm.buildId, cold.buildId)
    assert.equal((await f.run({ cache: false })).moduleAnalysisSkips, 0)
    await photo(join(f.root, 'public/hero.png'), '#688112')
    assert.notEqual((await f.run()).buildId, cold.buildId)
    const changed = original.replace('/hero.png', '/alternate.png')
    await photo(join(f.root, 'public/alternate.png'), '#812269')
    const rewritten = await f.run(
      {},
      {
        plugins: [
          {
            name: 'prior-transform',
            enforce: 'pre',
            transform(code, id) {
              if (id.endsWith('/' + name)) return changed
            },
          },
          ...f.plugins(),
          assetTally({ report: 'detailed' }),
        ],
      },
    )
    assert.ok(rewritten.references.some((r) => r.asset === 'public/alternate.png'))
    assert.equal(await f.read(name), original)
  })
  test(kind + ' and HTML templates respect high priority resources discovered after entry CSS', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await entryStyle(f, kind)
    const html = (await f.read('index.html')).replace(
      '</body>',
      '<img fetchpriority="high" src="/hero.png"></body>',
    )
    await f.put('index.html', html)
    const run = async (options) =>
      (await f.run({ images: false, ...options }, { build: { manifest: false } })).renderBlocking
    await f.put('delay.css', styleSample(1340))
    const single = await run()
    assert.equal(single.styleDecision.action, 'inline')
    assert.equal(single.styleDecision.reason, 'late-image')
    assert.equal(single.styleDecision.budgetBytes, 30000)
    const two = html.replace('</body>', '<img fetchpriority="high" src="/second.png"></body>')
    await f.put('index.html', two)
    await photo(join(f.root, 'public/second.png'))
    const a = await run()
    assert.equal(a.styleDecision.action, 'external')
    assert.equal(a.styleDecision.reason, 'late-resource')
    assert.equal(a.inlinedStyle, undefined)
    assert.ok((await run({ inlineCss: true })).inlinedStyle)
    assert.equal((await run({ inlineCss: false })).styleDecision, undefined)
    assert.equal(await f.read('index.html'), two)
  })
}
test('a template-only public hero overlaps encoding with compilation and honors opt-outs and rebuilt input', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put(
    'App.vue',
    '<script setup>import HeroWidget from "./HeroWidget.vue"</script><template><HeroWidget/></template>',
  )
  const file = 'HeroWidget.vue'
  const template = '<template><img src="/hero.png" width="240" alt="hero"/></template>'
  await f.put(file, template)
  const cold = await f.run()
  assert.equal(cold.earlyImages, 1)
  assert.ok(cold.reusedPlans > 0)
  const warm = await f.run()
  assert.equal(warm.encoded, 0)
  assert.equal(warm.buildId, cold.buildId)
  assert.equal((await f.run({ mode: 'audit' })).earlyImages, 0)
  assert.equal((await f.run({ exclude: 'public/**' })).earlyImages, 0)
  for (const attr of ['no-assettally', 'sizes="20vw"', 'v-if="true"', 'loading="lazy"']) {
    await f.put(file, template.replace('<img ', '<img ' + attr + ' '))
    assert.equal((await f.run()).earlyImages, 0, attr)
  }
  await f.put(file, template)
  await photo(join(f.root, 'public/next.png'), '#542398')
  const result = await f.run(
    {},
    {
      plugins: [
        {
          name: 'before',
          enforce: 'pre',
          transform(code, id) {
            if (id.endsWith('/' + file)) return code.replace('hero.png', 'next.png')
          },
        },
        ...f.plugins(),
        assetTally({ report: 'detailed' }),
      ],
    },
  )
  assert.ok(result.references.some((x) => x.asset === 'public/next.png'))
  assert.ok(!result.references.some((x) => x.asset === 'public/hero.png'))
})
test('CSS estimates recheck the entry, metadata, user hints and preload location on every build', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const css = 'assets/site-abcdefgh.css'
  const tag = '<link rel="stylesheet" crossorigin href="/' + css + '">'
  const image = '<link rel="preload" as="image" href="/hero.png">'
  const meta = '<meta name="viewport" content="width=device-width">'
  const module = '<script type="module" crossorigin src="/entry.js"></script>'
  const cache = new AnalysisCache(f.root, true)
  async function check(before, after, owned = false, size = 0, count = 960) {
    const head = '<html><head>' + before + tag
    const page = {
      type: 'asset',
      fileName: 'index.html',
      source: head + after + '</head><body></body></html>',
    }
    const bundle = {
      'index.html': page,
      [css]: { type: 'asset', fileName: css, source: styleSample(count) },
      'entry.js': { type: 'chunk', fileName: 'entry.js', code: 'x'.repeat(size), isEntry: true },
    }
    const ctx = {
      enabled: true,
      critical: {
        page: 'index.html',
        imageHint: owned ? { at: page.source.indexOf(image), tags: image } : undefined,
      },
      encoder: { analysis: cache },
      config: { root: f.root, base: '/', build: {}, server: {}, preview: {} },
      options: configure(),
    }
    await inlineEntry(ctx, bundle)
    const d = ctx.critical.styleDecision
    assert.equal(Boolean(bundle[css]), d.action === 'external')
    if (after.includes(image)) assert.equal(page.source.split(image).length, 2)
    return { html: page.source, ...d }
  }
  const moved = await check(meta, image, true)
  assert.equal(moved.advancedHint, true)
  assert.ok(moved.html.indexOf(image) > moved.html.indexOf(meta))
  assert.ok(moved.html.indexOf(image) < moved.html.indexOf('<style>'))
  assert.equal((await check(meta, image)).action, 'external')
  assert.equal((await check('', meta + image, true)).action, 'external')
  assert.equal((await check(meta, '<link rel="modulepreload" href="/entry.js">')).action, 'external')
  assert.equal((await check(meta, '<link rel="preload" as="font" href="/a.woff2">')).action, 'external')
  assert.equal((await check(meta + module, '', false, 2000, 1850)).action, 'inline')
  assert.equal((await check(meta + module, '', false, 420000, 1850)).action, 'external')
  assert.equal((await check(meta + module + ' '.repeat(17000), '', false, 2000, 1850)).action, 'external')
  assert.equal((await check(meta + module, '', false, 420000)).action, 'inline')
})
