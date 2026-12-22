import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { replaceFile } from './cache-files.js'
import type { verify } from './verify.js'
import type { BuildSummary } from './timing.js'
import { keys } from './reliability.js'

type Report = Awaited<ReturnType<typeof verify>>
type Page = Report['pages'][number]
type Key = (typeof keys)[number]
type Pair = { before?: string; after?: string }

// File names never come from baseline JSON. Missing, moved or oversized
// screenshots should not invalidate otherwise comparable measurements.
export class Screens {
  pages: Pair[] = []
  private remaining = 12 * 1024 * 1024
  async get(dir: string, index: number, digest: unknown) {
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return
    try {
      const path = join(dir, 'viewport-' + index + '.png')
      const stat = await lstat(path)
      if (!stat.isFile() || stat.size > Math.min(this.remaining, 3 * 1024 * 1024)) return
      const data = await readFile(path)
      if (
        data.length !== stat.size ||
        data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        createHash('sha256').update(data).digest('hex') !== digest
      )
        return
      this.remaining -= data.length
      return data.toString('base64')
    } catch {
      return
    }
  }
}
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const names = {
  bytes: 'Initial transfer',
  imageBytes: 'Images',
  afterBytes: 'After scroll',
  fcp: 'FCP',
  lcp: 'LCP',
  cls: 'CLS',
}
const verdicts = {
  improvement: 'Improved',
  regression: 'Regressed',
  unchanged: 'Unchanged',
  uncertain: 'Uncertain',
}
function fmt(key: Key, n: number, delta = false) {
  if (!delta && !n && (key === 'fcp' || key === 'lcp')) return 'Not observed'
  if (key === 'cls') return n.toFixed(3)
  if (key === 'fcp' || key === 'lcp') return Math.round(n) + ' ms'
  return Math.abs(n) < 1024
    ? n + ' B'
    : (n / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' KiB'
}
function metric(page: Page, key: Key) {
  const { min, max, median: current } = page.reliability.ranges[key]
  const missing = (key === 'fcp' || key === 'lcp') && min === 0
  const diff = missing ? undefined : page.delta?.[key]
  const prior = diff === undefined ? undefined : current - diff
  const verdict = missing ? undefined : page.comparison?.[key]
  const change = diff === undefined ? '' : (diff > 0 ? '+' : '') + fmt(key, diff, true)
  const percent =
    prior && prior > 0 && diff && key !== 'cls'
      ? ' (' + (diff > 0 ? '+' : '') + ((100 * diff) / prior).toFixed(1) + '%)'
      : ''
  const bar = (n: number) => `<i style="width:${100 * (n / Math.max(current, prior ?? 0, 1e-9))}%"></i>`
  return `<div class="row">
    <div><b>${names[key]}</b><small>${page.reliability.runs === 1 ? 'One run' : min === max ? 'All runs equal' : fmt(key, min) + ' – ' + fmt(key, max)}</small></div>
    <span>${prior === undefined ? '—' : fmt(key, prior)}</span>
    <div class="bars">${prior === undefined ? '' : bar(prior)}${bar(current)}</div>
    <strong>${fmt(key, current)}</strong>
    <div class="${verdict ?? ''}">${change}${percent}<small>${verdict ? verdicts[verdict] : 'No comparison'}</small></div>
  </div>`
}
function pageView(page: Page, i: number, screens: Pair) {
  const { route, viewport: v, delta, samples, reliability: r } = page
  const reasons = [
    ...new Set([
      ...page.issues,
      ...page.reasons,
      ...samples.flatMap((s) => s.blocked.map((host) => 'Blocked · ' + host)),
    ]),
  ]
  const shot = (caption: string, data?: string) =>
    `<figure><figcaption>${caption}</figcaption>${data ? `<img loading="lazy" alt="${caption} viewport" src="data:image/png;base64,${data}">` : 'Preview unavailable'}</figure>`
  const rows = samples
    .map(
      (s, n) =>
        `<tr><th>${n + 1}</th>${keys.map((k) => `<td>${fmt(k, k === 'afterBytes' ? s.after.bytes : s.before[k])}</td>`).join('')}<td>${s.stable ? 'Stable' : 'Incomplete'}</td></tr>`,
    )
    .join('')
  const top = samples[0].before.requests.toSorted((a, b) => b.bytes - a.bytes).slice(0, 5)
  return `<section id="view-${i}">
    <header><div><label>VIEW ${String(i + 1).padStart(2, '0')} · ${v.width} × ${v.height} · ${v.dpr ?? 1}× DPR</label>
    <h2>${escape(route)}</h2></div><span class="tag ${r.level}">${r.level} · ${r.runs} run${r.runs === 1 ? '' : 's'}</span></header>
    ${reasons.length ? `<aside>${reasons.map(escape).join(' · ')}</aside>` : ''}
    ${!delta ? '<p>Current measurements only. Comparisons require two complete, matching environments with at least three runs each.</p>' : ''}
    <div class="row labels"><label>METRIC / RANGE</label><label>BASELINE</label><div></div><label>CURRENT</label><label>CHANGE</label></div>
    ${keys.map((k) => metric(page, k)).join('')}
    <details><summary>Individual runs and largest initial requests</summary>
      <div class="scroll"><table><thead><tr><th>Run</th>${keys.map((k) => '<th>' + names[k] + '</th>').join('')}<th>Page</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p>First run · Top resources</p>${top.map((t) => `<div class="resource"><code>${escape(t.path)}</code><b>${fmt('bytes', t.bytes)}</b></div>`).join('')}
    </details>
    <details open><summary>First-run preview${delta ? ' · ' + (delta.screenChanged ? 'Screenshot changed' : 'Same screenshot') + ' · ' + (delta.layoutChanged ? 'Image layout changed' : 'Same image layout') : ''}</summary>
    <div class="shots">${delta ? shot('Baseline', screens.before) : ''}${shot('Current', screens.after)}</div></details>
  </section>`
}
function buildView(build: BuildSummary) {
  const { timings } = build
  const phases = Object.entries(timings?.attribution ?? {}).map(
    ([phase, buckets]) =>
      `<div class="resource"><b>${phase}</b><span>${Object.entries(buckets)
        .sort((a, b) => b[1] - a[1])
        .map(([name, n]) => name + ' ' + n.toFixed(1) + ' ms')
        .join(' · ')}</span></div>`,
  )
  return `<section><label>LOCAL BUILD</label>${build.hydrationSource ? '<p>Client markup protected · ' + escape(build.hydrationSource) + ' · ' + (build.staticApplied ?? 0) + ' head changes</p>' : ''}<h2>${build.elapsedMs} ms · ${fmt('bytes', build.totalBytes)} output</h2>
  <p>${build.optimized} optimized references · ${build.encoded} encoded · ${build.cached} cached</p>
  ${timings ? `<details><summary>Build window by phase</summary>${phases.join('')}<p>Disjoint wall time including waits. Untracked time includes work outside measured hooks. It cannot be attributed to a specific tool.</p></details>` : ''}</section>`
}
export async function writeHtml(dest: string, result: Report, screens: Screens, build?: BuildSummary) {
  const { pages, environment: e, status } = result
  const comparable = pages.filter((p) => p.delta)
  const first = comparable[0] ?? pages[0]
  const summary = (['bytes', 'lcp', 'cls'] as const)
    .map(
      (k) =>
        `<div><label>${names[k]}</label><strong>${fmt(k, first.metrics[k])}</strong>${first.comparison ? verdicts[first.comparison[k]] : 'Current only'}</div>`,
    )
    .join('')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>AssetTally · Local performance</title><style>${styles}</style></head>
  <body><main><header><b class="brand">▥ &nbsp; AssetTally</b><label>OFFLINE REPORT</label></header>
  <article><header><h1>${comparable.length ? 'Performance comparison' : 'Performance snapshot'}</h1><span class="tag ${status}">Load checks and configured budgets ${status}</span></header>
  <p>Interactions not tested. Verify critical actions separately.</p>
  <p>${escape(first.route)} · ${first.viewport.width}px · current medians · ${comparable.length} / ${pages.length} views compared</p>
  <div class="stats">${summary}</div></article>
  ${e.simulation ? '<aside>Simulated responses enabled. These measurements depend on local fixtures.</aside>' : ''}
  <p>Chromium ${escape(e.browser)} · ${escape(e.platform)} / ${escape(e.arch)} · local gzip · ≤ ${e.mobile.untilWidth}px uses ${e.mobile.latencyMs} ms latency, ${e.mobile.downBytesSec / 1000} kB/s down and ${e.mobile.cpu}× CPU slowdown</p>
  ${pages.length > 1 ? '<nav>' + pages.map((p, i) => `<a href="#view-${i}">${escape(p.route)} · ${p.viewport.width}px</a>`).join('') + '</nav>' : ''}
  ${pages.map((p, i) => pageView(p, i, screens.pages[i] ?? {})).join('')}
  ${build ? buildView(build) : ''}
  <footer>Change = current − baseline. Lower is better. Bars share a scale within each row. Ranges cover current runs. Uncertain results include variable or overlapping measurements and small timing changes. Transfer counts local encoded response bodies. After scroll includes initial requests. Local measurements do not represent field data.</footer></main></body></html>`
  await replaceFile(join(dest, 'report.html'), html)
}
const styles = /* CSS */ `
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  background: #f1f4f6;
  color: #142836;
  font:
    15px/1.5 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
main {
  width: min(1050px, 94%);
  margin: auto;
  padding: 32px 0;
}
header,
.resource {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
}
.brand {
  font-size: 20px;
  letter-spacing: -0.6px;
}
label {
  font-size: 11px;
  letter-spacing: 1.3px;
  font-weight: 700;
  color: #506679;
  text-transform: uppercase;
}
h1,
h2 {
  margin: 0;
  line-height: 1.2;
  letter-spacing: -0.04em;
  overflow-wrap: anywhere;
}
h1 {
  font-size: clamp(24px, 4vw, 38px);
}
h2 {
  font-size: 26px;
  margin: 6px 0;
}
article,
section {
  padding: clamp(14px, 3vw, 32px);
  border-radius: 20px;
  margin: 20px 0;
  background: white;
  border: 1px solid #dde4e9;
}
article {
  background: #102c3c;
  color: #fff;
  border: none;
}
article p,
article label {
  color: #b2c9d4;
}
.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  border-top: 1px solid #39515d;
  margin-top: 26px;
  padding-top: 20px;
  font-size: 13px;
  color: #b2c9d4;
}
.stats strong {
  display: block;
  font-size: clamp(19px, 3vw, 34px);
  letter-spacing: -1px;
  color: #fff;
}
.tag,
nav a {
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 30px;
  white-space: nowrap;
  background: #fff0cd;
  color: #795313;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
nav a {
  color: #204656;
  background: #e1e9ef;
  text-decoration: none;
  white-space: normal;
  overflow-wrap: anywhere;
}
a:hover {
  background: #ccdfe7;
}
.passed,
.repeatable {
  background: #cef6e6;
  color: #006849;
}
.failed {
  background: #ffe0de;
  color: #9b2632;
}
.row {
  display: grid;
  grid-template-columns: 1.3fr 1fr 1.25fr 1fr 1.4fr;
  gap: 14px;
  align-items: center;
  text-align: right;
  padding: 15px 0;
  border-bottom: 1px solid #e4ebf0;
}
.row > :first-child {
  text-align: left;
}
.row span,
small,
p,
footer {
  color: #516778;
}
.labels {
  margin-top: 18px;
}
small {
  display: block;
  font-size: 12px;
}
.improvement,
.improvement small {
  color: #007758;
}
.regression,
.regression small {
  color: #b6343e;
}
.bars i {
  background: #aebfcc;
  display: block;
  height: 7px;
  border-radius: 3px;
  margin: 4px 0;
}
.bars i:last-child {
  background: #05816d;
}
aside {
  background: #fff3d8;
  color: #794709;
  padding: 14px;
  border-radius: 10px;
  margin: 14px 0;
  overflow-wrap: anywhere;
}
summary {
  font-weight: 600;
  cursor: pointer;
  padding: 14px 0;
}
details {
  border-bottom: 1px solid #e4ebf0;
}
.shots {
  display: flex;
  justify-content: center;
  gap: 12px;
}
figure {
  margin: 0;
  min-width: 0;
  text-align: center;
  flex: 1;
  background: #f1f4f6;
  padding: 12px;
  border-radius: 12px;
  color: #526476;
}
figcaption {
  margin-bottom: 10px;
  font-size: 13px;
  font-weight: bold;
}
img {
  display: block;
  max-width: 100%;
  height: auto;
  max-height: 530px;
  margin: auto;
  border-radius: 6px;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-size: 13px;
  white-space: nowrap;
  text-align: left;
}
th,
td {
  padding: 8px;
}
.scroll {
  overflow: auto;
}
tr:nth-child(odd) {
  background: #f1f4f6;
}
.resource {
  margin: 12px 0;
  font-size: 13px;
}
.resource b {
  flex-shrink: 0;
}
code {
  overflow-wrap: anywhere;
}
footer {
  font-size: 13px;
  padding: 10px;
}
@media (max-width: 760px) {
  .bars,
  .row > :nth-child(3) {
    display: none;
  }
  .row {
    grid-template-columns: 1fr 0.95fr 0.95fr 1.1fr;
    gap: 4px;
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  small,
  .tag {
    font-size: 10px;
  }
  label {
    font-size: 9px;
    letter-spacing: 0.5px;
  }
  .tag {
    padding: 5px 7px;
  }
  header {
    flex-wrap: wrap;
  }
  .stats {
    gap: 6px;
    font-size: 11px;
  }
  .stats strong {
    font-size: 17px;
  }
  figure {
    padding: 5px;
  }
  p {
    font-size: 13px;
  }
}
@media print {
  body {
    background: white;
  }
  main {
    width: 100%;
    padding: 0;
  }
  section,
  .row,
  figure {
    break-inside: avoid;
  }
  * {
    print-color-adjust: exact;
  }
}
`
