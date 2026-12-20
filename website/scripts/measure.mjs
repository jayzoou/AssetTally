import { verify } from 'assettally/verify'
import { readFileSync, existsSync } from 'node:fs'
const list = JSON.parse(readFileSync('sites.json')).filter(
  (s) => !process.env.ONLY || process.env.ONLY.split(',').includes(s.key),
)
const viewports = [
  { width: 390, height: 823, dpr: 3 },
  { width: 1440, height: 900, dpr: 1 },
]
const next = async () => {
  while (list.length) {
    const { key, base, paths, spa, readySelector } = list.shift()

    const runs = key === 'bank' ? 5 : 3
    const dir = 'results/' + key
    for (const m of ['vite', 'at']) {
      const dest = dir + '/' + m
      if (existsSync(dest + '/verify.json')) continue
      try {
        const result = await verify(
          'out/' + key + '-' + m + '-1',
          {
            base,
            runs,
            viewports,
            ...(paths && { paths }),
            ...(spa && { spa }),
            ...(readySelector && { readySelector }),
            ...(m === 'at' && { baseline: dir + '/vite/verify.json' }),
          },
          dest,
        )
        console.log(
          key,
          m,
          result.status,
          result.pages
            .map((p) => [p.metrics.bytes, p.metrics.lcp, p.reasons?.join(','), p.issues?.join(',')].join('/'))
            .join(' '),
        )
      } catch (e) {
        throw new Error(key + ' ' + m, { cause: e })
      }
    }
  }
}
await Promise.all(Array.from({ length: 3 }, next))
