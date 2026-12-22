import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { carousel, wrappers } from './slides.fixture.mjs'

const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const engines = [chromium, firefox, webkit].filter((e) => selected === 'all' || selected === e.name())
async function start(t, f, engine) {
  const server = await preview({
    root: f.root,
    configFile: false,
    logLevel: 'error',
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
  t.after(() => browser.close())
  return { browser, url: server.resolvedUrls.local[0] }
}

async function smallThird(f) {
  await f.put(
    'public/2.png',
    await sharp({ create: { width: 960, height: 480, channels: 3, background: '#61518a' } })
      .png()
      .toBuffer(),
  )
}

for (const engine of engines) {
  test(engine.name() + ' keeps a decoded frame during a stalled, superseded or failed slide', async (t) => {
    const { f, css } = await carousel(t)
    await f.put(
      'bg.css',
      css
        .replace('position:absolute;', 'position:absolute;visibility:hidden;')
        .replace('opacity:1', 'opacity:1;position:relative;visibility:visible'),
    )
    assert.equal((await f.run({ images: { minBytes: 4 * 1024 * 1024 } })).changes.deferredSlides, 3)
    const { browser, url } = await start(t, f, engine)
    const page = await browser.newPage({ viewport: { width: 390, height: 825 }, deviceScaleFactor: 3 })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const req = new Set()
    page.on('request', (r) => {
      if (r.resourceType() === 'image') req.add(new URL(r.url()).pathname)
    })

    let release
    const hold = new Promise((resolve) => (release = resolve))
    let failures = false,
      attempts = 0
    await page.route('**/2.png', async (route) => {
      if (failures) {
        attempts++
        return route.abort()
      }
      await hold
      await route.continue()
    })
    const active = (i) =>
      page.waitForFunction((i) => {
        const img = document.images[i]
        return (
          img.classList.contains('active') &&
          img.complete &&
          img.naturalWidth &&
          getComputedStyle(img).opacity === '1'
        )
      }, i)
    const click = (sel) => page.locator('#' + sel).dispatchEvent('click')
    const open = async () => {
      await page.goto(url)
      await active(0)
      await page.waitForFunction(() => [1, 3].every((i) => document.images[i].naturalWidth))
      await page.evaluate(() => {
        window.events = []
        window.blank = 0
        window.frames = 0
        document.addEventListener('transitionend', (e) => window.events.push(e.target.alt))
        function sample() {
          window.frames++
          const visible = Array.from(document.images).some(
            (i) =>
              i.complete &&
              i.naturalWidth &&
              i.getClientRects().length &&
              getComputedStyle(i).visibility === 'visible' &&
              Math.abs(i.getBoundingClientRect().y - i.parentNode.getBoundingClientRect().y) < 1 &&
              Number(getComputedStyle(i).opacity) > 0.01,
          )
          if (!visible) window.blank++
          requestAnimationFrame(sample)
        }
        sample()
      })
    }
    await open()
    assert.deepEqual([...req].sort(), ['/0.png', '/1.png', '/3.png'])
    const request = page.waitForRequest('**/2.png')
    await click('next')
    await request
    await active(1)
    await click('next')
    await page.waitForTimeout(350)
    await active(1)
    await click('next')
    await active(3)
    release()
    await page.waitForFunction(() => document.images[2].naturalWidth > 0)
    await page.waitForTimeout(300)
    await active(3)
    await click('back')
    await active(2)
    await page.waitForFunction(() => window.events.includes('image 2'))
    await page.waitForFunction(() => !document.querySelector('img[data-assettally-slide="out"]'))
    const stats = await page.evaluate(() => [window.blank, window.frames, window.events])
    assert.equal(stats[0], 0)
    assert.ok(stats[1] > 5)
    assert.ok(stats[2].includes('image 1') && stats[2].includes('image 3'), JSON.stringify(stats))
    failures = true
    await open()
    await click('next')
    await active(1)
    await click('next')
    await page.waitForTimeout(300)
    await active(1)
    await click('next')
    await active(3)
    await click('next')
    await active(0)
    assert.equal(attempts, 2)
    assert.equal(await page.evaluate(() => window.blank), 0)
    assert.deepEqual(errors, [])
    await page.close()
  })
}

for (const engine of engines) {
  test(
    engine.name() + ' starts the wrapper animation only after decoding and keeps the no-script layout',
    async (t) => {
      const { f } = await wrappers(t)
      assert.equal((await f.run({ images: { minBytes: 4 * 1024 * 1024 } })).changes.deferredSlides, 3)
      const { browser, url } = await start(t, f, engine)

      const plain = await browser.newPage({ javaScriptEnabled: false })
      await plain.goto(url)
      assert.equal(await plain.locator('img:visible').count(), 4)
      await plain.close()
      const page = await browser.newPage()
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      let release
      const gate = new Promise((resolve) => (release = resolve))
      await page.route('**/2.png', async (route) => {
        await gate
        await route.continue()
      })
      await page.goto(url)
      await page.waitForFunction(() => document.images[1].complete && document.images[1].naturalWidth)
      const current = () => page.locator('img:visible').getAttribute('alt')
      const next = () => page.locator('#next').click()
      const waiting = page.waitForRequest('**/2.png')
      await next()
      await waiting
      await next()
      await page.waitForTimeout(300)
      assert.equal(await current(), 'image 1')
      await page.evaluate(() => {
        document.images[2].parentNode.addEventListener('animationstart', () => {
          window.started = document.images[2].naturalWidth
        })
      })
      release()
      await page.waitForFunction(() => window.started > 0)
      assert.equal(await current(), 'image 2')
      await page.locator('#back').click()
      await page.waitForFunction(() => document.images[1].parentNode.style.display === 'block')
      assert.deepEqual(errors, [])
      await page.close()
    },
  )
}

for (const engine of engines) {
  test(
    engine.name() +
      ' recovers a failed speculative request on selection without looping or replacing the node',
    async (t) => {
      const { f } = await carousel(t)
      const report = await f.run()
      const img = (await f.read('dist/index.html')).match(/<img [^>]+>/g)[1]
      const candidate = img.match(/srcset="(\S+) 240w/)[1]
      const fallback = img.match(/src="([^"]+)"/)[1]
      assert.notEqual(candidate, fallback)
      assert.equal(report.changes.deferredSlides, 3)
      const { browser, url } = await start(t, f, engine)
      const page = await browser.newPage()
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      let attempts = 0
      const requests = []
      page.on('request', (r) => requests.push(new URL(r.url()).pathname))
      await page.route('**' + candidate, (r) => (++attempts === 1 ? r.abort() : r.continue()))
      await page.goto(url)
      await page.waitForFunction(() => document.images[1].complete && !document.images[1].naturalWidth)
      assert.equal(attempts, 1)
      const attrs = () =>
        page
          .locator('img')
          .nth(1)
          .evaluate((i) => [i.src, i.sizes, i.srcset])
      const before = await attrs()
      await page.evaluate(() => {
        window.second = document.images[1]
      })
      await page.locator('#next').click()
      await page.waitForFunction(
        () => window.second.classList.contains('active') && window.second.naturalWidth,
      )
      assert.equal(attempts, 2)
      assert.equal(await page.evaluate(() => window.second === document.images[1]), true)
      assert.equal(await page.evaluate(() => new URL(window.second.currentSrc).pathname), candidate)
      assert.deepEqual(await attrs(), before)
      assert.equal(requests.includes(fallback), false)
      await page.locator('#back').click()
      await page.locator('#next').click()
      await page.waitForFunction(() => window.second.classList.contains('active'))
      assert.equal(attempts, 2)
      assert.deepEqual(errors, [])
    },
  )
}

for (const engine of engines) {
  test(
    engine.name() + ' prioritizes the current photo and preserves retry after a superseded selection',
    async (t) => {
      const { f } = await carousel(t)
      // A small third image is tempting to speculate on, but competes with the second.
      await smallThird(f)
      const report = await f.run({ images: { minBytes: 4 * 1024 * 1024 } })
      assert.equal(report.changes.deferredSlides, 3)
      const { browser, url } = await start(t, f, engine)
      const page = await browser.newPage()
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      let release,
        attempts = 0,
        third = 0
      const hold = new Promise((resolve) => (release = resolve))
      await page.route('**/1.png', async (route) => {
        if (++attempts > 1) return route.continue()
        await hold
        await route.abort()
      })
      page.on('request', (r) => {
        if (r.url().endsWith('/2.png')) third++
      })
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' })
        await page.waitForFunction(
          () => document.images[0].naturalWidth && document.images[1].loading === 'eager',
        )
        const click = (id) => page.locator('#' + id).dispatchEvent('click')
        await click('next')
        assert.equal(await page.evaluate(() => document.images[2].loading), 'lazy')
        await click('back')
        release()
        await page.waitForFunction(() => document.images[1].complete && !document.images[1].naturalWidth)
        assert.equal(await page.locator('img.active').getAttribute('alt'), 'image 0')
        assert.equal(attempts, 1)
        assert.equal(third, 0)
        await click('next')
        await page.waitForFunction(
          () =>
            document.images[1].classList.contains('active') &&
            document.images[1].naturalWidth &&
            document.images[2].naturalWidth,
        )
        assert.equal(attempts, 2)
        assert.equal(third, 1)
        assert.deepEqual(errors, [])
      } finally {
        release()
        await page.close()
      }
    },
  )
}

for (const engine of engines) {
  test(
    engine.name() + ' keeps one slide cold and respects data saving when a second neighbor qualifies',
    async (t) => {
      const { f, html } = await carousel(t)
      await smallThird(f)
      await f.put(
        'index.html',
        html.replace('</div>', '<img class="card" src="/hero.png" alt="image 4"></div>'),
      )
      assert.equal((await f.run({ images: { minBytes: 4 * 1024 * 1024 } })).changes.deferredSlides, 4)
      const { browser, url } = await start(t, f, engine)
      for (const saveData of [false, true]) {
        const page = await browser.newPage()
        await page.addInitScript(
          (flag) => Object.defineProperty(navigator, 'connection', { value: { saveData: flag } }),
          saveData,
        )
        const urls = []
        page.on('request', (r) => {
          if (r.resourceType() === 'image') urls.push(new URL(r.url()).pathname)
        })
        await page.goto(url)
        await page.waitForFunction(
          (flag) => [0, 1, 4, ...(flag ? [] : [2])].every((i) => document.images[i].naturalWidth),
          saveData,
          { timeout: 5000 },
        )
        assert.deepEqual(urls.sort(), ['/0.png', '/1.png', ...(saveData ? [] : ['/2.png']), '/hero.png'])
        assert.equal(await page.evaluate(() => document.images[3].loading), 'lazy')
        await page.close()
      }
    },
  )
}

for (const engine of engines) {
  test(engine.name() + ' retries a failed cold jump only on a subsequent selection', async (t) => {
    const { f } = await carousel(t)
    assert.equal((await f.run({ images: { minBytes: 4 * 1024 * 1024 } })).changes.deferredSlides, 3)
    const { browser, url } = await start(t, f, engine)
    const page = await browser.newPage()
    page.setDefaultTimeout(3500)
    let attempts = 0
    await page.route('**/2.png', (r) => (++attempts === 1 ? r.abort() : r.continue()))
    await page.goto(url)
    await page.waitForFunction(() => document.images[3].naturalWidth)
    await page.evaluate(() => {
      const next = document.querySelector('#next')
      next.click()
      next.click()
    })
    await page.waitForFunction(() => document.images[2].complete && !document.images[2].naturalWidth)
    await page.locator('#next').click()
    await page.waitForFunction(() => document.images[3].classList.contains('active'))
    assert.equal(attempts, 1)
    await page.locator('#back').click()
    await page.waitForFunction(
      () => document.images[2].classList.contains('active') && document.images[2].naturalWidth,
    )
    assert.equal(attempts, 2)
  })
}
