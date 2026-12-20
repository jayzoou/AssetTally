import { verify } from 'assettally/verify'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const root = resolve(process.argv[2])
const sites = JSON.parse(readFileSync(resolve(root, 'sites.json')))
const css = (url) => ({ url, type: 'css', body: '/* offline system fallback */' })
const fonts = (display) =>
  ['Saira:400,700', display + ':400,700', 'Lato:400,700,400italic,700italic'].map((f) =>
    css('https://fonts.googleapis.com/css?family=' + f),
  )
const api = {
  url: 'https://admin.ryanbalieiro.com/api/analytics/mock',
  method: 'POST',
  type: 'json',
  body: '{}',
}
const controls = {
  v10: [css('https://fonts.cdnfonts.com/css/lato')],
  ha3: ['https://use.fontawesome.com/43a032c80c.js', 'https://www.google-analytics.com/analytics.js'].map(
    (url) => ({ url, type: 'script', body: '/* no script execution */' }),
  ),
  ra6: [...fonts('Orbitron'), api],
  va1: [...fonts('Patua+One'), api],
}
async function test([key, mocks]) {
  const { base, spa, paths, readySelector } = sites.find((s) => s.key === key)
  const folder = resolve(root, 'controls', key)
  for (const mode of ['vite', 'at']) {
    const r = await verify(
      resolve(root, 'out/' + key + '-' + mode + '-1'),
      {
        base,
        ...(spa && { spa }),
        ...(paths && { paths }),
        ...(readySelector && { readySelector }),
        runs: 3,
        viewports: [{ width: 390, height: 823, dpr: 3 }],
        mocks,
        ...(mode === 'at' && { baseline: folder + '/vite/verify.json' }),
      },
      folder + '/' + mode,
    )
    const p = r.pages[0]
    console.log(key, mode, r.status, p.metrics.bytes, p.metrics.lcp, p.reasons, p.issues, p.comparison)
  }
}
const tasks = Object.entries(controls)
await Promise.all(
  [0, 1].map(async () => {
    while (tasks.length) await test(tasks.shift())
  }),
)
