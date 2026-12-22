import test from 'node:test'
import assert from 'node:assert/strict'
import assetTally from '../dist/index.js'
import { carousel, wrappers } from './slides.fixture.mjs'

test('only a proven independent stack gets scheduled, including rollback after a changed entry', async (t) => {
  const { f, html, js, css } = await carousel(t)
  const build = async (expected, images = {}, extra = {}) => {
    const report = await f.run({ images }, extra)
    const page = await f.read('dist/index.html')
    assert.equal(report.changes.deferredSlides, expected)
    assert.equal(report.references.filter((r) => r.deferredSlide).length, expected)
    assert.equal(page.includes('data-assettally-slide'), !!expected)
    assert.equal(page.includes('scripting: enabled'), !!expected)
  }
  await build(3)
  for (const options of [
    { deferSections: false },
    { priority: false },
    { runtimeResponsive: false },
    { runtimeSources: false },
  ])
    await build(0, options)
  for (const attr of [
    'loading="eager"',
    'decoding="async"',
    'no-assettally',
    'hidden',
    'onerror="fail()"',
    'data-src="y"',
    'sizes="350px"',
  ]) {
    await f.put('index.html', html.replace('src="/2', attr + ' src="/2'))
    await build(0)
  }
  await f.put('index.html', html)
  await f.put('bg.css', css.replace('opacity:0', 'opacity:.1'))
  await build(0)
  await f.put('bg.css', css)
  for (const code of [
    js.replace('let index=0', 'let index=2'),
    js + '\nconsole.log(cards[index].width)',
    js + '\nwindow.addEventListener("transitionend",()=>{})',
    js.replace('index++', 'run();index++'),
    js + '\nnew MutationObserver(()=>{})',
    js + '\nconsole.log(document.querySelector(".card.active"))',
    js + '\ncards.forEach(item=>item.classList.remove("active"))',
  ]) {
    await f.put('main.js', code)
    await build(0)
  }
  await f.put('main.js', js)
  await build(
    0,
    {},
    {
      plugins: [
        {
          name: 'replace',
          enforce: 'pre',
          transform(code, id) {
            if (id.endsWith('/main.js')) return code + '\nconsole.log("changed")'
          },
        },
        assetTally({ report: 'detailed' }),
      ],
    },
  )
})

test('wrapper scheduling requires an initial render and respects file policies', async (t) => {
  const { f, code } = await wrappers(t)
  const count = async (options = {}) => (await f.run({ images: {}, ...options })).changes.deferredSlides
  assert.equal(await count(), 3)
  assert.equal(await count({ exclude: 'public/1.png' }), 0)
  assert.equal(
    await count({ rules: [{ name: 'keep', match: { asset: 'public/2.png' }, ignore: ['responsive'] }] }),
    0,
  )
  await f.put('main.js', code.replace('\nshow()', ''))
  assert.equal(await count(), 0)
  await f.put(
    'main.js',
    code.replace('list[i].style.display="none"', 'list[i].style.display="none";if(i===1)break'),
  )
  assert.equal(await count(), 0)
})

test('keep a synchronous selection when other code reads the active class or display through another alias', async (t) => {
  const { f, js } = await carousel(t)
  for (const read of [
    'document.getElementsByClassName("active")[0].alt',
    'document.images[0].className',
    'getComputedStyle(document.images[0]).opacity',
    'document.images[0].getAttribute("class")',
    'document.images[0].classList.contains("active")',
  ]) {
    await f.put('main.js', js + '\ndocument.addEventListener("click",()=>window.result=' + read + ')')
    assert.equal((await f.run({ images: {} })).changes.deferredSlides, 0, read)
  }
  const { f: wrapped, code } = await wrappers(t)
  await wrapped.put(
    'main.js',
    code +
      '\ndocument.addEventListener("click",()=>window.result=document.querySelector(".slide").style.display)',
  )
  assert.equal((await wrapped.run({ images: {} })).changes.deferredSlides, 0)
})

test('the hidden slide style honors the build inline CSS policy', async (t) => {
  const { f } = await carousel(t)
  for (const opt of [{ inlineCss: false }, { renderBlocking: false }]) {
    const report = await f.run({ images: {}, ...opt })
    assert.equal(report.changes.deferredSlides, 0)
    assert.doesNotMatch(await f.read('dist/index.html'), /data-assettally-slide|scripting: enabled/)
    assert.ok(report.references.some((r) => r.status === 'optimized'))
  }
})
