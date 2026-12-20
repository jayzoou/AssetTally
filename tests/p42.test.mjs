import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'
import { tailRisk } from './build-regression.mjs'
import { validateVerify } from '../dist/verify.js'
import { mockEnvironment, OfflineRequests } from '../dist/observation.js'
import { compareEvidence, reliability, unstableTransfer } from '../dist/reliability.js'

test('p95 flags recurring paired stalls, not one spike or a slow shared environment', () => {
  const series = Array(20).fill(400)
  const one = series.with(1, 1600)
  const two = one.with(16, 700)
  assert.throws(() => tailRisk(series.slice(1), series.slice(1)))
  assert.equal(tailRisk(series, one).after.max, 1600)
  assert.equal(tailRisk(series, one).regression, false)
  assert.equal(tailRisk(series, two).regression, true)
  assert.equal(tailRisk(two, two).regression, false)
  assert.equal(tailRisk(series, two).after.p95, 700)
})

test('exact GET fixtures have stable identities and reject unrelated resource types', async () => {
  const data = { url: 'https://api.invalid/data?token=hidden', type: 'json', body: '{"id":1}' }
  const css = { url: 'https://api.invalid/style.css', type: 'css', body: 'main{}' }
  const set = mockEnvironment([data, css])
  assert.equal(set.fingerprint, mockEnvironment([css, { ...data, status: 200, delayMs: 0 }]).fingerprint)
  for (const change of [
    { status: 503 },
    { body: '{}' },
    { type: 'text' },
    { delayMs: 5 },
    { url: 'https://new.invalid/' },
  ])
    assert.notEqual(set.fingerprint, mockEnvironment([css, { ...data, ...change }]).fingerprint)
  const session = set.session()
  const responses = []
  const respond = (url = data.url, method = 'GET', type = 'fetch') =>
    session.respond(
      {
        request: () => ({ method: () => method, resourceType: () => type }),
        fulfill: (o) => responses.push(o),
      },
      new URL(url),
      'http://localhost',
    )
  assert.equal(await respond('https://api.invalid/data'), false)
  assert.equal(await respond(undefined, 'POST'), false)
  assert.equal(await respond(undefined, 'GET', 'script'), false)
  assert.equal(await respond(), true)
  assert.equal(responses.length, 1)
  assert.equal(responses[0].body, data.body)
  assert.equal(session.summary[0].count, 1)
  assert.deepEqual(set.session().summary, [])
  assert.doesNotMatch(JSON.stringify(session.summary), /hidden/)
  validateVerify({ mocks: [data, css], quietMs: 800 })
  for (const change of [
    { url: 'http://insecure.invalid/' },
    { url: 'https://u:p@api.invalid/' },
    { url: 'x' },
    { url: data.url + '#hash' },
    { delayMs: -1 },
    { status: 301 },
    { type: 'document' },
    { body: '{' },
    { body: 'a'.repeat(1048577), type: 'text' },
  ])
    assert.throws(() => validateVerify({ mocks: [{ ...data, ...change }] }))
  assert.throws(() =>
    validateVerify({ mocks: [data, { ...data, url: data.url.replace('api.invalid', 'API.invalid:443') }] }),
  )
  assert.throws(() => validateVerify({ quietMs: 50 }))
  const denied = new OfflineRequests()
  denied.block(new URL(data.url), 'fetch')
  denied.block(new URL(css.url), 'fetch')
  for (const allowed of [true, true, false])
    assert.equal(denied.matches(new TypeError('Failed to fetch')), allowed)
})

test('confidence checks use raw dispersion, hold off on noisy timing claims and stop mixed transfer comparisons', () => {
  const samples = (times) =>
    times.map((lcp) => ({
      before: { bytes: 30000, imageBytes: 28000, cls: 0, fcp: 800, lcp },
      after: { bytes: 31000 },
      mocked: [],
    }))
  const base = reliability(samples([1100, 1150, 1190]), true)
  assert.equal(reliability(samples([12]), true).level, 'limited')
  assert.equal(reliability(samples([12]), false).level, 'incomplete')
  assert.equal(base.level, 'repeatable')
  assert.equal(base.ranges.lcp.mad, 40)
  assert.equal(compareEvidence(base, reliability(samples([800, 900, 910]), true)).lcp, 'improvement')
  assert.equal(compareEvidence(base, reliability(samples([1300, 1400, 1450]), true)).lcp, 'regression')
  assert.equal(compareEvidence(base, reliability(samples([890, 1110, 1120]), true)).lcp, 'uncertain')
  const series = samples([800, 810, 1600])
  assert.equal(reliability(series, true).level, 'variable')
  assert.equal(unstableTransfer(reliability(series, true)), false)
  series[1].after.bytes += 10000
  assert.equal(unstableTransfer(reliability(series, true)), true)
  series[0].mocked = [{ id: 0, count: 1 }]
  assert.equal(reliability(series, true).mixed, true)
})

test('warm JSON and Sass groups preserve order, invalidate changes and serialize simultaneous misses', async (t) => {
  const f = await fixture('react')
  t.after(f.clean)
  await f.put('bg.css', '')
  const names = ['One', 'Two', 'Three', 'Four']
  const parts = Array.from({ length: 48 }, (_, i) => 'Part' + i)
  for (const name of parts) await f.put(name + '.tsx', 'export const ' + name + '=()=>null')
  const list = []
  const png = await screenshot(360, 360, 0.12)
  for (const name of names) {
    await f.put(
      name + '.tsx',
      'import "./' +
        name +
        '.scss";export const ' +
        name +
        '=({item})=><Avatar src={item.img} className="badge"/>',
    )
    await f.put(name + '.scss', '@import "theme";.badge{width:$edge;height:$edge}')
    await f.put('public/' + name + '.png', png)
    list.push({ component: name, items: [{ img: name + '.png' }] })
  }
  await f.put('public/cards.json', JSON.stringify(list))
  await f.put('_theme.scss', '$edge:80px;')
  await f.put(
    'main.tsx',
    [...parts, ...names].map((n) => 'import "./' + n + '";').join('\n') +
      'fetch("/cards.json").then(r=>r.json()).then(d=>window.items=d.map(item=><img className="cache-image" src={item.img}/>))',
  )
  const run = () =>
    f.run({ images: {} }, { css: { preprocessorOptions: { scss: { silenceDeprecations: ['import'] } } } })
  const cold = await run(),
    warm = await run()
  assert.deepEqual(warm.references, cold.references)
  assert.equal(cold.runtimeSchedule.graph, 'cold')
  assert.equal(warm.runtimeSchedule.graph, 'cached')
  assert.equal(warm.runtimeSchedule.parallelProbes, false)
  assert.equal(warm.impact.runtime.sassHits, 4)
  assert.equal(warm.encoded, 0)
  await f.put('_theme.scss', '$edge:96px;')
  const edited = await run()
  assert.equal(edited.impact.runtime.sassProbes, 4)
  assert.equal(edited.timings.stages.runtimeSass.peak, 1)
  assert.deepEqual(
    edited.references.filter((r) => r.runtime).map((r) => r.sizes),
    Array(4).fill('96px'),
  )
  await f.put('public/cards.json', JSON.stringify(list.slice(1).reverse()))
  const changed = await run()
  assert.equal(changed.impact.runtime.sassHits, 3)
  assert.ok(!changed.references.some((r) => r.asset === 'public/One.png'))
})
