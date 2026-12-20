// Repeatability describes the measured runs. It is not a confidence
// interval or an estimate of production traffic.
export const keys = ['bytes', 'imageBytes', 'afterBytes', 'fcp', 'lcp', 'cls'] as const
type Metric = (typeof keys)[number]
type Reading = {
  before: Record<Exclude<Metric, 'afterBytes'>, number>
  after: { bytes: number }
  mocked: { id: number; count: number }[]
}
function median(values: number[]) {
  const a = values.toSorted((x, y) => x - y)
  return (a[Math.floor(a.length / 2)] + a[Math.floor((a.length - 1) / 2)]) / 2
}
function spread(key: Metric, values: number[]) {
  const center = median(values)
  const min = Math.min(...values),
    max = Math.max(...values)
  const mad = median(values.map((v) => Math.abs(v - center)))
  const transfer = key === 'bytes' || key === 'imageBytes' || key === 'afterBytes'
  const tolerance = transfer
    ? Math.max(4096, center * 0.05)
    : key === 'cls'
      ? 0.05
      : Math.max(100, center * 0.25)
  return { min, max, median: center, mad, variable: max - min > tolerance }
}
export function reliability(samples: Reading[], complete: boolean) {
  const ranges = {} as Record<Metric, ReturnType<typeof spread>>
  for (const key of keys)
    ranges[key] = spread(
      key,
      samples.map((s) => (key === 'afterBytes' ? s.after.bytes : s.before[key])),
    )
  const variable = keys.filter((k) => ranges[k].variable)
  const mockUsage = new Set(samples.map((s) => JSON.stringify(s.mocked.map(({ id, count }) => [id, count]))))
  const mixed = mockUsage.size > 1
  const level = !complete
    ? 'incomplete'
    : mixed || variable.length
      ? 'variable'
      : samples.length < 3
        ? 'limited'
        : 'repeatable'
  return { level, runs: samples.length, variable, mixed, ranges }
}
export type Reliability = ReturnType<typeof reliability>
export function unstableTransfer(r: Reliability) {
  return r.mixed || r.ranges.bytes.variable || r.ranges.imageBytes.variable || r.ranges.afterBytes.variable
}

export function compareEvidence(old: Reliability, current: Reliability) {
  const results = {} as Record<Metric, 'regression' | 'improvement' | 'uncertain' | 'unchanged'>
  for (const key of keys) {
    const a = old.ranges[key],
      b = current.ranges[key]
    const floor = key === 'cls' ? 0.01 : key === 'lcp' || key === 'fcp' ? 50 : 0
    // Require disjoint ranges, not just different medians.
    results[key] =
      a.variable || b.variable
        ? 'uncertain'
        : a.min === a.max && a.min === b.min && b.min === b.max
          ? 'unchanged'
          : b.min > a.max + floor
            ? 'regression'
            : a.min > b.max + floor
              ? 'improvement'
              : 'uncertain'
  }
  return results
}
