// Offline integration check. See docs/dynamic-swaps.zh-CN.md for pinned input repositories.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { readFile, writeFile, readdir, mkdir, cp, mkdtemp, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build, version } from 'vite'
import current from '../dist/index.js'
import { similar, equalRgba } from '../dist/images.js'
import { chromium } from 'playwright-core'
import { projectPage, compareOutputs } from './project-server.mjs'
import sharp from 'sharp'

const [repos, previous, output] = process.argv.slice(2)
assert.ok(
  output,
  'Usage: node tests/swap-projects.bench.mjs repos previous/dist/index.js output.json [--series [--same-images] [--costs-only | --slow-slides | (--touch | --android SERIAL) [--repeat] [--throttle]]]',
)
const prior = (await import(pathToFileURL(resolve(previous)).href)).default
const projects = {
  GutarManboy1: 'a8b156325be47445afd9712e205f1d1b1f515cc7',
  kevinwangombe: '66bfd77487b10abec0d76abc549d0855a8b789b4',
  MartinMorici: '2ae6b65178c345855f6bd534949c5265498ec7f7',
  himym413: '0c9cceada5513998bcbff8f5701a001f15c137f5',
  infiniteoo: 'd69dc66584a9be20ff3ad4305bf3cfcbe45673a0',
  MohsAkhtar: 'ac92c61da398b878944aa0743b67e647fa6e0eb8',
}
const series = process.argv.includes('--series')
const variants = series
  ? ['native', 'vite', 'old', 'candidate']
  : ['native', 'vite', 'old', 'candidate', 'old-tuned', 'candidate-tuned']
const results = []
const builds = []
const costsOnly = series && process.argv.includes('--costs-only')
const androidIndex = process.argv.indexOf('--android')
const taps = process.argv.includes('--touch') || androidIndex >= 0
const serial = androidIndex >= 0 ? process.argv[androidIndex + 1] : undefined
if (androidIndex >= 0) assert.ok(serial && !serial.startsWith('-'), '--android requires an adb serial')
if (process.argv.includes('--throttle')) assert.ok(taps, '--throttle requires a touch test')
if (taps) assert.ok(series && !costsOnly, 'Touch tests require --series and a browser')
const dir = await mkdtemp(resolve('.tmp-swap-projects-'))
let navigation
const browser = costsOnly || taps ? null : await chromium.launch({ chromiumSandbox: true })
async function prepare(name) {
  const src = resolve(repos, name),
    root = join(dir, name),
    folder = name === 'infiniteoo' ? 'img' : 'images'
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).trim()
  assert.equal(revision, projects[name], name)
  await mkdir(root, { recursive: true })
  for (const x of await readdir(src))
    if (/\.(css|js)$/.test(x) || ['css', 'js'].includes(x))
      await cp(join(src, x), join(root, x), { recursive: true })
  const source = await readFile(join(src, 'index.html'), 'utf8')
  // The shirt demo stores its PNGs one directory above the HTML references.
  // Fix this in all copies. ES modules additionally need a declared loop binding.
  if (name === 'GutarManboy1') {
    await mkdir(join(root, 'public', folder), { recursive: true })
    for (const n of [1, 2, 3]) {
      const file = 'image' + n + '.png'
      await cp(join(src, file), join(root, 'public', folder, file))
    }
    await cp(join(root, 'public'), join(root, 'native'), { recursive: true })
    for (const file of ['index.html', 'index.js', 'style.css'])
      await cp(join(src, file), join(root, 'native', file))
    const js = await readFile(join(src, 'index.js'), 'utf8')
    await writeFile(join(root, 'index.js'), js.replaceAll('for(bt of', 'for(let bt of'))
  } else await cp(join(src, folder), join(root, 'public', folder), { recursive: true })
  const html = source
    .replace(/<script src=/g, '<script type="module" src=')
    .replace(/(src|href)="(?:\.\/)?(img|images)\//g, '$1="/$2/')
  await writeFile(join(root, 'index.html'), html)
  for (const variant of variants.slice(1)) {
    const tuned = variant.includes('tuned'),
      plugin = variant.startsWith('old') ? prior : current
    const plugins =
      variant === 'vite'
        ? []
        : [
            plugin({
              report: 'detailed',
              ...(tuned
                ? {
                    rules: [
                      {
                        name: 'main',
                        match: {
                          asset:
                            name === 'GutarManboy1'
                              ? 'public/images/image1.png'
                              : name === 'infiniteoo'
                                ? 'public/img/img1.jpg'
                                : name === 'MohsAkhtar'
                                  ? 'public/images/image1.jpg'
                                  : 'public/images/image-product-1.jpg',
                        },
                        sizes: '(max-width: 1000px) 100vw, 1000px',
                        quality: 96,
                        widths: [400],
                      },
                    ],
                  }
                : {}),
            }),
          ]
    const config = { configFile: false, root, logLevel: 'error', build: { outDir: variant } }
    // Isolate the two builds so the candidate cannot reuse the earlier encoder's cache.
    if (series) config.cacheDir = join(root, '.cache', variant)
    const start = performance.now()
    await build({ ...config, plugins })
    if (series) {
      const coldMs = Math.round(performance.now() - start)
      const { encoded, budgetSkips, skippedVariants, peakDecodeBytes } =
        variant === 'vite' ? {} : JSON.parse(await readFile(join(root, '.assettally/build.json')))
      const again = performance.now()
      await build({ ...config, plugins: variant === 'vite' ? [] : [plugin({ report: 'detailed' })] })
      const warmMs = Math.round(performance.now() - again)
      let bytes = 0
      for (const file of await readdir(join(root, variant), { recursive: true, withFileTypes: true }))
        if (file.isFile()) bytes += (await stat(join(file.parentPath, file.name))).size
      builds.push({
        name,
        variant,
        coldMs,
        warmMs,
        bytes,
        encoded,
        budgetSkips,
        skippedVariants,
        peakDecodeBytes,
      })
    }
  }
}
async function run(name, variant, width, dpr) {
  const root =
    variant === 'native' && name !== 'GutarManboy1' ? resolve(repos, name) : join(dir, name, variant)
  const { log, issues, external, origin, page, close } = await projectPage(browser, root, width, dpr)
  const mobile = width < 800
  let selector = '#current',
    next = '.imgs img:nth-child(2)',
    back = '.imgs img:nth-child(1)'
  if (name === 'GutarManboy1') {
    selector = '#productImg'
    next = '.controls .btn:nth-child(2)'
    back = '.controls .btn:nth-child(1)'
  }
  if (name === 'kevinwangombe') {
    selector = mobile ? '#mobile-main-img' : '#main-img'
    next = mobile ? '#mobile-next' : '.gallery__thumb[data-index="1"]'
    back = mobile ? '#mobile-prev' : '.gallery__thumb[data-index="0"]'
  }
  if (name === 'MartinMorici') {
    selector = mobile ? '.carrousel__img.active' : '.gallery__big'
    next = mobile ? '.carrousel__next' : '.gallery__thumbnail div:nth-child(2) img'
    back = mobile ? '.carrousel__prev' : '.gallery__thumbnail div:nth-child(1) img'
  }
  if (name === 'himym413') {
    selector = 'main .main-image'
    next = mobile ? 'main .background-for-next-btn' : 'main .img2'
    back = mobile ? 'main .background-for-previous-btn' : 'main .img1'
  }
  const result = { name, variant, width, dpr, issues, external, requests: log }
  const changed = (prev) =>
    page.waitForFunction(
      ([sel, old]) => {
        const img = document.querySelector(sel)
        return img?.complete && img.naturalWidth && img.currentSrc && new URL(img.currentSrc).pathname !== old
      },
      [selector, prev],
    )
  const shot = async () => {
    const a = await page.locator(selector).evaluate(async (img) => {
      await img.decode()
      // A one-step 16px canvas read can point-sample different fine detail
      // at different densities. Average the same 16x16 cells in every image.
      const surface = document.createElement('canvas')
      surface.width = surface.height = 256
      const ctx = surface.getContext('2d')
      ctx.drawImage(img, 0, 0, 256, 256)
      const raster = ctx.getImageData(0, 0, 256, 256).data
      const pixels = Array(16 * 16 * 4).fill(0)
      for (let y = 0; y < 256; y++)
        for (let x = 0; x < 256; x++)
          for (let c = 0; c < 4; c++)
            pixels[((y >> 4) * 16 + (x >> 4)) * 4 + c] += raster[(y * 256 + x) * 4 + c] / 256
      const box = img.getBoundingClientRect()
      return {
        responsive: !!img.srcset,
        src: new URL(img.src).pathname,
        current: new URL(img.currentSrc).pathname,
        width: Math.round(box.width),
        height: Math.round(box.height),
        pixels,
      }
    })
    a.encodedWidth = (await sharp(join(root, a.current)).metadata()).width
    return a
  }
  try {
    await page.goto(origin)
    await page.waitForLoadState('load')
    if (await page.locator('img[data-assettally-slide]').count()) await page.waitForLoadState('networkidle')
    result.initial = await shot()
    if (series && selector === '#current') {
      result.thumbs = await page.locator('.imgs img').evaluateAll((images) =>
        images.map((img) => ({
          current: new URL(img.currentSrc).pathname,
          width: Math.round(img.getBoundingClientRect().width),
          height: Math.round(img.getBoundingClientRect().height),
        })),
      )
      for (const thumb of result.thumbs)
        thumb.encodedWidth = (await sharp(join(root, thumb.current)).metadata()).width
    }
    result.bytes = log.reduce((s, x) => s + x.bytes, 0)
    result.images = log.filter((x) => /\.(jpe?g|png|webp)$/.test(x.p)).reduce((s, x) => s + x.bytes, 0)
    result.count = log.length
    const clickOptions = name === 'himym413' && mobile ? { position: { x: 9, y: 12 } } : {}
    await page.locator(next).first().click(clickOptions)
    await changed(result.initial.current)
    result.next = await shot()
    if (name === 'GutarManboy1')
      assert.equal(await page.locator(next).evaluate((e) => e.classList.contains('active')), true)
    result.afterNext = log.reduce((s, x) => s + x.bytes, 0)
    if (series) {
      const third = next
        .replace('nth-child(2)', 'nth-child(3)')
        .replace('index="1"', 'index="2"')
        .replace('.img2', '.img3')
      await page.locator(third).first().click(clickOptions)
      await changed(result.next.current)
      result.third = await shot()
      await page
        .locator(third === next ? back : next)
        .first()
        .click(clickOptions)
      await changed(result.third.current)
      result.repeat = await shot()
    }
    await page.locator(back).first().click(clickOptions)
    await changed((result.repeat ?? result.next).current)
    result.back = await shot()
    if (name === 'kevinwangombe') {
      await page.locator('#qty-plus').click()
      await page.locator('#add-to-cart-btn').click()
      result.cart = await page.locator('#cart-badge').textContent()
    }
    // Keep the original download boundary comparable. Test lightbox
    // interaction separately, including its own image selection and close.
    result.total = log.reduce((s, x) => s + x.bytes, 0)
    if (series && !mobile && ['kevinwangombe', 'himym413'].includes(name)) {
      const first = name === 'kevinwangombe'
      await page.locator(selector).click()
      selector = first ? '#lightbox-main-img' : '.main-image-lightbox'
      await page.locator(selector).waitFor({ state: 'visible' })
      result.zoom = await shot()
      await page.locator(first ? '#lightbox-next' : '.lightbox .img2').click()
      await changed(result.zoom.current)
      result.zoomNext = await shot()
      await page.locator(first ? '#lightbox-close' : '.close-lightbox').click()
      await page.locator(selector).waitFor({ state: 'hidden' })
      result.withZoom = log.reduce((s, x) => s + x.bytes, 0)
    }
  } catch (e) {
    issues.push(e.message.slice(0, 290))
  } finally {
    await close()
  }
  result.total ??= log.reduce((s, x) => s + x.bytes, 0)
  return result
}

const checked = new Set()
const nativeJpegs = []
async function verifyImage(row, image, ref) {
  if (row.variant !== 'candidate' || image.current === ref.current) return
  const key = JSON.stringify([row.name, image.current, ref.current])
  if (checked.has(key)) return
  const root = join(dir, row.name)
  const original = join(root, 'public', ref.current)
  const actual = join(root, row.variant, image.current)
  const meta = await sharp(original).metadata(),
    out = await sharp(actual).metadata()
  assert.equal(out.width, image.encodedWidth)
  if (meta.icc) assert.ok(meta.icc.equals(out.icc), 'ICC bytes changed')
  for (const ignoreIcc of meta.icc ? [true, false] : [false]) {
    const src = sharp(original, { ignoreIcc })
    if (out.width < meta.width) src.resize(out.width)
    const decoded = sharp(actual, { ignoreIcc })
    const png = meta.format === 'png'
    const a = await (png ? src.ensureAlpha() : src).raw().toBuffer()
    const b = await (png ? decoded.ensureAlpha() : decoded).raw().toBuffer()
    if (png) assert.ok(equalRgba(a, b, false), 'alpha or visible pixel mismatch')
    else assert.ok(similar(a, b, out.width), 'decoded pixel gate: ' + ref.current + ' at ' + out.width)
    if (meta.format === 'jpeg' && out.format === 'jpeg' && out.width === meta.width && !ignoreIcc) {
      let error = 0
      for (let i = 0; i < a.length; i++) error += (a[i] - b[i]) ** 2
      const psnr = 10 * Math.log10((a.length * 255 ** 2) / error)
      // Independently measure horizontal and vertical detail in the deployed files.
      const energy = (data) => {
        let sum = 0
        const stride = out.width * 3
        for (let y = 0; y < out.height; y++)
          for (let x = 0; x < stride; x++) {
            const i = y * stride + x
            if (x >= 3) sum += (data[i] - data[i - 3]) ** 2
            if (y) sum += (data[i] - data[i - stride]) ** 2
          }
        return sum
      }
      const contrast = Math.sqrt(energy(b) / energy(a))
      assert.ok(psnr >= 42 && contrast >= 0.97 && contrast <= 1.03)
      nativeJpegs.push({
        name: row.name,
        original: ref.current,
        file: image.current,
        width: out.width,
        psnr,
        contrast,
      })
    }
  }
  checked.add(key)
}
async function check(row, baseline) {
  assert.deepEqual(row.issues, [])
  if (series && row.variant === 'candidate') {
    assert.equal(row.next.current, row.repeat.current)
    assert.equal(row.initial.current, row.back.current)
    for (const step of ['initial', 'next', 'third', 'repeat', 'back'])
      assert.equal(row[step].src, baseline[step].src, step + ' business URL')
  }
  if (row.thumbs)
    for (const [i, image] of row.thumbs.entries()) {
      const ref = baseline.thumbs[i]
      await verifyImage(row, image, ref)
      assert.equal(image.width, ref.width)
      assert.ok(Math.abs(image.height - ref.height) <= 1)
      assert.ok(
        image.encodedWidth >= Math.min(ref.encodedWidth, image.width * row.dpr),
        'thumbnail ' + i + ' density',
      )
    }
  const steps = series ? ['initial', 'next', 'third', 'repeat', 'back'] : ['initial', 'next', 'back']
  if (baseline.zoom) steps.push('zoom', 'zoomNext')
  for (const key of steps) {
    const image = row[key],
      ref = baseline[key]
    await verifyImage(row, image, ref)
    assert.equal(image.width, ref.width, key + ' width')
    assert.ok(
      Math.abs(image.height - ref.height) <= (series ? 1 : 0),
      key + ' height ' + image.height + ' vs ' + ref.height,
    )
    assert.ok(image.width > 0 && image.height > 0)
    const error = (pixels) =>
      image.pixels.reduce((sum, v, i) => sum + Math.abs(v - pixels[i]), 0) / (16 * 16 * 3)
    image.mae = error(ref.pixels)
    const other = baseline[key === 'next' || key === 'repeat' || key === 'zoomNext' ? 'initial' : 'next']
    assert.ok(
      image.mae < 5 && image.mae < error(other.pixels),
      key + ' pixels do not match original ' + image.mae,
    )
    assert.ok(
      image.encodedWidth >= Math.min(ref.encodedWidth, image.width * row.dpr),
      key + ' main density ' + image.encodedWidth + ' vs ' + image.width * row.dpr,
    )
  }
  // A same-width replacement may come back through the original URL.
  // A responsive image must recover the actual initial candidate as well.
  if (row.initial.responsive) {
    assert.equal(row.back.current, row.initial.current)
    assert.equal(row.back.responsive, true)
  }
  if (row.name === 'kevinwangombe') assert.equal(row.cart, '1')
}
// The mobile product page hides the outgoing slide at the *start* of
// the opacity transition. Check every sampled frame, including reversals.
const slowSlides = []
async function stalled(root, variant, images, action) {
  const { page, log, issues, close, origin } = await projectPage(
    browser,
    root,
    390,
    3,
    (path) => images.includes(path) && sleep(path === images[2] ? 1400 : 180),
  )
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.carrousel__img'))
        .filter((_, i) => i !== 2)
        .every((i) => i.naturalWidth),
    )
    await page.evaluate(() => {
      const slides = Array.from(document.querySelectorAll('.carrousel__img'))
      const stats = (window.stats = { taps: [], shown: [], ends: [], frames: 0, blank: 0, missing: 0 })
      const now = () => Math.round(performance.now())
      document.addEventListener('click', () => stats.taps.push(now()))
      document.addEventListener('transitionend', (e) => {
        if (slides.includes(e.target)) stats.ends.push([slides.indexOf(e.target), now()])
      })
      const frame = () => {
        const active = slides.findIndex((i) => i.classList.contains('active'))
        stats.frames++
        if (!slides[active]?.naturalWidth) stats.missing++
        const visible = slides.map(
          (i) =>
            i.naturalWidth &&
            getComputedStyle(i).visibility === 'visible' &&
            Number(getComputedStyle(i).opacity) > 0 &&
            Math.abs(i.getBoundingClientRect().y - i.parentElement.getBoundingClientRect().y) < 1,
        )
        if (!visible.some(Boolean)) stats.blank++
        if (visible[active] && stats.shown.at(-1)?.[0] !== active) stats.shown.push([active, now()])
        requestAnimationFrame(frame)
      }
      frame()
    })
    for (const d of action) {
      await page.locator('.carrousel__' + (d === 1 ? 'next' : 'prev')).click()
      await page.waitForTimeout(95)
    }
    await page.waitForTimeout(1820)
    const stats = await page.evaluate(() => window.stats)
    assert.deepEqual(issues, [])
    assert.equal(stats.shown.at(-1)[0], 2)
    assert.equal(stats.taps.length, action.length)
    assert.ok(stats.ends.some(([index]) => index === 2))
    if (variant === 'candidate') {
      assert.equal(stats.missing, 0)
      assert.equal(stats.blank, 0)
      assert.equal(await page.locator('[data-assettally-slide="out"]').count(), 0)
    }
    const finalMs = stats.shown.at(-1)[1] - stats.taps.at(-1)
    slowSlides.push({ variant, action, ...stats, finalMs, requests: log })
    console.log('slow', variant, action, stats.blank, stats.frames, finalMs)
  } finally {
    await close()
  }
}
try {
  for (const name of Object.keys(projects)) {
    if (taps && name !== 'MartinMorici') continue
    await prepare(name)
    if (series && process.argv.includes('--same-images'))
      builds.find((b) => b.variant === 'candidate' && b.name === name).sameImages = await compareOutputs(
        join(dir, name),
      )
    if (costsOnly) continue
    if (taps) {
      const { slideTaps } = await import('./slide-taps.mjs')
      navigation = await slideTaps(join(dir, name), serial, process.argv.includes('--repeat') ? 3 : 1)
      continue
    }
    if (process.argv.includes('--slow-slides') && name === 'MartinMorici') {
      for (const variant of ['old', 'candidate']) {
        const root = join(dir, name, variant)
        const html = await readFile(join(root, 'index.html'), 'utf8')
        const images = [...html.matchAll(/class="carrousel__img[^>]+? (\/assets\/[^ ]+) 1000w/g)].map(
          (m) => m[1],
        )
        assert.equal(images.length, 4)
        for (const action of [
          [1, 1],
          [1, 1, 1, -1],
        ])
          await stalled(root, variant, images, action)
      }
    }
    for (const [width, dpr] of [
      [1366, 1],
      [390, 1],
      ...(series ? [[390, 2]] : []),
      [390, 3],
      ...(series ? [[430, 3]] : []),
    ]) {
      // The shirt demo's controls already fail a real pointer click at
      // 390px in the upstream page. Keep only its working desktop flow.
      if (name === 'GutarManboy1' && width < 800) continue
      let baseline
      for (const variant of variants) {
        const row = await run(name, variant, width, dpr)
        baseline ??= row
        console.log(name, variant, width, dpr, row.bytes, row.images, row.initial?.encodedWidth, row.issues)
        try {
          await check(row, baseline)
        } catch (e) {
          console.error(name, width, dpr, variant, e.message)
          row.validationError = e.message
          process.exitCode = 1
        }
        results.push(row)
      }
    }
  }
  await writeFile(
    output,
    JSON.stringify(
      {
        node: process.version,
        vite: version,
        chromium: browser?.version(),
        navigation,
        projects,
        ...(series ? { builds, nativeJpegs, slowSlides } : {}),
        checked: checked.size,
        results,
      },
      (k, v) => (k === 'pixels' ? undefined : v),
      2,
    ) + '\n',
  )
} finally {
  await browser?.close()
  await rm(dir, { recursive: true, force: true })
}
