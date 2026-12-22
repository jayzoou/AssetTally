// Used by swap-projects.bench.mjs. The real-phone path never supplies a viewport,
// scale factor, UA or touch emulation. Use an unlocked dedicated Android phone.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { projectPage } from './project-server.mjs'

async function android(serial) {
  assert.match(serial, /^[\w.:-]+$/, 'Supply an explicit adb device serial')
  const adb = (...args) =>
    execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 10000 }).trim()
  assert.equal(adb('get-state'), 'device')
  assert.ok(
    !serial.startsWith('emulator-') &&
      ['ro.kernel.qemu', 'ro.boot.qemu'].every((key) => adb('shell', 'getprop', key) !== '1'),
    'Use physical hardware',
  )
  const port = adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote')
  assert.match(port, /^\d+$/)
  const clear = () => adb('forward', '--remove', 'tcp:' + port)
  try {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, {
      noDefaults: true,
      timeout: 10000,
    })
    return {
      browser,
      async open(origin) {
        const socket = 'tcp:' + new URL(origin).port
        adb('reverse', '--no-rebind', socket, socket)
        const release = () => adb('reverse', '--remove', socket)
        try {
          const page = await browser.contexts()[0].newPage()
          return { page, release }
        } catch (e) {
          release()
          throw e
        }
      },
      async close() {
        try {
          await browser.close()
        } finally {
          clear()
        }
      },
    }
  } catch (e) {
    clear()
    throw e
  }
}

// Use the same touch events in both runs. Only the desktop context emulates a phone.
async function tap(page, cdp, step) {
  const button = page.locator('.carrousel__' + (step === 1 ? 'next' : 'prev'))
  const point = await button.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const limitedPaths = [
  ['single', [1], 0],
  ['double', [1, 1], 320],
]
const paths = [
  ['ready', [1, 1], 95],
  ['pending', [1, 1], 320],
  ['rapid', [1, 1, 1, -1], 95],
  ['reverse', [-1, -1], 320],
  ['stop', [-1], 0],
  ['cancel', [1, -1], 95],
]
async function run(dev, root, variant, [scenario, steps, gap]) {
  const requests = []
  const cancel = scenario === 'cancel'
  const limited = scenario === 'single' || scenario === 'double'
  const slow = limited || scenario === 'pending' || scenario === 'rapid' || cancel
  const html = await readFile(join(root, variant, 'index.html'), 'utf8')
  const files = [...html.matchAll(/<img class="carrousel__img[^>]*srcset="([^"]+)"/g)].map((m) =>
    m[1].split(',').map((x) => x.trim().split(' ')[0]),
  )
  assert.equal(files.length, 4)
  const delay = (path, bytes) => {
    requests.push({ path, bytes })
    if (/\.(?:jpg|webp)$/.test(path) && !path.includes('thumbnail')) {
      const i = files.findIndex((candidates) => candidates.includes(path))
      if (limited) return
      if (i >= 0) return wait(i === 2 ? 1400 : slow && i !== 0 ? 950 : 180)
    }
  }
  const { page, close, issues, origin } = await projectPage(
    dev.browser,
    join(root, variant),
    390,
    3,
    delay,
    dev.open,
  )
  try {
    if (dev.real) await page.bringToFront()
    const cdp = await page.context().newCDPSession(page)
    const device = await page.evaluate(() => ({
      dpr: devicePixelRatio,
      touch: navigator.maxTouchPoints,
      ua: navigator.userAgent,
    }))
    assert.ok(device.touch > 0, 'No touchscreen')
    if (dev.real) assert.match(device.ua, /Android/)

    if (limited) {
      page.setDefaultTimeout(15000)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 200,
        downloadThroughput: 96 * 1024,
        uploadThroughput: 48 * 1024,
      })
    }
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    const imgs = page.locator('.carrousel__img')
    await imgs.first().waitFor({ state: 'visible' })
    await page.waitForFunction(
      (pending) =>
        Array.from(document.querySelectorAll('.carrousel__img')).every(
          (i, n) => n === 2 || (pending && n !== 0) || (i.complete && i.naturalWidth > 0),
        ),
      slow,
    )
    await imgs.first().evaluate((img) => img.decode())
    const secondReady = await imgs.nth(1).evaluate((i) => i.complete && i.naturalWidth > 0)
    const initial = await imgs.evaluateAll((images) =>
      images.map((i) => i.currentSrc && new URL(i.currentSrc).pathname),
    )
    assert.ok(!initial[2], 'Third image should be cold')
    assert.ok(!requests.some((r) => files[2].includes(r.path)))
    const firstBytes = requests.reduce((n, x) => n + x.bytes, 0)
    const view = await page.evaluate(() => {
      const photos = Array.from(document.querySelectorAll('.carrousel__img'))
      const s = (window.tapStats = { frames: 0, blank: 0, taps: [], shown: [], ends: [] })
      const now = () => Math.round(performance.now())
      document.addEventListener('click', () => s.taps.push(now()))
      document.addEventListener('transitionend', (e) => {
        if (photos.includes(e.target) && e.propertyName === 'opacity') s.ends.push(photos.indexOf(e.target))
      })
      function frame() {
        s.frames++
        const visible = photos.map((i) => {
          const css = getComputedStyle(i)
          const r = i.getBoundingClientRect()
          return (
            i.complete &&
            i.naturalWidth &&
            css.visibility === 'visible' &&
            Number(css.opacity) > 0 &&
            r.width &&
            Math.abs(r.y - i.parentElement.getBoundingClientRect().y) < 1
          )
        })
        const active = photos.findIndex((i) => i.classList.contains('active'))
        if (!visible.some(Boolean)) s.blank++
        if (visible[active] && s.shown.at(-1)?.[0] !== active) s.shown.push([active, now()])
        requestAnimationFrame(frame)
      }
      frame()
      return [innerWidth, innerHeight]
    })
    for (const [k, step] of steps.entries()) {
      if (k) await wait(gap)
      await tap(page, cdp, step)
    }
    const target = (steps.reduce((sum, step) => sum + step, 0) + files.length) % files.length
    // Let all late responses settle, including any discarded speculation.
    if (cancel) await wait(1800)
    await page.waitForFunction((i) => {
      const img = document.querySelectorAll('.carrousel__img')[i]
      return (
        (i === 0 || window.tapStats.ends.includes(i)) &&
        window.tapStats.shown.at(-1)?.[0] === i &&
        getComputedStyle(img).opacity === '1' &&
        !document.querySelector('[data-assettally-slide="out"]')
      )
    }, target)
    const stats = await page.evaluate(() => window.tapStats)
    assert.equal(stats.taps.length, steps.length)
    assert.equal(stats.blank, 0)
    assert.ok(stats.frames > 1)
    if (cancel || scenario === 'stop') assert.ok(!requests.some((r) => files[2].includes(r.path)))
    if (cancel)
      assert.deepEqual(
        stats.shown.map((s) => s[0]),
        [0],
      )
    else assert.ok(stats.ends.includes(target), 'Opacity transition missing or interrupted')
    const [path, width, resources] = await imgs.nth(target).evaluate(async (img) => {
      await img.decode()
      return [
        new URL(img.currentSrc).pathname,
        img.getBoundingClientRect().width,
        performance.getEntriesByType('resource').map((r) => [new URL(r.name).pathname, r.startTime]),
      ]
    })
    assert.ok(files[target].includes(path))
    assert.ok(width > 0)
    const encoded = (await sharp(join(root, variant, path)).metadata()).width
    assert.ok(encoded >= Math.min(1000, Math.round(device.dpr * width)))
    assert.deepEqual(issues, [])
    const bodyBytes = requests.reduce((n, x) => n + x.bytes, 0)
    const start = resources.find(([p]) => p === path)?.[1]
    const leadMs = cancel || start == null ? null : Math.round(stats.taps.at(-1) - start)
    const finalMs = cancel ? null : stats.shown.at(-1)[1] - stats.taps.at(-1)
    return {
      variant,
      scenario,
      device,
      view,
      initial,
      secondReady,
      firstBytes,
      bodyBytes,
      path,
      encoded,
      leadMs,
      finalMs,
      stats,
      requests,
    }
  } finally {
    await close()
  }
}

async function desktop() {
  const browser = await chromium.launch({ chromiumSandbox: true })
  return {
    browser,
    close: () => browser.close(),
    open: async () => ({
      page: await browser.newPage({
        isMobile: true,
        hasTouch: true,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        serviceWorkers: 'block',
      }),
    }),
  }
}
export async function slideTaps(root, serial, repeats) {
  const dev = serial ? { ...(await android(serial)), real: true } : await desktop()
  try {
    const rows = []
    for (let i = 0; i < repeats; i++) {
      for (const path of process.argv.includes('--throttle') ? limitedPaths : paths)
        for (const variant of i % 2 ? ['candidate', 'old'] : ['old', 'candidate']) {
          const r = await run(dev, root, variant, path)
          rows.push(r)
          console.log(
            i,
            variant,
            r.scenario,
            r.firstBytes,
            r.bodyBytes,
            r.leadMs,
            r.finalMs,
            r.stats.blank,
            r.secondReady,
          )
        }
    }
    return { mode: serial ? 'Android over USB' : 'emulated touch', version: dev.browser.version(), rows }
  } finally {
    await dev.close()
  }
}
