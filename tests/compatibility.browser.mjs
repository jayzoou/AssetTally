import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, webkit, firefox } from 'playwright-core'
import sharp from 'sharp'
import { fixture, markup } from './fixtures.mjs'
import { catalog, indirect, slides, product } from './compatibility.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'

async function open(t, browser, f, base = '/', deviceScaleFactor = 1) {
  const server = await preview({
    base,
    root: f.root,
    configFile: false,
    logLevel: 'error',
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  return { page, url: server.resolvedUrls.local[0] }
}

for (const engine of [chromium, webkit, firefox].filter((e) => selected === 'all' || selected === e.name())) {
  test(
    engine.name() + ' protects catalog actions, error recovery and hydrated markup in production',
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      await t.test('URL selector, top listener and actual pixels after src change', async (t) => {
        const f = await fixture()
        t.after(f.clean)
        await catalog(f)
        await f.run({ images: {} })
        const { page, url } = await open(t, browser, f)
        const requests = []
        page.on('request', (r) => {
          if (r.resourceType() === 'image') requests.push(new URL(r.url()).pathname)
        })
        await page.goto(url)
        await page.waitForFunction(() => !!document.body.dataset.event)
        assert.deepEqual(
          await page.evaluate(() => [document.body.dataset.event, document.body.style.overflow]),
          ['top', ''],
        )
        assert.equal(await page.locator('#zoom').getAttribute('src'), '/hero.png')
        assert.equal(await page.locator('#zoom').evaluate((i) => getComputedStyle(i).outlineWidth), '2px')
        assert.match(await page.locator('#zoom').evaluate((i) => i.currentSrc), /\.webp$/)
        assert.match(await page.locator('#still').getAttribute('srcset'), /\d+w/)
        assert.ok(!requests.includes('/hero.png') && !requests.includes('/catalog.png'), requests.join(','))
        await page.locator('#buy').click()
        assert.equal(await page.evaluate(() => document.body.dataset.cart), 'added')
        const original = await page.locator('#product').evaluate((i) => i.currentSrc)
        await page.locator('#swap').click()
        await page.waitForFunction((before) => {
          const img = document.querySelector('#product')
          return img.complete && img.naturalWidth > 0 && img.currentSrc !== before
        }, original)
        const after = await page.locator('#product').evaluate(async (i) => {
          await i.decode()
          const ctx = document.createElement('canvas').getContext('2d')
          ctx.drawImage(i, 0, 0, 1, 1)
          const [r, , b] = ctx.getImageData(0, 0, 1, 1).data
          return [
            new URL(i.src).pathname,
            b > r,
            i.currentSrc === i.src || i.srcset.includes(new URL(i.currentSrc).pathname),
          ]
        })
        assert.deepEqual(after, ['/hero.png', true, true])
      })
      await t.test(
        'concurrent requests cannot delay the error handler behind a stalled response',
        async (t) => {
          const f = await fixture()
          t.after(f.clean)
          await f.put(
            'index.html',
            markup.replace('</head>', '<link rel="icon" href="data:,"></head>') +
              '<p>starting</p><script type="module" src="./main.js"></script></body></html>',
          )
          await f.put(
            'main.js',
            `async function start(){const a=await fetch("/a.json");const b=await fetch("/b.json");return a.ok&&b.ok}start().catch(()=>document.querySelector("p").textContent="fallback")`,
          )
          for (const name of ['a', 'b']) await f.put('public/' + name + '.json', '{}')
          assert.equal((await f.run()).changes.parallelGroups, 1)
          const { page, url } = await open(t, browser, f)
          const { promise, resolve } = Promise.withResolvers()
          const both = page.waitForRequest('**/b.json')
          await page.route('**/a.json', async (r) => {
            await both
            await r.abort('failed')
          })
          await page.route('**/b.json', async (r) => {
            await promise
            await r.continue()
          })
          try {
            await page.goto(url, { waitUntil: 'domcontentloaded' })
            await both
            await page.getByText('fallback').waitFor()
            // route.continue() can finish before the server has read b.json.
            // Let the real response finish before fixture cleanup removes dist.
            const followup = page.waitForResponse('**/b.json')
            resolve()
            const response = await followup
            assert.equal(response.status(), 200)
            assert.equal(await response.finished(), null)
          } finally {
            resolve()
            await page.unrouteAll({ behavior: 'wait' })
          }
        },
      )
      await t.test('re-exported hydrateRoot keeps server URL through the first remount', async (t) => {
        const f = await fixture('react')
        t.after(f.clean)
        await indirect(f)
        await f.run({ images: {} })
        await f.put(
          'dist/index.html',
          (await f.read('dist/index.html')).replace(
            '<div id="app"></div>',
            '<div id="app"><img src="/hero.png"><button>next <!-- -->0</button></div>',
          ),
        )
        const { page, url } = await open(t, browser, f)
        await page.goto(url)
        const item = page.locator('#app img')
        assert.equal(await item.getAttribute('src'), '/hero.png')
        await page.locator('button').click()
        await page.getByText('next 1').waitFor()
        assert.equal(await item.getAttribute('src'), '/hero.png')
        assert.equal(await item.evaluate((i) => new URL(i.currentSrc).pathname), '/hero.png')
      })
    },
  )
}

for (const engine of [chromium, webkit, firefox].filter((e) => selected === 'all' || selected === e.name())) {
  test(
    engine.name() + ' selects responsive main image, releases and restores its candidates synchronously',
    { timeout: 30000 },
    async (t) => {
      const f = await fixture()
      t.after(f.clean)
      await catalog(f)
      await f.put(
        'index.html',
        markup +
          '<img id="product" src="/catalog.png" style="width:240px;height:auto"><script type="module" src="./main.js"></script></body></html>',
      )
      await f.put(
        'main.js',
        `
 const product=document.getElementById("product")
 let calls=0
 const once=url=>{calls++;return url}
 window.setPhoto=url=>product.setAttribute('src',once(url))
 window.change=url=>document.getElementById('product').src=once(url)
 window.calls=()=>calls
 `,
      )
      await f.run({ images: {} }, { base: '/store/' })
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      const { page, url } = await open(t, browser, f, '/store/')
      const requests = []
      page.on('request', (r) => {
        if (r.resourceType() === 'image') requests.push(new URL(r.url()).pathname)
      })
      await page.goto(url)
      const photo = page.locator('img')
      const first = await photo.evaluate(async (i) => {
        await i.decode()
        return [i.currentSrc, i.src, i.srcset, i.sizes]
      })
      assert.match(first[0], /\.webp$/)
      assert.ok(first[2].includes('240w'))
      assert.equal(first[3], '240px')
      assert.equal(new URL(first[1]).pathname, '/store/catalog.png')
      assert.deepEqual(requests, [new URL(first[0]).pathname])
      const next = await photo.evaluate(async (i) => {
        const returned = window.change('/store/hero.png')
        const pending =
          i.currentSrc === i.src && i.complete
            ? i.decode()
            : new Promise((resolve) => i.addEventListener('load', () => resolve(i.decode()), { once: true }))
        const attrs = [i.getAttribute('srcset'), i.getAttribute('sizes')]
        await pending
        return [returned, ...attrs, new URL(i.currentSrc).pathname]
      })
      assert.deepEqual(next, ['/store/hero.png', null, null, '/store/hero.png'])
      const back = await photo.evaluate(async (i) => {
        const result = window.setPhoto('./catalog.png')
        if (i.currentSrc === i.src || !i.complete)
          await new Promise((resolve) => i.addEventListener('load', resolve, { once: true }))
        await i.decode()
        return [result, i.currentSrc, i.srcset, i.sizes]
      })
      assert.deepEqual(back, [undefined, first[0], first[2], first[3]])
      assert.deepEqual(
        await photo.evaluate(async (i) => {
          window.change('./hero.png')
          window.change('./catalog.png')
          window.setPhoto('./hero.png')
          if (i.currentSrc !== i.src || !i.complete)
            await new Promise((resolve) => i.addEventListener('load', resolve, { once: true }))
          await i.decode()
          return [window.calls(), new URL(i.currentSrc).pathname, i.srcset]
        }),
        [5, '/store/hero.png', ''],
      )
      assert.ok(!requests.includes('/store/catalog.png'), requests.join(','))
      await photo.evaluate(async (i) => {
        i.srcset = '/store/hero.png 1x'
        window.change('./catalog.png')
      })
      assert.equal(await photo.getAttribute('srcset'), '/store/hero.png 1x')
    },
  )
}

for (const engine of [chromium, webkit, firefox].filter((e) => selected === 'all' || selected === e.name())) {
  test(
    engine.name() + ' later slides keep 3x resolution, URLs, return values and unknown fallbacks',
    { timeout: 30000 },
    async (t) => {
      const f = await fixture()
      t.after(f.clean)
      await slides(f)
      const report = await f.run({ images: {} }, { base: '/shop/' })
      assert.equal(report.changes.swapSources, 2)
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      const { page, url } = await open(t, browser, f, '/shop/', 3)
      const requests = []
      page.on('request', (r) => {
        if (r.resourceType() === 'image') requests.push(new URL(r.url()).pathname)
      })
      await page.goto(url)
      const photo = page.locator('#item')
      async function verify(index) {
        await page.waitForFunction((n) => {
          const img = document.querySelector('#item')
          if (!img.complete || !img.naturalWidth || !img.currentSrc) return false
          const c = document.createElement('canvas').getContext('2d')
          c.drawImage(img, 0, 0, 1, 1)
          return c.getImageData(0, 0, 1, 1).data[n] > 100
        }, index)
        const info = await photo.evaluate(async (img) => {
          await img.decode()
          return {
            src: new URL(img.src).pathname,
            current: new URL(img.currentSrc).pathname,
            set: img.srcset,
            sizes: img.sizes,
            width: img.getBoundingClientRect().width,
          }
        })
        assert.equal(info.src, '/shop/item-' + (index + 1) + '.png')
        assert.equal(info.width, 160)
        assert.equal(info.sizes, '160px')
        assert.ok(info.set.includes(info.current + ' 480w'), JSON.stringify(info))
        return info.current
      }
      const a = await verify(0)
      assert.deepEqual(requests, [a])
      assert.equal(await page.evaluate(() => window.pick(1)), './item-2.png')
      const b = await verify(1)
      assert.equal(await page.evaluate(() => window.attr(2)), undefined)
      const c = await verify(2)
      assert.equal(new Set([a, b, c]).size, 3)
      assert.equal(await page.evaluate(() => window.reads()), 1)
      await page.evaluate(() => window.pick(0))
      assert.equal(await verify(0), a)
      assert.ok(
        requests.every((p) => [a, b, c].includes(p)),
        requests.join(','),
      )
      await page.evaluate(() => window.custom('./item-2.png?v=2'))
      assert.equal(await photo.getAttribute('srcset'), null)
      await page.waitForFunction(() => document.querySelector('#item').currentSrc.endsWith('/item-2.png?v=2'))
      await page.evaluate(() => {
        window.attr(0)
        window.pick(2)
        window.attr(1)
      })
      assert.equal(await verify(1), b)
      await photo.evaluate((i) => {
        i.srcset = '/shop/hero.png 1x'
        window.pick(2)
      })
      assert.equal(await photo.getAttribute('srcset'), '/shop/hero.png 1x')
    },
  )
}

for (const engine of [chromium, webkit, firefox].filter((e) => selected === 'all' || selected === e.name())) {
  test(
    engine.name() +
      ' flex lightbox and mobile carousel share photos at 1x and 3x and retain desktop geometry',
    { timeout: 45000 },
    async (t) => {
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const mode of ['flex', 'carousel']) {
        const f = await fixture()
        t.after(f.clean)
        await product(f, mode)
        const r = await f.run({ images: { webp: false } }, { base: '/shop/' })
        const hero = r.references.find((row) => row.swap === 'responsive')
        assert.equal(hero.jpegQuality, 76)
        for (const dpr of [1, 3]) {
          const { page, url } = await open(t, browser, f, '/shop/', dpr)
          const requests = []
          page.on('request', (r) => {
            if (r.resourceType() === 'image') requests.push(r.url())
          })
          await page.setViewportSize({ width: 390, height: 800 })
          await page.goto(url)
          const verify = async (selector, n, expectedWidth) => {
            const img = page.locator(selector)
            const info = await img.evaluate(async (el) => {
              await el.decode()
              // WebKit can resolve decode() before the selected JPEG is drawable.
              // Cross one paint boundary after decoding, including on first load.
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
              const rect = el.getBoundingClientRect()
              const ctx = document.createElement('canvas').getContext('2d')
              ctx.drawImage(el, 0, 0, 1, 1)
              return {
                src: new URL(el.src).pathname,
                chosen: new URL(el.currentSrc).pathname,
                set: el.srcset,
                width: rect.width,
                clip: {
                  x: Math.floor(rect.x + rect.width / 2),
                  y: Math.floor(rect.y + rect.height / 2),
                  width: 8,
                  height: 8,
                },
                pixel: Array.from(ctx.getImageData(0, 0, 1, 1).data),
              }
            })
            assert.equal(info.src, '/shop/product-' + n + '.jpg')
            assert.equal(Math.round(info.width), expectedWidth)
            // Sample both the displayed image and the decoded source once. Never retry a color mismatch.
            const shot = await page.screenshot({ clip: info.clip })
            const screen = Array.from(await sharp(shot).resize(1, 1).raw().toBuffer())
            const detail = JSON.stringify({ mode, dpr, selector, n, info, screen })
            for (const pixel of [info.pixel, screen]) {
              assert.ok(pixel[n === 1 ? 0 : 2] > pixel[n === 1 ? 2 : 0] + 35, detail)
            }
            return info
          }
          const visible = mode === 'flex' ? '#hero' : '.slide.active'
          const first = await verify(visible, 1, 390)
          assert.ok(
            first.set.includes(first.chosen + ' ' + (dpr === 1 ? 432 : 1280) + 'w'),
            JSON.stringify(first),
          )
          assert.equal(new Set(requests).size, mode === 'flex' ? 1 : 2)
          await page.locator('#pick').click()
          const next = await verify(visible, 2, 390)
          assert.notEqual(next.chosen, first.chosen)
          if (mode === 'flex') {
            await page.locator('#hero').click()
            assert.equal((await verify('#zoom', 2, 390)).chosen, next.chosen)
          }
          await page.setViewportSize({ width: 1100, height: 820 })
          await page.waitForFunction(() => {
            const hero = document.querySelector('#hero')
            return (
              hero.complete &&
              hero.naturalWidth === 1280 &&
              hero.srcset.includes(new URL(hero.currentSrc).pathname + ' 1280w')
            )
          })
          await verify('#hero', 2, mode === 'flex' ? 550 : 1100)
          assert.ok(
            requests.every((url) => url.includes('/shop/assets/')),
            requests.join(','),
          )
        }
      }
    },
  )
}

for (const engine of [chromium, firefox, webkit].filter((e) => selected === 'all' || selected === e.name())) {
  test(engine.name() + ' keeps business state during startup and later interactions', async (t) => {
    const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
    t.after(() => browser.close())
    await t.test(
      'a list callback changes the displayed pixels and an independent URL is readable',
      async (t) => {
        const f = await fixture()
        t.after(f.clean)
        await catalog(f)
        await f.put(
          'index.html',
          (await f.read('index.html')).replace('<div class="loader">Loading</div>', ''),
        )
        await f.put(
          'main.js',
          `
    const cards=document.querySelectorAll('#product')
    const still=document.getElementById('still')
    document.getElementById('swap').onclick=()=>cards.forEach(card=>card.src='/hero.png')
    document.getElementById('buy').onclick=()=>document.body.dataset.key=still.getAttribute('src')
  `,
        )
        const report = await f.run({ images: {} })
        const { page, url } = await open(t, browser, f)
        await page.goto(url)
        const pixel = () =>
          page.locator('#product').evaluate(async (img) => {
            await img.decode()
            const ctx = document.createElement('canvas').getContext('2d')
            ctx.drawImage(img, 0, 0)
            return Array.from(ctx.getImageData(0, 0, 1, 1).data)
          })
        const before = await pixel()
        await page.locator('#swap').click()
        assert.notDeepEqual(await pixel(), before)
        await page.locator('#buy').click()
        assert.equal(await page.locator('body').getAttribute('data-key'), '/catalog.png')
        assert.equal(report.changes.generatedSrcsets, 3)
      },
    )
    await t.test('a computed top check unlocks scrolling and the actual action', async (t) => {
      const f = await fixture()
      t.after(f.clean)
      await catalog(f)
      await f.put(
        'main.js',
        `
    const mask=document.querySelector('.loader')
    document.body.style.overflow='hidden'
    mask.addEventListener('transitionend',()=>{
     document.body.dataset.done='yes'
     if(parseFloat(getComputedStyle(mask).top)<0){
      document.body.style.overflow=''
      mask.remove()
      document.getElementById('buy').onclick=()=>document.body.dataset.cart='1'
     }
    })
    window.dismiss=()=>mask.classList.add('loader-exit')
  `,
      )
      await f.run({ images: {} })
      const { page, url } = await open(t, browser, f)
      await page.goto(url)
      await page.locator('.loader').evaluate((el) => el.offsetHeight)
      await page.evaluate(() => window.dismiss())
      await page.waitForFunction(() => document.body.dataset.done)
      assert.equal(await page.evaluate(() => document.body.style.overflow), '')
      await page.locator('#buy').click()
      assert.equal(await page.locator('body').getAttribute('data-cart'), '1')
    })
    await t.test('a slow second response does not hide the first binding from a click', async (t) => {
      const f = await fixture()
      t.after(f.clean)
      await f.put(
        'index.html',
        markup + '<button id="read">view</button><script type="module" src="/main.js"></script>',
      )
      await f.put('public/a.json', '{}')
      await f.put('public/b.json', '{}')
      await f.put(
        'main.js',
        `async function start(){
    const button=document.querySelector('#read')
    button.onclick=()=>{try{button.textContent=first.status}catch(e){button.textContent=e.name}}
    const first=await fetch('/a.json')
    const second=await fetch('/b.json')
    document.body.dataset.done=second.status
  }
  start()`,
      )
      const r = await f.run({ images: {} })
      assert.equal(r.changes.parallelGroups, 1)
      const { page, url } = await open(t, browser, f)
      let unlock
      const gate = new Promise((r) => (unlock = r))
      await page.route('**/b.json', async (route) => {
        await gate
        await route.continue()
      })
      const pending = page.waitForRequest('**/b.json')
      const ready = page.waitForEvent('requestfinished', (req) => req.url().endsWith('/a.json'))
      try {
        await page.goto(url)
        await Promise.all([pending, ready])
        await page.locator('#read').click()
        assert.equal(await page.locator('#read').innerText(), '200')
      } finally {
        unlock()
        await page.waitForFunction(() => document.body.dataset.done === '200')
      }
    })
  })
}
