// Offline check for the paired CLI samples in docs/p*-samples.json.
// No timers or hardware thresholds run inside the plugin or the test suite.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = sorted.length >> 1
  return (sorted[mid] + sorted[(sorted.length - 1) >> 1]) / 2
}

export function paired(before, after, floor = 20) {
  if (
    before.length < 3 ||
    before.length !== after.length ||
    ![...before, ...after].every((v) => Number.isFinite(v) && v > 0)
  )
    throw Error('Expected at least three valid paired observations')
  const differences = before.map((v, i) => after[i] - v)
  const delta = median(differences)
  const mad = median(differences.map((v) => Math.abs(v - delta)))
  const threshold = Math.max(floor, median(before) * 0.03, 2 * mad)
  const slower = differences.filter((v) => v > 0).length
  return {
    before: median(before),
    after: median(after),
    delta,
    mad,
    slower,
    rounds: before.length,
    threshold,
    regression: delta > threshold && slower >= Math.ceil((before.length * 2) / 3),
  }
}

// At least twenty paired observations give p95 a second observation
// in the upper tail. Preserve the maximum, but do not fail on one spike.
export function tailRisk(before, after) {
  const general = paired(before, after)
  if (before.length < 20) throw Error('Need twenty paired warm observations')
  const describe = (values) => {
    const sorted = values.toSorted((a, b) => a - b)
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
    const center = median(values)
    return { median: center, p95, max: sorted.at(-1), mad: median(values.map((v) => Math.abs(v - center))) }
  }
  const a = describe(before),
    b = describe(after)
  const limit = Math.max(50, a.p95 * 0.1, 2 * general.mad)
  const spikes = after.filter((v, i) => v > a.p95 + limit && v - before[i] > limit).length
  return { before: a, after: b, limit, spikes, regression: spikes >= 2 && b.p95 > a.p95 + limit }
}

export function checkBuilds(sites, previous, current) {
  const core = sites.filter((s) => !s.extra)
  if (!core.length || previous === current) throw Error('Expected sites and two distinct builds')
  const rows = []
  for (const phase of ['cold', 'warm']) {
    const totals = [[], []]
    for (const site of core) {
      const pair = [previous, current].map((mode, index) => {
        const times = site.plain[mode][phase].map((r) => r.ms)
        const total = totals[index]
        if (total.length && total.length !== times.length) throw Error('Unequal round counts')
        times.forEach((v, i) => {
          total[i] = (total[i] ?? 0) + v
        })
        return times
      })
      rows.push({ site: site.key, phase, ...paired(...pair) })
    }
    rows.push({ site: 'total', phase, ...paired(...totals, 20 * core.length) })
  }
  return rows
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, previous, current] = process.argv.slice(2)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const rows = checkBuilds(data.sites, previous, current)
  for (const site of data.sites) {
    if (site.extra) continue
    for (const field of ['settled', 'rotated']) {
      const batch = site[field]
      if (!batch) continue
      const series = [previous, current].map((m) => batch[m].slice(1).map((r) => r.ms))
      if (series.every((s) => s.length < 20)) continue
      const risk = tailRisk(...series)
      console.log(site.key, field, 'warm tail', risk)
      if (risk.regression) process.exitCode = 1
    }
  }
  console.table(rows.filter((r) => r.site === 'total' || r.regression))
  if (rows.some((r) => r.regression)) process.exitCode = 1
}
