// Run only on the reviewed revisions below. No third-party installation or Vite configuration.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, version } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import assetTally from '../dist/index.js'
import { projectPage, compareOutputs } from './project-server.mjs'

const [base, ...requested] = process.argv.slice(2)
assert.ok(base, 'See docs/preflight-0.2.2.zh-CN.md for pinned repositories and setup')
const old = (await import(pathToFileURL(resolve(base, 'prior/dist/index.js')).href)).default
const pins = {
  grilli: '87881dc560cf50c908471b90db95adffe1c0a866',
  room: '507a2aab40c3cff69ccc3c3880e84fb287584049',
  vanilla: 'adc66a181a67049fb413c8862181ddc6c45ba22b',
  cart: '53ba05b8013b47c9bd5c56d8e0b1767a077e4d8b',
  basic: 'de831f4864198dae96ccba55049771dadcbb865a',
}
const projects = {
  music: ['vanilla', 'music-player', ['script.js', 'style.css'], ['images', 'music']],
  video: ['basic', '09-video/final', ['styles.css', 'app.js'], ['preloader.gif', 'video.mp4']],
  menu: ['basic', '08-menu/final', ['styles.css', 'app.js', 'menu-item.jpeg'], ['images']],
  cart: ['cart', '', ['main.js', 'style.css', 'data.json'], ['assets']],
  room: ['room', '', ['src', 'public'], []],
  grilli: ['grilli', '', ['assets', 'favicon.svg'], []],
}
async function prepare(name, root) {
  const [repo, sub, files, assets] = projects[name]
  const dir = resolve(base, 'repos', repo)
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), pins[repo])
  assert.equal(git('status', '--porcelain'), '')
  const src = join(dir, sub)
  await mkdir(root, { recursive: true })
  for (const file of files) await cp(join(src, file), join(root, file), { recursive: true })
  for (const file of assets) await cp(join(src, file), join(root, 'public', file), { recursive: true })
  const html = (await readFile(join(src, 'index.html'), 'utf8'))
    .replace(/<script src="(?!http)/g, '<script type="module" src="')
    .replace(/src="(?:\.\/)?(music\/|images\/|video.mp4|preloader.gif)/g, 'src="/$1')
  await writeFile(join(root, 'index.html'), html)
  if (name === 'room') {
    const cli = resolve(base, 'tools/node_modules/tailwindcss/lib/cli.js')
    const css = execFileSync(
      process.execPath,
      [cli, '-i', 'src/index.css', '--content', './index.html,./src/**/*.{jsx,js}'],
      { cwd: root },
    )
    await writeFile(join(root, 'src/index.css'), css)
  }
}
const media = /\.(mp3|mp4)$/
const bytes = (log) => log.reduce((n, r) => n + (media.test(r.p) ? 0 : r.bytes), 0)
async function exercise(browser, root, name, width, dpr) {
  const { page, origin, issues, log, close } = await projectPage(browser, root, width, dpr, (p) =>
    /\.(js|gif)$/.test(p) ? new Promise((r) => setTimeout(r, 150)) : undefined,
  )
  const state = [],
    pixels = []
  const click = (s) => page.locator(s).click()
  const shot = async (selector) => {
    const img = page.locator(selector).first()
    const p = await img.evaluate(async (el) => {
      await el.decode()
      const c = document.createElement('canvas')
      c.width = c.height = 16
      const ctx = c.getContext('2d')
      ctx.drawImage(el, 0, 0, 16, 16)
      return Array.from(ctx.getImageData(0, 0, 16, 16).data)
    })
    assert.ok(p.some((i) => i))
    pixels.push(p)
  }
  try {
    await page.goto(origin, { waitUntil: 'load' })
    if (name !== 'music' && name !== 'video') await page.waitForLoadState('networkidle')
    const first = bytes(log)
    if (name === 'room') {
      if (width === 390) {
        await click('nav button')
        assert.ok(await page.locator('#navLinks').isVisible())
        await click('nav button')
        assert.ok(await page.locator('#navBrand').isVisible())
      }
      for (const index of [-1, 1, 1, 0, 0]) {
        if (index >= 0) await page.locator('header > div button').nth(index).click()
        await shot('header img')
        state.push(await page.locator('h1').innerText())
        assert.equal(await page.locator('header img').getAttribute('alt'), state.at(-1))
      }
      assert.equal(new Set(state).size, 3)
      assert.equal(state.at(-1), state[0])
    } else if (name === 'cart') {
      assert.equal(await page.locator('.product').count(), 9)
      await shot('#image-1')
      for (const id of ['btn-1', 'img-add-1', 'btn-2', 'remove-product-2']) await click('#' + id)
      state.push(await page.locator('#cart-total-amount').innerText())
      assert.match(state[0], /13\.00/)
      await click('.cart-confirm-order')
      assert.ok(await page.locator('dialog[open]').isVisible())
      assert.equal(await page.locator('#confirmation-total-price').innerText(), '$13.00')
      await shot('.confirmation-product img')
      await Promise.all([page.waitForEvent('load'), click('.confirmation-start-new')])
      assert.ok(await page.locator('.cart-container-empty').isVisible())
      assert.equal(await page.locator('body.dont-move').count(), 0)
    } else if (name === 'music') {
      await page.locator('audio').evaluate((el) => (el.muted = true))
      for (const id of ['', 'next', 'next', 'prev', 'prev']) {
        if (id) await click('#' + id)
        const song = await page.locator('#title').textContent()
        state.push(song)
        await page.waitForFunction(
          (song) => document.querySelector('audio').currentSrc.endsWith('/' + song + '.mp3'),
          song,
        )
        await shot('#cover')
      }
      assert.deepEqual(state, ['ukulele', 'hey', 'summer', 'hey', 'ukulele'])
      await page.waitForFunction(() => document.querySelector('audio').currentTime > 0)
      await click('#play')
      assert.ok(await page.locator('audio').evaluate((el) => el.paused))
    } else if (name === 'video') {
      await page.locator('.preloader.hide-preloader').waitFor({ state: 'hidden' })
      assert.equal(await page.locator('.hide-preloader').count(), 1)
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0)
      for (const paused of [true, false]) {
        await click('.switch-btn')
        await page.waitForFunction((p) => document.querySelector('video').paused === p, paused)
        state.push(await page.locator('.switch-btn.slide').count())
      }
      assert.deepEqual(state, [1, 0])
    } else if (name === 'menu') {
      for (const id of ['all', 'breakfast', 'lunch', 'shakes', 'all']) {
        await click('[data-id="' + id + '"]')
        state.push(await page.locator('article h4:first-child').allTextContents())
        await shot('article img')
      }
      assert.deepEqual(state[0], state.at(-1))
      assert.equal(new Set(state.map((a) => a[0])).size, 3)
    } else {
      await page.locator('body.loaded').waitFor()
      assert.notEqual(await page.locator('body').evaluate((el) => getComputedStyle(el).overflow), 'hidden')
      if (width === 390) {
        await click('.nav-open-btn')
        assert.equal(await page.locator('body.nav-active [data-navbar].active').count(), 1)
        await click('.close-btn')
        assert.equal(await page.locator('body.nav-active').count(), 0)
      } else {
        for (const button of ['next', 'prev']) {
          await click('[data-' + button + '-btn]')
          state.push(
            await page
              .locator('[data-hero-slider-item]')
              .evaluateAll((els) => els.findIndex((el) => el.classList.contains('active'))),
          )
          await shot('[data-hero-slider-item].active img')
        }
        assert.deepEqual(state, [1, 0])
      }
      await page.locator('input[name=name]').fill('Local test')
      assert.equal(await page.locator('input[name=name]').inputValue(), 'Local test')
      await page.mouse.wheel(0, 600)
      await page.waitForFunction(() => scrollY > 0)
    }
    if (name !== 'music' && name !== 'video') await page.waitForLoadState('networkidle')
    // The upstream music demo references two absent time labels in DurTime.
    const errors = [...new Set(issues)]
    if (name === 'music')
      assert.ok(
        errors.every((e) => typeof e === 'string' && /null.*innerHTML/.test(e)),
        JSON.stringify(errors),
      )
    else assert.deepEqual(errors, [])
    return { first, total: bytes(log), state, pixels, errors }
  } finally {
    await close()
  }
}
const scratch = await mkdtemp(resolve('.tmp-preflight-'))
const browser = await chromium.launch({ chromiumSandbox: true })
const results = { node: process.version, vite: version, chromium: browser.version(), pins, rows: [] }
try {
  for (const name of requested.length ? requested : Object.keys(projects)) {
    assert.ok(Object.hasOwn(projects, name))
    const root = join(scratch, name)
    await prepare(name, root)
    for (const [variant, plugin] of Object.entries({ vite: null, old, candidate: assetTally })) {
      console.log('build', name, variant)
      await build({
        root,
        configFile: false,
        logLevel: 'error',
        cacheDir: '.vite-' + variant,
        plugins: [...(name === 'room' ? [react()] : []), ...(plugin ? [plugin()] : [])],
        build: { outDir: variant },
      })
    }
    const same = await compareOutputs(root)
    for (const [width, dpr] of [
      [390, 3],
      [1366, 1],
    ]) {
      let reference
      for (const variant of ['vite', 'old', 'candidate']) {
        console.log('run', name, width, variant)
        const row = await exercise(browser, join(root, variant), name, width, dpr)
        reference ??= row
        assert.deepEqual(row.state, reference.state)
        assert.deepEqual(row.errors, reference.errors)
        let maxError = 0
        for (const [i, p] of row.pixels.entries())
          maxError = Math.max(
            maxError,
            p.reduce((s, n, j) => s + Math.abs(n - reference.pixels[i][j]), 0) / p.length,
          )
        assert.ok(maxError < 5, name + ' image changed: ' + maxError)
        console.log('result', row.first, row.total, maxError.toFixed(2))
        results.rows.push({ ...row, name, width, dpr, variant, maxError, same, pixels: undefined })
      }
    }
  }
} finally {
  await browser.close()
  await writeFile(
    join(base, requested.length ? requested.join('-') + '.json' : 'projects.json'),
    JSON.stringify(results, null, 2) + '\n',
  )
  await rm(scratch, { recursive: true, force: true })
}
