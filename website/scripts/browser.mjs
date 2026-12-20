import { chromium, webkit, firefox } from 'playwright-core'
import { target, live } from './target.mjs'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const name = process.env.BROWSER || 'chromium'
const engine = { chromium, webkit, firefox }[name]
const home =
  name === 'firefox' && process.platform === 'darwin' ? mkdtempSync('/private/tmp/tally-ff-') : null
if (home) {
  for (const sub of ['Library/Application Support', 'Library/Caches', 'Downloads'])
    mkdirSync(home + '/' + sub, { recursive: true })
}
const site = await target()
const browser = await engine.launch(
  home
    ? { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } }
    : name === 'chromium'
      ? { chromiumSandbox: true }
      : {},
)

const captures = process.env.CAPTURES
if (captures) mkdirSync(captures, { recursive: true })
try {
  // Firefox needs page scripting enabled for the automation harness. The output is separately checked for zero scripts.
  const page = await browser.newPage({ javaScriptEnabled: name === 'firefox' })
  page.setDefaultTimeout(live ? 30000 : 4000)
  const failures = []
  page.on('request', (r) => {
    if (!r.url().startsWith(site.url) && !r.url().startsWith('data:')) failures.push(r.url())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(r.url())
  })
  page.on('pageerror', (e) => failures.push(e.message))
  const visible = async (sel) => page.locator(sel).filter({ visible: true }).innerText()
  for (const width of [1440, 390, 320, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const slug of [
      '',
      'zh/',
      'docs/',
      'zh/docs/',
      'benchmarks/',
      'zh/benchmarks/',
      'reports/hoobank/',
      'zh/reports/hoobank/',
      'zh/reports/charan/',
      'reports/foxy/',
    ]) {
      const response = await page.goto(site.url + slug)
      assert.equal(response?.status(), 200, slug)
      if (live && process.env.GITHUB_SHA)
        assert.equal(
          await page.locator('meta[name="site-revision"]').getAttribute('content'),
          process.env.GITHUB_SHA,
          slug,
        )
      assert.equal(await page.locator('html').getAttribute('lang'), slug.startsWith('zh/') ? 'zh-CN' : 'en')
      assert.equal(await page.locator('script').count(), 0)
      await page.evaluate(() => document.fonts.ready)
      const out = await page.evaluate(() => document.documentElement.scrollWidth)
      assert.ok(out <= width, slug + ' overflows ' + width + ' at ' + out)
      if (
        captures &&
        [1440, 390].includes(width) &&
        ['', 'zh/', 'zh/reports/hoobank/', 'benchmarks/'].includes(slug)
      )
        await page.screenshot({
          path: captures + '/' + (slug.replaceAll('/', '-') || 'en-') + width + '.png',
        })
      if (slug.includes('reports/')) {
        assert.match(await visible('.devices .view-note'), /390/)
        await page.locator('.devices label').last().click()
        assert.match(await visible('.devices .view-note'), /1440/)
        await page.locator('.panel:visible summary').click()
        assert.equal(await page.locator('.devices .samples:visible').count(), 2)
        assert.equal(
          await page.locator('.devices .samples:visible tbody tr').count(),
          slug.includes('hoobank') ? 10 : 6,
        )
        assert.equal(await page.locator('.devices .delta:visible').count(), slug.includes('hoobank') ? 6 : 0)
      } else if (slug.includes('benchmarks')) assert.equal(await page.locator('a.item').count(), 21)
      else {
        assert.match(await visible('.codebox pre'), /react\(\)/)
        await page.locator('.codebox label').nth(1).click()
        assert.match(await visible('.codebox pre'), /vue\(\)/)
        await page.locator('.codebox label').last().click()
        assert.match(await visible('.codebox pre'), /plugins: \[assetTally\(\)\]/)
      }
    }
    if (width < 901) {
      await page.locator('.menu summary').click()
      assert.equal(await page.locator('.menu nav a:visible').count(), 3)
    }
  }
  await page.goto(site.url + 'zh/')
  await page.locator('.cases a').nth(1).click()
  await page.waitForURL(site.url + 'zh/reports/sakai/#controlled')
  assert.equal(await page.locator('#controlled .metric').count(), 6)
  await page.goto(site.url + 'zh/')
  await page.locator('.card-link').click()
  await page.waitForURL(site.url + 'zh/reports/hoobank/')
  await page.locator('.language').click()
  await page.waitForURL(site.url + 'reports/hoobank/')
  await page.locator('.download .button').click()
  // The URL commits before the inline screenshots arrive on slower connections.
  await page.waitForURL(site.url + 'hoobank.html', { waitUntil: 'load' })
  // Firefox keeps offscreen previews lazy even after the document load event.
  for (const image of await page.locator('.shots img').all()) {
    await image.scrollIntoViewIfNeeded()
    await image.evaluate((img) => img.decode())
  }
  const screenshots = await page
    .locator('img')
    .evaluateAll((images) => images.map((image) => [image.complete, image.naturalWidth, image.naturalHeight]))
  assert.deepEqual(screenshots, [
    [true, 390, 823],
    [true, 390, 823],
    [true, 1440, 900],
    [true, 1440, 900],
  ])
  assert.deepEqual(failures, [])
  if (live) {
    const manifest = await page.request.get(site.url + 'sidepages.json')
    assert.equal(manifest.status(), 200)
    const { base, pages } = await manifest.json()
    assert.equal(base, new URL(site.url).pathname)
    assert.equal(Object.keys(pages).length, 48)
    const sitemap = await page.request.get(site.url + 'sitemap.xml')
    assert.equal(sitemap.status(), 200)
    const xml = await sitemap.text()
    for (const route of Object.keys(pages))
      assert(xml.includes('<loc>' + site.url + route.slice(1) + '</loc>'), route)
    const missing = await page.request.get(site.url + 'missing-page-test/')
    assert.equal(missing.status(), 404)
    assert((await missing.text()).includes('找不到此页'))
  }
  console.log(name, '50 responsive layouts, offline report and CSS-only controls passed')
} finally {
  site.close()
  await browser.close()
  if (home) rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
