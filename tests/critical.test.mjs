import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { join } from 'node:path'
import { fixture, markup, layoutFixture, backgroundFixture } from './fixtures.mjs'
import { cssSites } from '../dist/sources.js'
import { mobileBackground } from '../dist/backgrounds.js'
import { configure } from '../dist/config.js'

const bg = 'background-image:url("./source.png");background-repeat:no-repeat;background-position:center'
const cssText = async (f) =>
  (
    await Promise.all((await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)))
  ).join('')
const hints = (html) => html.match(/<link rel="preload" as="image"[^>]+>/g) ?? []

test('background bounds require an explicit cover height, respect density, preserve parity and avoid conflicts', () => {
  const plan = (css, w = 2000, h = 1000) => {
    const box = cssSites(css, new Set(['.hero']))[0]?.background
    return box && mobileBackground(box, w, h, true)
  }
  const cover = (height) => '.hero{' + bg + ';background-size:cover;height:' + height + '}'
  assert.equal(plan(cover('320px')).width, 1280)
  assert.match(plan(cover('320px')).media, /max-resolution: 2dppx/)
  assert.equal(plan('.hero{' + bg + '}', 1501).cropLeft, 508)
  assert.equal(plan('.hero{' + bg + '}', 1501).width, 485)
  for (const css of [
    cover('auto'),
    cover('90vh'),
    cover('500px'),
    cover('220px') + '@media(max-width:500px){.hero{height:540px}}',
    cover('220px') + '.hero{background-size:contain}',
    cover('220px').replace('center', '-40px 0'),
    cover('220px').replace('no-repeat', 'repeat'),
    cover('220px').replace('220px', '220px;padding:20px'),
    cover('220px').replace('220px', '220px;min-width:600px'),
    '.hero{background:url("./source.png"),url(/other.png)}',
    '.hero{background:image-set(url("./source.png") 1x)}',
    '@media(min-width:768px){' + cover('220px') + '}',
    '.hero{' + bg + ';background-attachment:fixed}',
    '.hero{' + bg + ';background-size:var(--size)}',
  ])
    assert.equal(plan(css), undefined, css)
  for (const images of [{ priority: 'auto' }, { backgroundResponsive: 1 }])
    assert.throws(() => configure({ images }), /Invalid option/)
})

for (const kind of ['html', 'react', 'vue']) {
  test(kind + ' responsive background with original fallback and a scoped mobile rule', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await backgroundFixture(f, kind)
    const r = await f.run({ images: {} }, { base: '/site/' })
    assert.equal(r.responsiveBackgrounds, 1)
    const row = r.references.find((x) => x.background)
    assert.deepEqual(row.widths, [960])
    assert.equal(row.sizes, undefined)
    const css = await cssText(f)
    assert.match(css, /background-image:url\(/)
    assert.match(css, /480px/)
    assert.match(css, /2(?:dppx|x)/)
    assert.doesNotMatch(css, /\.vite|no-inline/)
    const links = hints(await f.read('dist/index.html'))
    assert.equal(links.length, kind === 'html' ? 2 : 0)
    if (kind === 'html') {
      assert.match(links[0], /href="\/site\/assets\//)
      assert.match(links[1], /media="not all and/)
    }
    if (kind === 'vue') assert.ok((css.match(/data-v-/g) ?? []).length >= 2)
    const disabled = await f.run({ images: { backgroundResponsive: false, priority: false } })
    assert.equal(disabled.responsiveBackgrounds, 0)
    assert.equal(disabled.priorityImages, 0)
    assert.doesNotMatch(await cssText(f), /480px/)
  })
  test(kind + ' critical image preloads the final srcset, preserving layout hints and paths', async (t) => {
    const f = await fixture(kind)
    t.after(f.clean)
    await layoutFixture(f, kind)
    const report = await f.run({ images: {} }, { base: '/gallery/' })
    const html = await f.read('dist/index.html')
    assert.equal(report.priorityImages, 1)
    const links = hints(html)
    assert.equal(links.length, 1)
    assert.ok(html.indexOf('name="viewport"') < html.indexOf(links[0]))
    assert.match(links[0], /fetchpriority="high" imagesrcset="\/gallery\/assets\//)
    assert.match(links[0], /imagesizes="\(min-width: 720px\) 50vw, 100vw"/)
    assert.doesNotMatch(links[0], / href=|no-inline|\.vite/)
    const files = await f.files()
    for (const name of links[0].matchAll(/\/gallery\/(assets\/[^ ]+) \d+w/g))
      assert.ok(files.includes(name[1]))
    const without = await f.run({ images: { priority: false } })
    assert.equal(without.priorityImages, 0)
    assert.equal(without.variants, report.variants)
  })
}

test('center crop is pixel exact, independent of resize cache, and gated by savings and method policies', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await backgroundFixture(f, 'html', '.hero{' + bg + '}')
  const report = await f.run({ images: {} })
  const row = report.references.find((r) => r.background)
  assert.deepEqual(row.background, { media: '(max-width: 480px)', width: 480, cropLeft: 360 })
  const original = join(f.root, 'source.png')
  const output = (r) =>
    join(
      f.root,
      'dist',
      r.optimizedFiles.find((x) => x.bytes === r.references.find((y) => y.background).variantsBytes).path,
    )
  const pixels = (x) => x.ensureAlpha().raw().toBuffer()
  const crop = await pixels(sharp(output(report)))
  assert.ok(
    crop.equals(await pixels(sharp(original).extract({ width: 480, height: 600, left: 360, top: 0 }))),
  )
  const warm = await f.run({ images: {} })
  assert.equal(warm.encoded, 0)
  await f.put('bg.css', '.hero{width:240px;' + bg + ';background-size:contain}')
  const resized = await f.run({ images: {} })
  assert.deepEqual(resized.references[0].widths, [480])
  assert.ok((await pixels(sharp(output(resized)))).equals(await pixels(sharp(original).resize(480))))
  for (const options of [
    { images: { minSavingsPercent: 100 } },
    { images: { responsive: false } },
    { images: { strategy: 'lossless' } },
    { images: { backgrounds: false } },
    { images: {}, mode: 'audit' },
    { images: {}, rules: [{ name: 'no mobile', match: { kind: 'background' }, ignore: ['responsive'] }] },
  ]) {
    assert.equal((await f.run(options)).responsiveBackgrounds, 0)
  }
})

test('respect authored priorities, lazy loading, hidden images and ambiguous candidates', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await f.put('bg.css', '')
  const img = '<img class="hero" src="./source.png">'
  for (const body of [
    img + img,
    ...[
      'hidden',
      'loading="lazy"',
      'fetchpriority="low"',
      'no-assettally',
      'class="hidden"',
      'referrerpolicy="no-referrer"',
    ].map((a) => img.replace('class="hero"', a + ' alt="hero"')),
    '<footer>' + img + '</footer>',
    '<div hidden>' + img + '</div>',
    '<section></section>' + img,
    '<img fetchpriority="high" src="/hero.png">' + img,
    '<link rel="preload" as="image" href="/hero.png">' + img,
  ]) {
    await f.put('index.html', markup + body + '</body></html>')
    const report = await f.run({ images: {} })
    assert.equal(report.priorityImages, 0, body)
    assert.equal(hints(await f.read('dist/index.html')).filter((s) => s.includes('fetchpriority')).length, 0)
  }
  await f.put(
    'index.html',
    markup.replace('</head>', '<script>const fake="<meta>"</script></head>') + img + '</body></html>',
  )
  const on = await f.run({ images: {} }, { base: './' })
  assert.equal(on.priorityImages, 1)
  assert.match(await f.read('dist/index.html'), /const fake="<meta>"/)
})

test('lazy chunks and conditional JSX/Vue do not issue speculative preloads', async (t) => {
  for (const kind of ['vue', 'react']) {
    const f = await fixture(kind)
    t.after(f.clean)
    await layoutFixture(f, kind)
    if (kind === 'react')
      await f.put(
        'Hero.tsx',
        (await f.read('Hero.tsx')).replace('return <img', 'return window.innerWidth>200 && <img'),
      )
    else await f.put('App.vue', (await f.read('App.vue')).replace('<img', '<img v-if="true"'))
    assert.equal((await f.run({ images: {} })).priorityImages, 0)
    await layoutFixture(f, kind)
    const main = kind === 'vue' ? 'main.ts' : 'main.tsx'
    await f.put(
      main,
      kind === 'vue'
        ? 'import("./App.vue").then(x=>console.log(x))'
        : 'import("./Hero").then(x=>console.log(x))',
    )
    assert.equal((await f.run({ images: {} })).priorityImages, 0)
  }
})

test('Vite HTML style blocks receive mobile overrides without adding scripts', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  await layoutFixture(f, 'html')
  await f.put(
    'index.html',
    markup.replace(
      '</head>',
      '<style>.hero{height:200px;background:url("./source.png") center / cover no-repeat}</style></head>',
    ) + '<header class="hero"></header></body></html>',
  )
  const report = await f.run({ images: {} })
  assert.equal(report.responsiveBackgrounds, 1)
  const html = await f.read('dist/index.html')
  assert.equal(hints(html).length, 2)
  assert.match(html, /@media/)
  assert.doesNotMatch(html, /<script|[?]no-inline|\.vite\//)
})

test('a routed Vue hero only gains a mount-time hint, preserving explicit loading and opt-outs', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await layoutFixture(f, 'vue')
  const hero = await f.read('App.vue')
  await f.put(
    'main.ts',
    "import {createApp} from 'vue'; import HeroWidget from './HeroWidget.vue'; const router = '/landing'; createApp(HeroWidget).mount('#app')",
  )
  for (const extra of ['', 'fetchpriority="low"', 'loading="lazy"', 'no-assettally']) {
    await f.put('HeroWidget.vue', hero.replace('<img ', '<img ' + extra + ' '))
    const report = await f.run({ images: {} })
    assert.equal(report.priorityImages, extra ? 0 : 1)
    assert.equal(hints(await f.read('dist/index.html')).length, 0)
    if (!extra) assert.ok(report.references.some((r) => r.priority === 'high'))
  }
})

test('Vue component propagation and scoped background processing can share a source file', async (t) => {
  const f = await fixture('vue')
  t.after(f.clean)
  await layoutFixture(f, 'vue')
  await f.put(
    'App.vue',
    '<script setup>import Hero from "./Hero.vue";import photo from "./source.png"</script><template><Hero :image="photo"/></template>',
  )
  await f.put(
    'Hero.vue',
    '<script setup>defineProps({image:String})</script><template><div class="panel"><img style="width:120px;height:auto" :src="image"/></div></template><style scoped>.panel{height:200px;background:url("./source.png") center / cover no-repeat}</style>',
  )
  const report = await f.run({ images: {} })
  assert.equal(report.responsiveBackgrounds, 1)
  assert.equal(report.componentImages.responsive, 1)
  assert.ok(!report.counts.failed)
})
