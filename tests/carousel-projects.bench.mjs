// Offline pinned input repositories. See docs/carousel-demand.zh-CN.md.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtemp, readFile, writeFile, cp, readdir, mkdir, stat, rm } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { build, version } from 'vite'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import current from '../dist/index.js'
import { similar } from '../dist/images.js'
import { projectPage, compareOutputs } from './project-server.mjs'

const [input, previous, output] = process.argv.slice(2)
assert.ok(
  output,
  'Usage: node tests/carousel-projects.bench.mjs repos previous/dist/index.js output.json [--costs-only | --throttle] [--repeat] [--same-images]',
)
const projects = {
  devmuhammadadam: ['f53204593cd24a61c7cee0594e54513df4d76958', 'imgs', 'opacity'],
  'jerwin-fernandez': ['ef4f5990ca041b6780d052ca8f900d1f79ed1836', 'img', 'display'],
  mateuszuchmanowicz: ['636b2fce41174885e7b425b19ccbf2439d15ad58', 'images', 'keyboard'],
  mi4en: ['4a9adbb132f8c5180bb973458a37565cd9d20219', 'images', 'transform'],
}
const prior = (await import(pathToFileURL(resolve(previous)).href)).default
const dir = await mkdtemp(resolve('.tmp-carousel-projects-'))
const browser = process.argv.includes('--costs-only')
  ? null
  : await chromium.launch({ chromiumSandbox: true })
const data = {
  node: process.version,
  vite: version,
  chromium: browser?.version(),
  projects,
  builds: [],
  results: [],
  slow: [],
}

async function prepare(name) {
  const [rev, folder] = projects[name]
  let src = resolve(input, name)
  if ((await readdir(src)).includes('.git')) {
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).trim(), rev)
  } else {
    assert.equal(
      execFileSync('unzip', ['-z', src + '.zip'], { encoding: 'utf8' })
        .trim()
        .split('\n')
        .at(-1),
      rev,
    )
    src = join(src, (await readdir(src))[0])
  }
  const root = join(dir, name)
  await mkdir(root, { recursive: true })
  for (const file of await readdir(src))
    if (/\.(css|js)$/.test(file) || ['js', 'css', folder].includes(file))
      await cp(join(src, file), join(root, file === folder ? 'public/' + file : file), { recursive: true })
  await writeFile(
    join(root, 'index.html'),
    (await readFile(join(src, 'index.html'), 'utf8'))
      .replace(/<script src="(?!https:)/g, '<script type="module" src="')
      .replace(/src="(?:\.\/)?(images?|imgs?)\//g, 'src="/$1/'),
  )
  for (const [variant, plugin] of [
    ['vite', null],
    ['old', prior],
    ['candidate', current],
  ]) {
    const run = () =>
      build({
        root,
        configFile: false,
        logLevel: 'error',
        cacheDir: join(root, '.cache', variant),
        build: { outDir: variant },
        plugins: plugin ? [plugin({ report: 'detailed' })] : [],
      })
    const start = performance.now()
    await run()
    const coldMs = Math.round(performance.now() - start)
    const report = plugin ? JSON.parse(await readFile(join(root, '.assettally/build.json'))) : {}
    const again = performance.now()
    await run()
    const warmMs = Math.round(performance.now() - again)
    let bytes = 0
    for (const file of await readdir(join(root, variant), { recursive: true, withFileTypes: true }))
      if (file.isFile()) bytes += (await stat(join(file.parentPath, file.name))).size
    data.builds.push({
      name,
      variant,
      coldMs,
      warmMs,
      bytes,
      encoded: report.encoded,
      slides: report.changes?.deferredSlides,
    })
  }
  return { native: src, vite: join(root, 'vite'), old: join(root, 'old'), candidate: join(root, 'candidate') }
}

const tested = new Set()
async function compare(root, original, image, ref) {
  assert.deepEqual(image.box, ref.box)
  assert.deepEqual(image.state, ref.state)
  const key = JSON.stringify([root, image.url, ref.url])
  if (tested.has(key)) return
  const [a, b] = await Promise.all([readFile(join(original, ref.url)), readFile(join(root, image.url))])
  if (!a.equals(b)) {
    const source = sharp(a),
      actual = sharp(b)
    const meta = await source.metadata(),
      out = await actual.metadata()
    assert.equal(out.width, meta.width)
    assert.equal(out.height, meta.height)
    if (meta.icc) assert.ok(meta.icc.equals(out.icc))
    assert.ok(
      similar(
        await source.removeAlpha().raw().toBuffer(),
        await actual.removeAlpha().raw().toBuffer(),
        meta.width,
      ),
      image.url,
    )
  }
  tested.add(key)
}
const totals = (log) => ({
  bytes: log.reduce((n, x) => n + x.bytes, 0),
  images: log.filter((x) => /\.(?:jpe?g|webp|png)$/.test(x.p)).length,
})
async function interact(name, variant, root, width, dpr, slow = false, late = false) {
  const mode = projects[name][2]
  const fade = mode === 'display',
    opacity = mode === 'opacity',
    keyboard = mode === 'keyboard'
  const shared = slow === 'shared' || slow === 'save-data'
  const delay = async (p, n) => {
    if (/\.(?:jpe?g|webp)$/.test(p))
      await sleep(220 + Math.round(n / 1500) + (/\/0?3\.jpg$/.test(p) ? 2200 : 0))
  }
  const { page, log, origin, issues, external, close } = await projectPage(
    browser,
    root,
    width,
    dpr,
    slow && !shared
      ? delay
      : mode === 'transform'
        ? (p) => (late ? /\.jpe?g$/.test(p) : /\.js$/.test(p)) && sleep(500)
        : undefined,
  )
  const row = { name, variant, width, dpr, late, issues, external, log, shots: [] }
  const nav = async (i, forward) => {
    if (fade) await page.locator(forward ? '#arrow-next' : '#arrow-prev').click()
    else if (keyboard || opacity) await page.keyboard.press(forward ? 'ArrowRight' : 'ArrowLeft')
    else await page.locator('.images-lineup img').nth(i).click()
  }
  try {
    if (shared) {
      page.setDefaultTimeout(20000)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 200,
        downloadThroughput: 384 * 1024,
        uploadThroughput: 96 * 1024,
      })
      await page.addInitScript(
        (flag) => Object.defineProperty(navigator, 'connection', { value: { saveData: flag } }),
        slow === 'save-data',
      )
    }
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    if (fade) await page.mouse.move(width / 2, 400)
    await page.evaluate((mode) => {
      const images = Array.from(
        document.querySelectorAll(mode === 'transform' ? '.carousel-slide img' : 'img'),
      )
      const chosen = () =>
        mode === 'display'
          ? images.findIndex((i) => i.parentElement.style.display === 'block')
          : mode === 'opacity'
            ? images.findIndex((i) => i.classList.contains('active'))
            : mode === 'keyboard'
              ? Array.from(document.querySelectorAll('.dots span')).findIndex((i) =>
                  i.classList.contains('active'),
                )
              : Array.from(document.querySelectorAll('.images-lineup img')).findIndex((i) =>
                  i.classList.contains('previewed'),
                )
      const ready = (i) => i.complete && i.naturalWidth && i.getClientRects().length
      const target = (i) => images[mode === 'keyboard' ? 0 : i]
      window.good = (i) =>
        chosen() === i &&
        !!ready(target(i)) &&
        (mode !== 'keyboard' || target(i).currentSrc.endsWith('/img' + (i + 1) + '.jpg'))
      window.frame = async (i) => {
        const image = target(i)
        await image.decode()
        const r = image.getBoundingClientRect()
        const state =
          mode === 'keyboard'
            ? document.querySelector('h1').textContent
            : mode === 'opacity'
              ? document.querySelector('#slide-number').textContent
              : mode === 'display'
                ? Array.from(document.querySelectorAll('.dot-navigation')).findIndex((n) =>
                    n.classList.contains('active-dot'),
                  )
                : chosen()
        return {
          box: [r.x + scrollX, r.y + scrollY, r.width, r.height].map(Math.round),
          state,
          url: new URL(image.currentSrc).pathname,
        }
      }
      const stats = (window.stats = { frames: 0, blank: 0, events: [], changes: [], inputs: [] })
      const now = () => Math.round(performance.now())
      for (const type of ['click', 'keyup'])
        document.addEventListener(type, () => stats.inputs.push(now()), true)
      for (const type of ['transitionrun', 'animationstart'])
        document.addEventListener(type, (e) => {
          if (images.includes(e.target) || images.some((i) => i.parentElement === e.target))
            stats.events.push([type, now()])
        })
      window.sample = () => {
        const next = chosen()
        const visible = images.some((i) => ready(i) && Number(getComputedStyle(i).opacity) > 0.01)
        if (!visible) stats.blank++
        stats.frames++
        if (next >= 0 && window.good(next) && stats.changes.at(-1)?.[0] !== next)
          stats.changes.push([next, now()])
        requestAnimationFrame(window.sample)
      }
    }, mode)
    const good = (i) => page.waitForFunction((i) => window.good(i), i)
    await good(0)
    if (shared) {
      row.mode = slow
      row.firstMs = await page.evaluate(() => {
        window.sample()
        return Math.round(performance.now())
      })
      for (const i of [1, 2]) {
        await page.waitForTimeout(105)
        await nav(i, true)
        await good(i)
        await page.waitForFunction((i) => window.stats.changes.at(-1)?.[0] === i, i)
      }
      const stats = (row.stats = await page.evaluate(() => window.stats))
      assert.equal(stats.blank, 0)
      assert.equal(stats.inputs.length, 2)
      assert.deepEqual(
        stats.changes.map((c) => c[0]),
        [0, 1, 2],
      )
      row.adjacentMs = stats.changes[1][1] - stats.inputs[0]
      row.finalMs = stats.changes[2][1] - stats.inputs[1]
      return row
    }
    if (slow) {
      await page.waitForFunction(() => document.images[1].naturalWidth > 0)
      await page.waitForTimeout(125)
      await page.evaluate(() => window.sample())
      for (const [i, forward] of [
        [1, true],
        [2, true],
        [3, true],
        [2, false],
      ]) {
        await nav(i, forward)
        await page.waitForTimeout(105)
      }
      await good(2)
      await page.waitForTimeout(1120)
      const stats = await page.evaluate(() => window.stats)
      row.stats = stats
      row.adjacentMs = stats.changes.find((x) => x[0] === 1)?.[1] - stats.inputs[0]
      row.finalMs = stats.changes.at(-1)[1] - stats.inputs.at(-1)
      assert.equal(stats.changes.at(-1)[0], 2)
      assert.equal(stats.inputs.length, 4)
      assert.ok(stats.events.length)
      assert.ok(Number.isFinite(row.adjacentMs))
      if (variant === 'candidate') assert.equal(stats.blank, 0)
    } else {
      await page.waitForLoadState('networkidle')
      row.initial = totals(log)
      const count = keyboard ? 3 : 5
      const save = async (i) => {
        await good(i)
        if (mode === 'transform' && row.shots.length)
          await page
            .locator('.carousel-slide')
            .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
        const shot = await page.evaluate((i) => window.frame(i), i)
        if (fade || mode === 'transform') assert.equal(shot.state, i)
        row.shots.push(shot)
      }
      await save(0)
      for (let i = 1; i < count; i++) {
        await nav(i, true)
        await save(i)
        if (i === 2 || i === 1) {
          await page.evaluate(() =>
            Promise.all(
              Array.from(document.querySelectorAll('img[data-assettally-slide][loading="eager"]'), (i) =>
                i.decode(),
              ),
            ),
          )
          row['to' + (i + 1)] = totals(log)
        }
      }
      if (fade || keyboard) await nav(0, true)
      else if (opacity) await page.locator('#indicators li').first().click()
      else await nav(0, false)
      await save(0)
      row.total = totals(log)
      if (fade) {
        await page.locator('.dot-navigation').nth(2).click()
        await good(2)
        await page.locator('#arrow-prev').click()
        await good(1)
        if (width === 390) {
          // Moving out resumes the original timer. Mouseover must have kept the
          // index stable throughout the preceding manual sequence.
          await page.locator('#slider-container').dispatchEvent('mouseleave')
          await good(2)
        }
      }
      if (keyboard) {
        await page.keyboard.press('ArrowLeft')
        await good(2)
        if (width === 390) await good(0)
      }
      if (opacity) {
        await page.keyboard.press('ArrowLeft')
        await good(0)
      }
      assert.equal(row.shots[0].url, row.shots.at(-1).url)
    }
    assert.deepEqual(issues, [])
    return row
  } finally {
    await close()
  }
}
try {
  for (const name of Object.keys(projects)) {
    const roots = await prepare(name)
    if (process.argv.includes('--same-images'))
      data.builds.find((b) => b.variant === 'candidate' && b.name === name).sameImages = await compareOutputs(
        join(dir, name),
      )
    if (!browser) continue
    if (process.argv.includes('--throttle')) {
      if (!['opacity', 'display'].includes(projects[name][2])) continue
      for (let i = 0; i < (process.argv.includes('--repeat') ? 3 : 1); i++) {
        for (const mode of i % 2 ? ['save-data', 'shared'] : ['shared', 'save-data']) {
          const row = await interact(name, 'candidate', roots.candidate, 390, 3, mode)
          data.slow.push(row)
          console.log('limited', name, mode, row.firstMs, row.adjacentMs, row.finalMs, row.stats.blank)
        }
      }
      continue
    }
    // This app captures clientWidth once before DOMContentLoaded. Test
    // both orders instead of comparing different races across builds.
    for (const [width, dpr, late] of [[1366, 1], [390, 3], ...(name === 'mi4en' ? [[390, 3, true]] : [])]) {
      let baseline
      for (const [variant, root] of Object.entries(roots)) {
        console.log('run', name, variant, width)
        const row = await interact(name, variant, root, width, dpr, false, late)
        baseline ??= row
        for (const [i, shot] of row.shots.entries())
          await compare(root, roots.native, shot, baseline.shots[i])
        console.log(row.initial.bytes, row.to2.bytes, row.to3.bytes, row.total.bytes)
        data.results.push(row)
      }
    }
    if (['opacity', 'display'].includes(projects[name][2])) {
      for (let n = 0; n < (process.argv.includes('--repeat') ? 3 : 1); n++)
        for (const variant of ['old', 'candidate']) {
          const row = await interact(name, variant, roots[variant], 390, 3, true)
          data.slow.push(row)
          console.log('slow', name, variant, row.stats.blank, row.adjacentMs, row.finalMs)
        }
    }
  }
} finally {
  await browser?.close()
  await writeFile(output, JSON.stringify({ ...data, checked: tested.size }, null, 2) + '\n')
  await rm(dir, { recursive: true, force: true })
}
