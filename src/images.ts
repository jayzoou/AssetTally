import { AnalysisCache, fingerprint as digest } from './analysis-cache.js'
import { blockSize, fileDigest, readToken, replaceFile, hour, sweep, readSmall } from './cache-files.js'
import { mkdir, readFile, stat, readdir, lstat } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { extname, join } from 'node:path'
import type { Layout } from './layout.js'
import { mobileBackground, type MobileBackground, type Background } from './backgrounds.js'
import type { Policy } from './config.js'
import { minimumBytes, normalBytes, smallPlan, type Decision } from './threshold.js'

// Sample the upper end of the phone range. For a lazy card the real
// width is known only to the browser. A 1120w step covers a 373px slot
// at 3x. For an eager cover use its gutter and include any hover zoom.
const widePhone = 430
const roundUp = (width: number) => Math.ceil(width / 16) * 16
function cardPlan(
  layout: Layout,
  scale: number,
  format: string,
  width: number,
  height: number,
  bytes: number,
  p: Policy,
) {
  const inset = (layout.coverGutter ?? 0) * 16
  const coverWidth = (viewport: number, dpr: number) =>
    roundUp((viewport - inset) * dpr * (layout.coverScale ?? scale))
  const wide = layout.cappedCover ? coverWidth(widePhone, 3) : 1120
  const compact = layout.cappedCover ? coverWidth(390, 3) : 1008
  const medium = layout.cappedCover ? coverWidth(416, 1.75) : 640
  // Spend the byte allowance on a single high-density step first for
  // very large screenshots. A smaller step can use the remaining space.
  const shared =
    inset > 0 &&
    format === 'png' &&
    wide <= 1120 &&
    bytes >= 2 * 1024 * 1024 &&
    p.maxVariantBytes >= 512 * 1024
  // When two widths may not fit, put the most useful width first.
  // Respect an explicitly tight budget, keeping the previous phone step
  // when the larger one would displace it.
  const denseFirst =
    shared ||
    (!layout.cappedCover && bytes < 1024 * 1024 && p.maxVariants > 1 && p.maxVariantBytes >= 512 * 1024)
  const pixels = (w: number) => w * Math.max(1, Math.round((height * w) / width))
  const available = p.maxVariantPixels - (denseFirst ? 0 : pixels(medium))
  const high = width >= wide * 1.6 && pixels(wide) <= available ? wide : compact
  const ladder = width < high * 1.6 ? [medium] : denseFirst ? [high, medium] : [medium, high]
  // A second dense step is useful only when several smaller phones would
  // otherwise pay for the largest one. Round up through the 393px slot.
  const split =
    layout.cappedCover &&
    inset > 0 &&
    high === wide &&
    width >= wide * 1.6 &&
    p.webp &&
    p.maxVariants > 1 &&
    (shared || format === 'jpeg')
      ? coverWidth(393, 3)
      : undefined
  const demand = split ? [360, 390, 393, 412, 430].map((w) => coverWidth(w, 3)) : []
  return { high, medium, shared, ladder, split, demand }
}

// Estimate the incremental download saving over a fixed set of equally
// weighted 3x viewports. Recheck with actual bytes before emitting. The
// extra file must pay for itself in at most 12 visits under this model.
function compactStep(
  cards: ReturnType<typeof cardPlan>,
  chosen: File[],
  p: Policy,
  size: number,
  format: string,
  available: number,
  tagged = false,
) {
  const width = cards.split
  const high = chosen.find((f) => f.width === cards.high)
  if (!width || !high || width <= cards.medium || width >= high.width) return
  const hits = cards.demand.filter(
    (d) => d <= width && !chosen.some((f) => f.width >= d && f.width <= width),
  ).length
  if (!hits) return

  // The two primary widths retain their own cap. Any additional step
  // must fit both the explicit budget and a fifth of the source.
  const total = chosen.reduce((n, f) => n + f.bytes, 0)
  const cap = Math.min(available, p.maxVariantBytes, 1024 * 1024, Math.floor(size / 5))
  const extra = Math.min(cap - total, Math.floor(size / 10), 416 * 1024)
  // A tagged third photo requires additional managed and unmanaged
  // validation. Amortize its transfer saving across all sampled screens.
  const enough = (bytes: number) =>
    !tagged || (high.bytes - bytes) * hits >= Math.max(8192, p.minSavingsBytes) * cards.demand.length
  const accept = (bytes: number) => {
    const savings = high.bytes - bytes
    return (
      bytes <= extra &&
      savings >= 8192 &&
      savings * hits * 12 >= bytes * cards.demand.length &&
      chosen.every((f) => f.width > width || f.bytes < bytes)
    )
  }
  // Photographs tend to gain fewer bytes per resized pixel than PNGs.
  const expected = high.bytes * (width / high.width) ** (format === 'jpeg' ? 1.4 : 1.8)
  if (!accept(expected)) return
  if (!enough(expected)) return 'marginal' as const
  return {
    width,
    accept: (bytes: number) => accept(bytes) && enough(bytes),
    search: expected > extra * 0.9 ? 75 : 35,
  }
}

const maxPixels = 32_000_000
const maxBytes = 32 * 1024 * 1024
const loadSharp = async () => (await import('sharp')).default
type Sharp = Awaited<ReturnType<typeof loadSharp>>
type OpenImage = () => Promise<ReturnType<Sharp>>
type Format = 'png' | 'jpeg' | 'webp'
type File = { path: string; bytes: number; width: number; format: Format }
export type Result = {
  status: string
  background?: MobileBackground
  threshold?: Decision
  webpQuality?: number
  jpegQuality?: number
  publicBudget?: number
  bytes?: number
  width?: number
  height?: number
  full?: File
  variants?: File[]
  sizes?: string
  reserve?: boolean
}

// An already compressed photo gets no benefit from a lower pixel count at
// high DPR. In addition to the local comparison, require 42 dB RGB PSNR
// and retain the energy of adjacent-pixel differences in both directions.
export function clearPhoto(a: Buffer, b: Buffer, width: number) {
  if (!similar(a, b, width)) return false
  let error = 0,
    before = 0,
    after = 0
  const stride = width * 3
  for (let i = 0; i < a.length; i++) {
    error += (a[i] - b[i]) ** 2
    if (i % stride >= 3) {
      before += (a[i] - a[i - 3]) ** 2
      after += (b[i] - b[i - 3]) ** 2
    }
    if (i >= stride) {
      before += (a[i] - a[i - stride]) ** 2
      after += (b[i] - b[i - stride]) ** 2
    }
  }
  return (
    error <= (a.length * 255 ** 2) / 10 ** 4.2 && after >= before * 0.97 ** 2 && after <= before * 1.03 ** 2
  )
}

// Compare decoded RGB in local 8x8 windows. Reject concentrated artifacts as
// well as candidates with a low mean score. This is a build-time quality guard.
export function similar(a: Buffer, b: Buffer, width: number) {
  if (a.length !== b.length || !width || !a.length) return false
  const height = a.length / (width * 3)
  let sum = 0,
    count = 0
  for (let y = 0; y < height; y += 8)
    for (let x = 0; x < width; x += 8) {
      const right = Math.min(width, x + 8),
        bottom = Math.min(height, y + 8)
      const n = (right - x) * (bottom - y)
      let rgb = 0
      for (let channel = 0; channel < 3; channel++) {
        let u = 0,
          v = 0,
          uu = 0,
          vv = 0,
          uv = 0
        for (let j = y; j < bottom; j++) {
          let k = (j * width + x) * 3 + channel
          for (let i = x; i < right; i++, k += 3) {
            const s = a[k],
              t = b[k]
            u += s
            v += t
            uu += s * s
            vv += t * t
            uv += s * t
          }
        }
        u /= n
        v /= n
        rgb +=
          ((2 * u * v + 6.5025) * (2 * (uv / n - u * v) + 58.5225)) /
          ((u * u + v * v + 6.5025) * (uu / n - u * u + vv / n - v * v + 58.5225))
      }
      if (rgb / 3 < 0.6) return false
      sum += rgb / 3
      count++
    }
  return sum / count >= 0.98
}

// Lossless WebP can discard RGB in completely transparent pixels. Never
// tolerate changes in alpha or visible pixels, even at alpha=1/255.
export function equalRgba(a: Buffer, b: Buffer, strict: boolean) {
  if (a.equals(b)) return true
  if (strict || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] !== b[i + 3]) return false
    if (a[i + 3] && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) return false
  }
  return true
}

// Only compact our private decoded surface. Inspect every alpha byte
// before writing anything, including pixels beyond the last resize crop.
function compactOpaque(data: Buffer) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return
  let dest = 0
  for (let src = 0; src < data.length; src += 4) {
    data[dest++] = data[src]
    data[dest++] = data[src + 1]
    data[dest++] = data[src + 2]
  }
  return data.subarray(0, dest)
}

// Estimated source + working/validation pixels. This is an admission
// budget, not an RSS limit. An oversized candidate can always run alone.
// Initial limits apply to the queue owner, including inside a worker.
// A zero memory reading means the platform cannot give us a bound.
export function resourceBudget(available: number, constrained: number) {
  const limited =
    (available > 0 && available < 512 * 1024 * 1024) || (constrained > 0 && constrained <= 1024 * 1024 * 1024)
  return limited
    ? { pixels: 10_000_000, bytes: 12 * 1024 * 1024, plans: 2, large: 1 }
    : { pixels: 20_000_000, bytes: sharedLimit, plans: 3, large: 2 }
}
const MiB = 1024 * 1024
const sharedLimit = 24 * MiB

// Account for compressed input, decoded source, resize, encode and
// validation. Color-managed comparisons need a separate untagged view.
// Older metadata indexes lack channels. Charge those as RGBA.
export function decodeCost(
  source: number,
  output: number,
  bytes: number,
  channels: number | undefined,
  profile: boolean,
) {
  return bytes + source * (channels === 3 ? 3 : 4) + output * (profile ? 16 : 12)
}

export function decodeBudget(available: number, constrained: number) {
  const bound = Math.min(available || Infinity, constrained || Infinity)
  const cap = resourceBudget(available, constrained).large === 1 ? 48 : 96
  return Math.max(16 * MiB, Math.min(cap * MiB, Math.floor(bound / 8)))
}
// RSS includes Vite and native allocations in every thread. Back off
// gradually above two working sets. A small initial budget has already
// limited parallelism. Below 64 MiB only tighten for measured headroom:
// RSS growth alone can also be framework work or allocator retention.
export function feedbackBudget(limit: number, growth: number, available: number, remaining: number) {
  const headroom = Math.min(available > 0 ? available : Infinity, remaining)
  const reduction = Math.min(Math.max(0, limit - 64 * MiB), Math.max(0, growth - 2 * limit) / 2)
  return Math.max(16 * MiB, Math.floor(Math.min(limit - reduction, headroom / 8)))
}
// After a sudden drop in system headroom the startup policy may be
// overly conservative: it reserves 7/8 for the entire build, even when
// most of Vite is already resident. Allow bounded overlap only on a
// normal runner. Keep 128 MiB and >= 2/3 free, and never borrow against
// the container margin. Unknown signals and small runners stay strict.
export function overlapBudget(limit: number, soft: number, available: number, remaining: number) {
  if (limit <= 48 * MiB || !(available > 0) || soft >= 64 * MiB) return soft
  const spare = Math.min(limit, 64 * MiB, available - 128 * MiB, available / 3, remaining / 8)
  return Math.max(soft, Math.floor(spare))
}
// Leave a CPU for Vite. On constrained runners keep the two large permits.
// A medium card must fit a third of the shared budget even as RGBA.
const parallelCards = availableParallelism() >= 4

export class Encoder {
  private readonly available = process.availableMemory()
  private readonly constrained = process.constrainedMemory()
  private readonly budget = resourceBudget(this.available, this.constrained)
  private readonly decodeLimit = decodeBudget(this.available, this.constrained)
  canSpeculate() {
    return this.budget.large > 1 && availableParallelism() >= 4 && !this.started && !this.lane
  }
  private sharedBytes = 0
  private surfacePixels = 0
  private decodeBytes = 0
  private initialRss?: number
  private liveLimit = this.decodeLimit
  private admissionLimit = this.decodeLimit
  private codec?: Sharp
  // RSS is process-wide. Heap, external and arrayBuffers describe this
  // isolate only, and arrayBuffers is part of external. Never subtract or
  // sum these overlapping counters to estimate native memory.
  private sampleMemory() {
    if (!this.profile) return
    const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage()
    const memory = this.stats.memory
    let cache: number | undefined
    try {
      cache = this.codec?.cache().memory.current
    } catch {
      // An optional diagnostic must never hold a permit or fail a decode.
    }
    if (cache != null) memory.peakSharpCacheMiB = Math.max(memory.peakSharpCacheMiB, cache)
    if (rss >= memory.atPeak.rss)
      memory.atPeak = {
        rss,
        heapUsed,
        external,
        arrayBuffers,
        sharpCacheMiB: cache ?? null,
        reservedBytes: this.decodeBytes,
        sharedBytes: this.sharedBytes,
      }
  }
  private refreshBudget() {
    const rss = process.memoryUsage.rss()
    this.initialRss ??= rss
    const remaining = this.constrained > 0 ? this.constrained - rss : Infinity
    const available = process.availableMemory()
    const next = feedbackBudget(this.decodeLimit, rss - this.initialRss, available, remaining)
    // Tighten immediately, but wait for meaningful recovery before expanding.
    if (next < this.liveLimit || next === this.decodeLimit || next - this.liveLimit >= 4 * MiB)
      this.liveLimit = next
    const cap = overlapBudget(this.decodeLimit, this.liveLimit, available, remaining)
    if (cap < this.admissionLimit || cap === this.decodeLimit || cap - this.admissionLimit >= 4 * MiB)
      this.admissionLimit = cap
    this.stats.memory.minAdmissionBytes = Math.min(this.stats.memory.minAdmissionBytes, this.admissionLimit)
    this.stats.memorySamples++
    this.stats.peakSampledRss = Math.max(this.stats.peakSampledRss, rss)
    this.stats.minDecodeBudgetBytes = Math.min(this.stats.minDecodeBudgetBytes, this.liveLimit)
  }
  private surfaceQueue: { pixels: number; bytes: number; enter: () => void }[] = []
  // Acquire both resources atomically. Waiting while holding one permit
  // could strand the first large job behind a smaller one.
  private async withSurfaces<T>(pixels: number, run: () => Promise<T>, bytes = pixels * 4) {
    this.refreshBudget()
    const fits = (p: number, b: number) =>
      !this.surfacePixels ||
      (this.surfacePixels + p <= this.budget.pixels && this.decodeBytes + b <= this.admissionLimit)
    const enter = () => {
      if (this.surfacePixels && this.decodeBytes + bytes > this.liveLimit) this.stats.memory.overlaps++
      this.surfacePixels += pixels
      this.decodeBytes += bytes
      this.stats.peakSurfacePixels = Math.max(this.stats.peakSurfacePixels, this.surfacePixels)
      this.stats.peakDecodeBytes = Math.max(this.stats.peakDecodeBytes, this.decodeBytes)
    }
    if (bytes > this.decodeLimit) this.stats.oversizedDecodes++
    if (this.surfaceQueue.length || !fits(pixels, bytes)) {
      const queued = this.profile ? performance.now() : 0
      this.stats.surfaceWaits++
      if (this.decodeBytes + bytes > this.admissionLimit) {
        this.stats.decodeWaits++
        if (this.decodeBytes + bytes <= this.decodeLimit && this.surfacePixels + pixels <= this.budget.pixels)
          this.stats.feedbackWaits++
      }
      await new Promise<void>((resolve) =>
        this.surfaceQueue.push({
          pixels,
          bytes,
          enter: () => {
            enter()
            resolve()
          },
        }),
      )
      if (this.profile) this.stats.memory.surfaceWaitMs += performance.now() - queued
    } else enter()
    try {
      return await run()
    } finally {
      this.sampleMemory()
      this.surfacePixels -= pixels
      this.decodeBytes -= bytes
      if (this.surfaceQueue.length) this.refreshBudget()
      while (this.surfaceQueue.length) {
        const next = this.surfaceQueue[0]
        if (!fits(next.pixels, next.bytes)) break
        this.surfaceQueue.shift()!.enter()
      }
    }
  }

  readonly analysis: AnalysisCache
  private sharp?: Promise<Sharp>
  private versions?: Promise<Sharp['versions']>
  private load() {
    this.stats.codecLoaded = true
    return (this.sharp ??= loadSharp())
  }
  private async versionInfo() {
    const key = this.cache ? await (await import('./codec.js')).installationKey() : undefined
    if (key) {
      const known = await this.analysis.get<Sharp['versions']>(key)
      if (known && typeof known.sharp === 'string' && typeof known.vips === 'string') {
        this.stats.codecCacheHit = true
        return known
      }
    }
    const { versions } = await this.load()
    if (key) this.analysis.put(key, versions)
    return versions
  }
  private readonly publicKeys = new Set<string>()
  private readonly buffers: Buffer[] = []
  private readonly sources = new Map<string, Promise<string>>()
  private async checksum(path: string, size: number) {
    const buffer = this.buffers.pop() ?? Buffer.allocUnsafe(blockSize)
    try {
      return await fileDigest(path, size, buffer)
    } finally {
      if (this.buffers.length < 3) this.buffers.push(buffer)
    }
  }
  private existing?: Promise<Set<string>>
  private jobs = new Map<string, Promise<Result>>()
  private probes = new Map<string, Promise<number>>()
  private tasks = new Map<string, Promise<File | undefined>>()
  // A capped public card can inspect its header in the spare slot. It
  // must still acquire a large permit before decoding an unbounded image.
  private active = 0
  private large = 0
  private queue: { probe: boolean; heavy: boolean; start: () => void }[] = []
  private waiting: Array<() => void> = []
  private collecting?: ReturnType<typeof setTimeout>
  private flushCovers() {
    clearTimeout(this.collecting)
    this.collecting = undefined
    // Only the initial contiguous window can change order. Do not let
    // a stream of heavy inputs keep pushing back an older request.
    const batch = this.queue.splice(0, 6)
    const first = batch.filter((item) => item.heavy).slice(0, 2)
    this.stats.coverPromotions += first.filter((item, i) => batch[i] !== item).length
    this.queue.unshift(...first, ...batch.filter((item) => !first.includes(item)))
    this.admit()
  }
  private admit() {
    while (this.large < this.budget.large && this.waiting.length) this.waiting.shift()!()
    while (this.queue.length && this.active < this.budget.plans) {
      const next = this.queue[0]
      if (!next.probe && this.large >= this.budget.large) return
      this.queue.shift()
      this.active++
      this.stats.peakPlans = Math.max(this.stats.peakPlans, this.active)
      next.start()
    }
  }
  readonly stats = {
    limitedMemory: this.budget.large === 1,
    imageWorker: false,
    imageProcess: false,
    encoderPeakRss: 0,
    encodingRssBound: 0,
    workerFallbacks: 0,
    cardProbes: 0,
    cardWaits: 0,
    coverPromotions: 0,
    peakSharedBytes: 0,
    streamedDecodes: 0,
    opaqueDecodes: 0,
    surfaceWaits: 0,
    peakSurfacePixels: 0,
    decodeBudgetBytes: this.decodeLimit,
    peakDecodeBytes: 0,
    minDecodeBudgetBytes: this.decodeLimit,
    peakSampledRss: 0,
    memorySamples: 0,
    memory: {
      minAdmissionBytes: this.decodeLimit,
      overlaps: 0,
      surfaceWaitMs: 0,
      peakSharpCacheMiB: 0,
      atPeak: {
        rss: 0,
        heapUsed: 0,
        external: 0,
        arrayBuffers: 0,
        sharpCacheMiB: null as number | null,
        reservedBytes: 0,
        sharedBytes: 0,
      },
    },
    feedbackWaits: 0,
    decodeWaits: 0,
    oversizedDecodes: 0,
    streamedSources: 0,
    codecLoaded: false,
    codecCacheHit: false,
    encoded: 0,
    cached: 0,
    reused: 0,
    reusedPlans: 0,
    peakPlans: 0,
    lightPlans: 0,
    mediumCards: 0,
    publicBudgetSkips: 0,
    publicCacheHits: 0,
    adjustedWidths: 0,
    cachedRejections: 0,
    predictedSkips: 0,
    budgetSkips: 0,
    skippedVariants: 0,
    variantPixels: 0,
    highDprVariants: 0,
    sharedDecodes: 0,
    decodeReuses: 0,
    compactVariants: 0,
    compactSkips: 0,
    marginalSkips: 0,
    photoProbes: 0,
  }

  readonly pipeline = { queueMs: 0, prepareMs: 0, encodeMs: 0, validateMs: 0, writeMs: 0, sharedDecodeMs: 0 }
  private record(name: keyof Encoder['pipeline'], start: number) {
    if (this.profile) this.pipeline[name] += performance.now() - start
  }
  constructor(
    private dir: string,
    private cache: boolean,
    private profile = false,
    notify?: (key: string, value: unknown) => void,
  ) {
    this.analysis = new AnalysisCache(dir, cache, notify)
  }

  // A copied fallback has a fixed URL. Separate its lossless PNG cache
  // from generated width candidates and verify the payload on every hit.
  async publicPng(data: Buffer, repack: (data: Buffer) => Promise<Buffer | undefined>) {
    if (!this.cache) return repack(data)
    const key = digest('public-png-v1:' + process.versions.zlib + ':' + digest(data))
    this.publicKeys.add(key)
    const file = join(this.dir, key + '.png')
    const checksum = await this.analysis.get<string>(key)
    if (checksum === 'skip') return
    if (checksum) {
      try {
        const s = await lstat(file)
        if (s.isFile() && s.size < data.length) {
          const value = await readFile(file)
          if (digest(value) === checksum) {
            this.stats.publicCacheHits++
            return value
          }
        }
      } catch {
        /* Missing or pruned entry. */
      }
    }
    const result = await repack(data)
    if (!result) {
      this.analysis.put(key, 'skip')
      return
    }
    try {
      await mkdir(this.dir, { recursive: true })
      await replaceFile(file, result)
      this.analysis.put(key, digest(result))
    } catch {
      /* Caching is optional. */
    }
    return result
  }

  // Prune only our own immutable entries after Vite has consumed them.
  // Protect concurrent builds by leaving recent entries untouched.
  async trimCache() {
    if (!this.cache) return
    if (this.started || this.publicKeys.size) {
      const now = Date.now()
      const last = await this.analysis.get<number>('last-sweep')
      if (!last || last > now || now - last >= hour) {
        const active = new Set([...this.tasks.keys(), ...this.publicKeys])
        try {
          await sweep(this.dir, active, now)
          this.analysis.put('last-sweep', now)
        } catch {
          // A no-op build may not even have a directory yet.
        }
      }
    }
    await this.analysis.save()
  }

  private lane?: ReturnType<typeof import('./image-lane.js').createLane>
  private started = false
  // Only transfer ownership before the first request and on a cold cache.
  // Existing caches benefit more from avoiding worker and Sharp startup.
  async coordinate(isolated = false) {
    if (
      isolated &&
      (this.available < 1024 * MiB ||
        (this.constrained > 0 && this.constrained < 2048 * MiB) ||
        process.versions.electron ||
        process.permission ||
        process.execArgv.some((a) => /^(-e$|--eval|--inspect|--test|--watch|--run)/.test(a)))
    )
      return
    if (!this.cache || !this.canSpeculate() || this.analysis.hits) return
    const missing = await stat(this.dir).then(
      () => false,
      (e: NodeJS.ErrnoException) => e.code === 'ENOENT',
    )
    if (!missing) return
    const { createLane } = await import('./image-lane.js')
    if (!this.started && !this.lane) {
      try {
        this.lane = createLane(this, this.dir, this.profile, isolated)
      } catch {
        // Worker threads can be unavailable under a restricted Node runtime.
        this.stats.workerFallbacks++
      }
    }
  }
  async closeLane() {
    await this.lane?.close()
    this.lane = undefined
  }

  async optimize(
    path: string,
    p: Policy,
    layout?: Layout,
    preserve = false,
    background?: Background,
    copiedPublic = false,
    autoPhoto = false,
  ): Promise<Result> {
    this.started = true
    if (this.lane) {
      const result = await this.lane.run([path, p, layout, preserve, background, copiedPublic, autoPhoto])
      if (result) return result
      this.stats.workerFallbacks++
    }
    const info = await stat(path, { bigint: true })
    const stamp = [path, info.dev, info.ino, info.mtimeNs, info.ctimeNs, info.size].join('\0')
    const key = JSON.stringify([stamp, p, layout, preserve, background, copiedPublic, autoPhoto])
    const existing = this.jobs.get(key)
    if (existing) {
      this.stats.reused++
      this.stats.reusedPlans++
      return existing
    }
    const run = async () => {
      const cover =
        copiedPublic &&
        layout?.cappedCover &&
        p.responsive &&
        !p.widths &&
        !p.sizes &&
        p.strategy === 'balanced'
      const heavy = !!cover && info.size >= 2097152n && /\.png$/i.test(path)
      const probe = !!cover && !heavy && info.size <= 3145728n
      let large = false
      const acquire = () => {
        large = true
        this.large++
      }
      const queued = performance.now()
      await new Promise<void>((resolve) => {
        const entry = {
          probe,
          heavy,
          start: () => {
            if (!probe) acquire()
            else this.stats.cardProbes++
            resolve()
          },
        }
        if (!cover && this.collecting) this.flushCovers()
        if (cover && !this.active && !this.queue.length) {
          // Bound the wait for siblings whose source stats resolve in
          // different I/O turns. A full data window starts immediately.
          this.collecting = setTimeout(() => this.flushCovers(), 2)
        }
        this.queue.push(entry)
        if (!this.collecting) this.admit()
        else if (this.queue.length === 6) this.flushCovers()
      })
      const classify = async (light: boolean) => {
        if (light) {
          if (large) this.large--
          large = false
          this.stats.lightPlans++
          this.admit()
        } else if (!large) {
          if (this.large < this.budget.large) acquire()
          else {
            this.stats.cardWaits++
            const paused = performance.now()
            await new Promise<void>((done) =>
              this.waiting.push(() => {
                acquire()
                done()
              }),
            )
            this.record('queueMs', paused)
          }
        }
      }
      this.record('queueMs', queued)
      let reserved = 0
      const reserve = (bytes: number) => {
        if (this.sharedBytes + bytes > this.budget.bytes) return false
        reserved += bytes
        this.sharedBytes += bytes
        this.stats.peakSharedBytes = Math.max(this.stats.peakSharedBytes, this.sharedBytes)
        return true
      }
      try {
        return await this.process(
          path,
          p,
          layout,
          preserve,
          background,
          copiedPublic,
          autoPhoto,
          Number(info.size),
          classify,
          stamp,
          reserve,
        )
      } finally {
        this.sharedBytes -= reserved
        if (large) this.large--
        this.active--
        this.admit()
      }
    }
    if (this.jobs.size >= 512) return run()
    const job = run().catch((error) => {
      this.jobs.delete(key)
      throw error
    })
    this.jobs.set(key, job)
    return job
  }

  private async process(
    path: string,
    p: Policy,
    layout: Layout | undefined,
    preserve: boolean,
    background: Background | undefined,
    copiedPublic: boolean,
    autoPhoto: boolean,
    size: number,
    classify: (light: boolean) => Promise<void>,
    stamp: string,
    reserve: (bytes: number) => boolean,
  ): Promise<Result> {
    if (size < minimumBytes(p))
      return {
        status: 'small',
        bytes: size,
        threshold: p.minBytes === 'auto' ? { mode: 'auto', reason: 'below-floor' } : undefined,
      }
    if (size > maxBytes) return { status: 'limit', bytes: size }
    // A public URL survives deployment. Limit the additional files for
    // this layout independently of transform order or cache state.
    // A small overrun is preferable to losing 2x on square thumbnails
    // and downloading the full replacement on every such visit.
    const headroom =
      p.highDpr && p.responsive && layout?.slots && layout.slots.length > 1
        ? Math.min(8192, Math.floor(size / 10))
        : 0
    const publicBudget = !copiedPublic
      ? undefined
      : typeof p.maxPublicBytes === 'number'
        ? p.maxPublicBytes
        : p.maxPublicBytes === 'auto' && !p.widths && !p.sizes && p.strategy === 'balanced'
          ? size + headroom
          : undefined
    if (publicBudget === 0) {
      this.stats.publicBudgetSkips++
      return { status: 'no-benefit', bytes: size, publicBudget }
    }
    const fullPossible = size > Math.max(p.minSavingsBytes, (size * p.minSavingsPercent) / 100)
    // A manual width list has its own budget. An impossible same-size
    // saving must not prevent the browser from getting those widths.
    if (!fullPossible && (!p.responsive || !p.maxVariantBytes || (!layout && !p.sizes))) {
      this.stats.predictedSkips++
      return { status: 'no-benefit', bytes: size }
    }
    const versions = await (this.versions ??= this.versionInfo())
    // Warm plans need the source fingerprint, but usually no pixels.
    // Only materialize on a miss and verify any second read against the key.
    let pending: Promise<Buffer> | undefined
    let streamed: string | undefined
    const input = () =>
      (pending ??= (size <= blockSize ? readSmall(path) : readFile(path)).then((data) => {
        if (data.length !== size || (streamed && digest(data) !== streamed))
          throw Error('File changed during build')
        return data
      }))
    if (size > blockSize && (await this.analysis.hasIndex())) {
      let checked = this.sources.get(stamp)
      if (!checked) {
        this.stats.streamedSources++
        checked = this.checksum(path, size).catch((error) => {
          this.sources.delete(stamp)
          throw error
        })
        if (this.sources.size < 512) this.sources.set(stamp, checked)
      }
      streamed = await checked
    }
    const source = streamed ?? digest(await input())
    const metaKey = digest(JSON.stringify(['metadata', source, versions]))
    type Metadata = Pick<
      import('sharp').Metadata,
      'width' | 'height' | 'format' | 'pages' | 'depth' | 'space' | 'orientation' | 'hasProfile' | 'channels'
    >
    const cached = await this.analysis.get<Metadata & { profile?: string; animated?: boolean }>(metaKey)
    const m = cached
      ? { ...cached, icc: cached.profile ? Buffer.from(cached.profile, 'base64') : undefined }
      : await (await this.load())(await input(), { limitInputPixels: maxPixels }).metadata()
    if (!cached && (!m.icc || m.icc.length < 5500)) {
      const { width, height, format, pages, depth, space, orientation, hasProfile, channels } = m
      this.analysis.put(metaKey, {
        width,
        height,
        format,
        pages,
        depth,
        space,
        orientation,
        hasProfile,
        channels,
        animated: format === 'png' && (await input()).includes(Buffer.from('acTL')),
        profile: m.icc?.toString('base64'),
      })
    }
    const { width, height, format } = m
    const base = { bytes: size, width, height, ...(publicBudget !== undefined ? { publicBudget } : {}) }
    const inferred = !!layout && !p.sizes && !p.widths
    const autoSlot = inferred && !!(layout.cappedCover || layout.sizes.startsWith('auto,'))
    const compactPublic = copiedPublic && autoSlot && p.responsive && p.strategy === 'balanced'
    const gallery = !!layout?.gallery && inferred && copiedPublic && p.responsive && p.strategy === 'balanced'
    const taggedPhoto = (compactPublic || gallery) && format === 'jpeg' && m.hasProfile && p.webp
    if (
      (format !== 'png' && format !== 'jpeg') ||
      !width ||
      !height ||
      width > 16383 ||
      height > 16383 ||
      (m.pages ?? 1) > 1 ||
      (m.hasProfile &&
        ((format !== 'png' && !taggedPhoto) ||
          !m.icc ||
          m.icc.length > 65536 ||
          m.icc.toString('ascii', 16, 20) !== 'RGB ')) ||
      m.depth !== 'uchar' ||
      m.space !== 'srgb' ||
      (m.orientation && m.orientation !== 1) ||
      (format === 'png' && (cached?.animated ?? (await input()).includes(Buffer.from('acTL')))) ||
      (format === 'png') !== (extname(path).toLowerCase() === '.png')
    ) {
      return { ...base, status: 'unsupported' }
    }
    const mobile =
      background && p.responsive && !m.hasProfile && size >= normalBytes
        ? mobileBackground(background, width, height, format === 'png')
        : undefined
    const sizes = background ? undefined : (p.sizes ?? layout?.sizes.replaceAll('intrinsic', width + 'px'))
    const slot = sizes?.match(/^(\d+)px$/)?.[1]
    // Prioritize the high-density phone candidate if only one file fits.
    // A fluid source gets a small, bounded ladder rather than every breakpoint.
    const fluid =
      sizes?.match(/(?:^|,\s*)([0-9.]+)vw$/)?.[1] ??
      (gallery ? sizes?.match(/^min\(([0-9.]+)vw,/)?.[1] : undefined)
    const scale = fluid ? Number(fluid) / 100 : 1
    // A proven square container can be considerably smaller than a phone.
    // Prioritize the mobile 2x candidate, then desktop and low density.
    const slots = layout?.slots
    const projected = layout?.geometry?.mobileWidth
    // Sample wide and compact phone layouts. Round upwards to share
    // nearby widths without losing pixels at fractional device scales.
    const compact = layout?.geometry?.compactWidth ?? projected
    const wide = layout?.geometry?.wideWidth ?? projected
    const smart = inferred && p.highDpr && p.strategy === 'balanced'
    const fluidWidths =
      projected && compact && inferred && !slot && !slots
        ? [
            2 * projected,
            projected,
            ...(smart && wide ? [3 * Math.max(wide, projected, compact)] : []),
            2 * compact,
            3 * compact,
          ].map((w) => Math.ceil(w / 16) * 16)
        : undefined
    const cards =
      smart && compactPublic && width >= 1440 && size >= (layout.cappedCover ? 512 : 256) * 1024
        ? cardPlan(layout, scale, format, width, height, size, p)
        : undefined
    const fixed = slots?.[0] ?? Number(slot)
    const high = cards?.high ?? (fixed ? 3 * fixed : undefined)
    const galleryLadder =
      gallery && layout?.galleryLayout && smart
        ? [432, 1296, 864]
        : gallery && fluid && smart
          ? [roundUp(416 * scale), roundUp(3 * widePhone * scale), roundUp(2 * 416 * scale)]
          : undefined
    const ladder =
      galleryLadder ??
      (cards
        ? cards.ladder
        : compactPublic
          ? layout?.cappedCover
            ? [944, 432]
            : [800, 384]
          : slots
            ? smart && copiedPublic && slots.length > 1
              ? [slots[0] * 2, 3 * slots[0], slots[0]]
              : [slots[0] * 2, Math.max(...slots), slots[0], ...(smart ? [3 * slots[0]] : [])]
            : slot
              ? [1, 2, 3].map((n) => n * Number(slot))
              : (fluidWidths ??
                (inferred
                  ? [
                      Math.ceil((800 * scale) / 32) * 32,
                      Math.ceil((416 * scale) / 32) * 32,
                      smart && width >= 1440
                        ? roundUp(widePhone * 3 * scale)
                        : Math.ceil((1088 * scale) / 32) * 32,
                    ]
                  : [480, 768, 1024, 1440])))
    const canResize =
      (!m.hasProfile || !!slots || taggedPhoto) &&
      ((!slots && !layout?.squareCover) || width === height) &&
      p.responsive &&
      !!sizes
    const threshold =
      p.minBytes === 'auto' && size < normalBytes
        ? smallPlan(
            p,
            layout,
            sizes,
            size,
            width,
            height,
            canResize,
            !preserve && (p.webp || (format === 'png' && p.compress)),
          )
        : undefined
    const resize = threshold?.reason === 'resize' || threshold?.reason === 'configured-widths'
    if (threshold && !resize && threshold.reason !== 'same-width')
      return { ...base, threshold, status: 'small' }
    // A copied public original already provides the high-resolution
    // fallback. Bound speculative output for unknown lazy grid slots.
    const validWidth = (w: number) => {
      if (w <= 0 || w >= width) return false
      if (!inferred) return true
      const targetHeight = (height * w) / width
      return w <= width * 0.9 && Math.abs(Math.round(targetHeight) - targetHeight) <= targetHeight * 0.01
    }
    const options =
      p.maxVariantBytes === 0
        ? []
        : mobile
          ? [mobile.width]
          : canResize && (!threshold || resize)
            ? [
                ...new Set(threshold?.reason === 'resize' ? [threshold.targetWidth!] : (p.widths ?? ladder)),
              ].filter(validWidth)
            : []
    // Reserve output pixels before touching either codec. Accounting is
    // per plan, independent of worker order, cache hits and codec retries.
    let remaining = p.maxVariantPixels
    const pixelsAt = (w: number) =>
      w * (mobile?.cropLeft !== undefined ? height : Math.max(1, Math.round((height * w) / width)))
    const targets: number[] = []
    for (const w of options) {
      if (targets.length >= (autoSlot ? Math.min(2, p.maxVariants) : p.maxVariants)) break
      const pixels = pixelsAt(w)
      if (pixels > remaining) {
        this.stats.budgetSkips++
        continue
      }
      remaining -= pixels
      targets.push(w)
    }
    // Reserve the third slot only for small jobs or cards whose source
    // and largest output fit their share of the decode / resize budgets.
    const pngCard =
      !!cards &&
      !cards.split &&
      format === 'png' &&
      !m.hasProfile &&
      p.webp &&
      size < 2 * 1024 * 1024 &&
      targets.length > 0
    const cost = (output: number) => decodeCost(width * height, output, size, m.channels, !!m.icc)
    const fitsPair = (output: number) => cost(output) <= this.decodeLimit / 2
    const smallCard = pngCard && width * height <= 1_600_000 && targets.every((w) => pixelsAt(w) <= 640_000)
    const mediumCard =
      pngCard &&
      !smallCard &&
      parallelCards &&
      (this.budget.plans === 3 || targets.every((w) => fitsPair(pixelsAt(w)))) &&
      !layout?.cappedCover &&
      width * height * 4 <= sharedLimit / 3 &&
      targets.length > 1 &&
      targets.every((w) => pixelsAt(w) <= 720_000)
    if (mediumCard) this.stats.mediumCards++
    await classify(
      smallCard ||
        mediumCard ||
        (size <= 1024 * 1024 && width * height <= 512 * 512) ||
        (taggedPhoto &&
          size <= 3 * 1024 * 1024 &&
          width * height <= 6_500_000 &&
          targets.length > 0 &&
          targets.every((w) => pixelsAt(w) <= 1_000_000)),
    )
    // Reserve the source channels only on a real decode. When
    // the shared buffer budget is full, let Sharp stream the original for
    // each width. Never block a candidate while holding another surface.
    const largeCover =
      cards?.shared &&
      cards.split &&
      targets.includes(cards.high) &&
      p.maxVariants > 1 &&
      pixelsAt(cards.split) <= remaining
    const decodeLimit = largeCover ? 4_500_000 : 3_000_000
    let open: OpenImage | undefined
    if (format === 'png' && !m.hasProfile && !mobile && targets.length > 1 && width * height <= decodeLimit) {
      const decode = async () => {
        const start = performance.now()
        try {
          const { data, info } = await (
            await this.load()
          )(await input(), { limitInputPixels: maxPixels })
            .raw()
            .toBuffer({ resolveWithObject: true })
          // Fully opaque RGBA is common in exported screenshots. Removing
          // redundant alpha avoids libvips' float premultiplication per resize.
          if (
            (preserve || compactPublic) &&
            info.channels === 4 &&
            width * height >= 1_000_000 &&
            data.length === width * height * 4
          ) {
            const rgb = compactOpaque(data)
            if (rgb) {
              this.stats.opaqueDecodes++
              return { data: rgb, info: { ...info, channels: 3 as const, size: rgb.length } }
            }
          }
          return { data, info }
        } finally {
          this.record('sharedDecodeMs', start)
        }
      }
      let decoded: ReturnType<typeof decode> | null | undefined
      open = async () => {
        if (decoded) this.stats.decodeReuses++
        else if (decoded === undefined) {
          if (reserve(width * height * (m.channels === 3 ? 3 : 4))) {
            this.stats.sharedDecodes++
            decoded = decode()
          } else {
            this.stats.streamedDecodes++
            decoded = null
          }
        }
        if (!decoded) return (await this.load())(await input(), { limitInputPixels: maxPixels })
        const pixels = await decoded
        return (await this.load())(pixels.data, { raw: { ...pixels.info, premultiplied: false } })
      }
    }
    const dense = cards && format === 'png' && size >= width * height * 0.75
    // Search less on dense, small square PNGs with multiple display
    // slots. This only changes lossless compression work, never RGB quality.
    const thumbnail =
      smart &&
      copiedPublic &&
      slots &&
      slots.length > 1 &&
      width === height &&
      width <= 512 &&
      size >= width * height * 1.5 &&
      p.minBytes === 'auto' &&
      format === 'png'
    const candidate = (
      target: number,
      out: Format,
      quality = p.quality,
      search = 35,
      chroma444 = false,
      exact = false,
    ) => {
      const lossless = exact || format === 'png' || p.strategy === 'lossless'
      const cropLeft = target === mobile?.width ? mobile.cropLeft : undefined
      // Lossless WebP uses quality to tune compression search, not
      // quantization. Never change the lossy quality or skip pixel checks.
      const cardPng = cards && lossless && out === 'webp'
      // A dense single-tier cover often spends most of its allowance
      // on this one file. Use the high tier's lossless search in that case.
      const effort = cardPng
        ? layout?.cappedCover
          ? target > cards.medium || (dense && !cards.shared)
            ? 3
            : 2
          : 1
        : undefined
      // For a retained dense PNG spend a little more lossless search
      // on the main fallback rung. Keep compact and shared low tiers cheap.
      if (cardPng) {
        if (
          dense &&
          layout?.cappedCover &&
          (target === cards.high || !cards.shared) &&
          target !== cards.split
        )
          search = Math.max(search, 65)
        quality = Math.min(quality, search)
      } else if (thumbnail && out === 'webp') quality = Math.min(quality, 25)
      const verifyDisplay = gallery && !!m.icc && format === 'jpeg'
      const key = digest(
        JSON.stringify([
          target === width && out === 'jpeg'
            ? 'jpeg-native-42db-v1'
            : verifyDisplay
              ? ['gallery-icc', chroma444]
              : chroma444
                ? 'jpeg-444'
                : cropLeft === undefined
                  ? effort === undefined
                    ? 2
                    : ['lossless-webp', effort]
                  : ['crop', cropLeft],
          versions,
          p.strategy,
          source,
          target,
          out,
          lossless,
          quality,
        ]),
      )
      const hit = this.tasks.get(key)
      if (hit) {
        this.stats.reused++
        return hit
      }
      const job = this.encode(
        input,
        key,
        target,
        width,
        out,
        quality,
        lossless,
        p.strategy === 'lossless',
        m.icc,
        cropLeft,
        height,
        { effort, chroma444, verifyDisplay },
        cost,
        open,
      ).catch((error) => {
        // A failed native call isn't a verified no-benefit decision.
        // Concurrent callers share the error, later plans may retry.
        this.tasks.delete(key)
        throw error
      })
      this.tasks.set(key, job)
      return job
    }
    const pair = width * height <= 2_000_000 && fitsPair(width * height)
    const stats = this.stats
    async function select(target: number, limit = Infinity) {
      let best: File | undefined
      // A gallery can reuse the same file for a thumbnail and a main
      // image. Never weaken validation to fill a missing density rung.
      if (
        gallery &&
        format === 'jpeg' &&
        target < width &&
        autoPhoto &&
        !layout?.squareCover &&
        !layout?.galleryLayout
      ) {
        // Avoid multiple speculative encodes of an already compact photo.
        if (target >= width * 0.75 && size < width * height * 0.2)
          return p.webp ? candidate(target, 'webp') : undefined
        if (p.webp) {
          for (const q of target <= 512 ? [96, 99] : [92, 96, 99]) {
            const next = await candidate(target, 'webp', q)
            if (next) return next
          }
        }
        const jpeg =
          (await candidate(target, 'jpeg', p.quality)) ??
          (await candidate(target, 'jpeg', target <= 512 ? 92 : 96, 35, true))
        if (jpeg || !p.webp || pixelsAt(target) > 300000) return jpeg
        return candidate(target, 'webp', p.quality, 35, false, true)
      }
      // For copied card images, avoid encoding a second fallback for
      // every width. Only try the native codec if WebP fails its checks.
      if (compactPublic && p.webp && target < width) {
        const webp = await candidate(target, 'webp')
        if (webp || taggedPhoto) return webp
        return candidate(target, format as Format)
      }
      const native = (target === width && format === 'png' && p.compress) || target < width
      // Avoid a second full PNG deflate pass when a verified lossless
      // WebP already clears the byte budget and a 25% savings guard.
      // Explicit ladders and small fixtures still compare both codecs.
      if (
        ((slots && inferred && target <= 512) ||
          (inferred &&
            copiedPublic &&
            layout.geometry &&
            p.strategy === 'balanced' &&
            width * height >= 65536) ||
          (!p.sizes &&
            !p.widths &&
            !background &&
            p.strategy === 'balanced' &&
            (width * height >= 512 * 512 || (copiedPublic && !layout && !p.responsive && size >= 32768)))) &&
        format === 'png' &&
        p.webp &&
        native &&
        p.minBytes === 'auto'
      ) {
        const webp = await candidate(target, 'webp')
        if (webp && webp.bytes <= limit) {
          stats.predictedSkips++
          return webp
        }
        const png = await candidate(target, 'png')
        return webp && (!png || webp.bytes < png.bytes) ? webp : png
      }
      // Overlap the two independent codecs for ordinary images only.
      // Large decoded surfaces keep the serial memory bound.
      if (native && p.webp && pair) {
        const [a, b] = await Promise.allSettled([
          candidate(target, format as Format),
          candidate(target, 'webp'),
        ])
        if (a.status === 'rejected') throw a.reason
        if (b.status === 'rejected') throw b.reason
        const original = a.value,
          webp = b.value
        return webp && (!original || webp.bytes < original.bytes) ? webp : original
      }
      if (native) best = await candidate(target, format as Format)
      if (p.webp) {
        const webp = await candidate(target, 'webp')
        if (webp && (!best || webp.bytes < best.bytes)) best = webp
      }
      return best
    }
    // A forwarded URL may also feed a link or other application logic.
    // These plans can only emit responsive metadata. Use the retained
    // original for the byte budget, not an unpublishable full-size WebP.
    const tryFull = (!resize || gallery) && !compactPublic && !taggedPhoto && !preserve
    if (preserve && !resize && !compactPublic && !autoSlot) this.stats.predictedSkips++
    if (tryFull && !fullPossible) this.stats.predictedSkips++
    // Predict local artifacts on a small tile of dense photographs before
    // spending a full encode. A prediction can change the order of attempts,
    // never bypass the quality/size checks or an explicit quality setting.
    const automatic =
      autoPhoto &&
      tryFull &&
      fullPossible &&
      p.webp &&
      format === 'jpeg' &&
      p.strategy === 'balanced' &&
      size >= 256 * 1024 &&
      size >= width * height * 0.3 &&
      width * height <= 4_000_000 &&
      width >= 192 &&
      height >= 192
    const higher = size >= width * height * 0.5 ? 100 : 96
    const probe = async () => {
      const key = digest(JSON.stringify(['probe', metaKey, p.quality, higher]))
      const cached = await this.analysis.get<number>(key)
      if (cached === higher || cached === p.quality) return cached
      this.stats.photoProbes++
      const sharp = await this.load()
      const tile = sharp(await input()).extract({
        left: Math.floor((width - 192) / 2),
        top: Math.floor((height - 192) / 2),
        width: 192,
        height: 192,
      })
      const encoded = await tile.clone().webp({ quality: p.quality, smartSubsample: true }).toBuffer()
      const q = similar(await tile.raw().toBuffer(), await sharp(encoded).raw().toBuffer(), 192)
        ? p.quality
        : higher
      this.analysis.put(key, q)
      return q
    }
    let full: File | undefined
    let webpQuality: number | undefined
    if (automatic) {
      const probeKey = source + ':' + p.quality
      let prediction = this.probes.get(probeKey)
      if (!prediction) {
        prediction = probe().catch(() => p.quality)
        this.probes.set(probeKey, prediction)
      }
      webpQuality = await prediction
      full = await candidate(width, 'webp', webpQuality)
      if (
        !full ||
        (webpQuality === higher &&
          size - full.bytes < Math.max(p.minSavingsBytes, (size * p.minSavingsPercent) / 100))
      ) {
        webpQuality = webpQuality === higher ? p.quality : higher
        full = await candidate(width, 'webp', webpQuality)
      }
    } else if (tryFull && fullPossible) {
      full = await select(
        width,
        size - Math.max(p.minSavingsBytes, (size * Math.max(25, p.minSavingsPercent)) / 100),
      )
    }
    if (
      !full &&
      !automatic &&
      tryFull &&
      fullPossible &&
      autoPhoto &&
      !background &&
      p.webp &&
      format === 'jpeg' &&
      p.strategy === 'balanced' &&
      size >= normalBytes &&
      width * height <= 1_000_000
    ) {
      webpQuality = 92
      full = await candidate(width, 'webp', webpQuality)
    }
    if (
      full &&
      (full.bytes >= size ||
        size - full.bytes < Math.max(p.minSavingsBytes, (size * p.minSavingsPercent) / 100))
    )
      full = undefined
    if (full && publicBudget !== undefined && full.bytes > publicBudget) {
      this.stats.publicBudgetSkips++
      full = undefined
    }
    const available = (publicBudget ?? Infinity) - (full?.bytes ?? 0)
    let budget = Math.min(size, p.maxVariantBytes)
    if (compactPublic && size >= 512 * 1024) budget = Math.min(budget, Math.floor(size / 3), 512 * 1024)
    const variants: File[] = []
    const chosen: File[] = []
    const fallback = full?.bytes ?? size
    if (inferred) budget = Math.min(budget, fallback)
    // A user-supplied combined cap can be an exact byte boundary. Do not
    // discard an affordable file solely because the estimate overshoots it.
    const strictPublic = typeof p.maxPublicBytes === 'number' && available <= budget
    const planLimit = budget
    budget = Math.min(budget, available)
    // Estimate a square's pixel cost from a verified full-size WebP.
    // Leave 10% for codec overhead. Only tighten an automatic 2x target
    // if at least 1.75x fits. The original pixel reservation is conservative.
    if (
      smart &&
      full?.format === 'webp' &&
      format === 'png' &&
      slots &&
      slots.length > 1 &&
      strictPublic &&
      targets[0] === slots[0] * 2 &&
      width === height
    ) {
      const fit = Math.floor((width * Math.sqrt(budget / (full.bytes * 1.1))) / 8) * 8
      if (fit >= Math.ceil(slots[0] * 1.75) && fit < targets[0] && validWidth(fit)) {
        targets[0] = fit
        this.stats.adjustedWidths++
      }
    }
    // Only overlap affordable pairs. A second dense encode can cost as
    // much as the first and exceed the remaining disk allowance.
    const likelyPair = !cards || (!dense && !cards.shared && size >= 1024 * 1024 && budget >= 320 * 1024)
    const parallel =
      compactPublic &&
      likelyPair &&
      p.webp &&
      targets.length === 2 &&
      width * height <= 3_000_000 &&
      budget > 0 &&
      !strictPublic
        ? await Promise.allSettled(targets.map((w) => select(w)))
        : undefined
    for (const [index, w] of targets.entries()) {
      const job = parallel?.[index]
      if (job?.status === 'rejected') throw job.reason
      if (!budget || (mobile && (p.minSavingsPercent === 100 || fallback <= p.minSavingsBytes))) {
        if (!budget && strictPublic) this.stats.publicBudgetSkips += targets.length - index
        this.stats.predictedSkips += targets.length - index
        break
      }
      // For an explicitly capped dense thumbnail, avoid two codec
      // attempts for a width projected to cost over twice what is left.
      // Smaller widths still get their own chance. Never skip manual rungs.
      if (
        strictPublic &&
        thumbnail &&
        full?.format === 'webp' &&
        full.bytes * (w / width) ** 2 > budget * 2
      ) {
        this.stats.publicBudgetSkips++
        this.stats.predictedSkips++
        continue
      }
      const limit = Math.min(
        budget,
        fallback -
          Math.max(
            1024,
            (fallback * Math.max(25, p.minSavingsPercent)) / 100,
            threshold?.requiredSavingsBytes ?? 0,
          ),
      )
      // Estimate a conservative lower bound from the measured smaller
      // file. Avoid a speculative second encode when it is unlikely to fit.
      const first = chosen[0]
      const forecast = strictPublic ? planLimit - (available - budget) : budget
      // Keep the verified smaller file when even it would exhaust the
      // remaining automatic budget. A larger rung would have to displace
      // it to fit. Never skip the first rung or the native-resolution check.
      if (
        !job &&
        first &&
        gallery &&
        smart &&
        autoPhoto &&
        format === 'jpeg' &&
        p.maxPublicBytes === 'auto' &&
        w > first.width &&
        w >= width * 0.75 &&
        budget <= first.bytes
      ) {
        this.stats.budgetSkips++
        this.stats.skippedVariants++
        continue
      }
      if (first && smart && copiedPublic && slots && slots.length > 1 && w === slots[0]) {
        this.stats.predictedSkips++
        continue
      }
      // A narrow public PNG already has a verified full-size fallback.
      // Estimate the next rung from measured bytes, scaling by just one
      // dimension. Never change manual ladders, the first rung or the fallback.
      if (
        !job &&
        first &&
        !cards &&
        inferred &&
        copiedPublic &&
        layout.geometry &&
        format === 'png' &&
        full?.format === 'webp' &&
        first.format === 'webp' &&
        p.strategy === 'balanced' &&
        p.minBytes === 'auto' &&
        !p.widths &&
        !p.sizes &&
        w >= first.width * 1.5 &&
        first.bytes * w > forecast * first.width * 1.25
      ) {
        this.stats.budgetSkips++
        this.stats.skippedVariants++
        continue
      }
      if (
        cards &&
        first &&
        !job &&
        ((cards.shared && first.bytes < 128 * 1024) || first.bytes * (w / first.width) ** 1.5 > forecast)
      ) {
        this.stats.budgetSkips++
        continue
      }
      this.stats.variantPixels += pixelsAt(w)
      let item = job ? job.value : await select(w, limit)
      // A compact JPEG may miss the pixel check at the default quality.
      // Retry one small automatic rung. All byte and pixel gates still apply.
      if (
        !item &&
        autoPhoto &&
        (layout?.squareCover || layout?.galleryLayout) &&
        inferred &&
        format === 'jpeg' &&
        w <= 512
      ) {
        const native = await candidate(w, 'jpeg', 96)
        const webp = p.webp ? await candidate(w, 'webp', 96) : undefined
        item = webp && (!native || webp.bytes < native.bytes) ? webp : native
      }
      if (!item || item.bytes >= fallback) continue
      if (item.bytes > budget) {
        if (
          publicBudget !== undefined &&
          item.bytes + chosen.reduce((sum, v) => sum + v.bytes, 0) > available
        )
          this.stats.publicBudgetSkips++
        this.stats.budgetSkips++
        continue
      }
      if (
        mobile &&
        fallback - item.bytes <
          Math.max(p.minSavingsBytes, (fallback * Math.max(10, p.minSavingsPercent)) / 100)
      )
        continue
      if (threshold && fallback - item.bytes < threshold.requiredSavingsBytes!) continue
      if (
        inferred &&
        fallback - item.bytes < Math.max(1024, (fallback * Math.max(10, p.minSavingsPercent)) / 100)
      )
        continue
      chosen.push(item)
      budget -= item.bytes
    }
    // Do not displace a cheaper low-DPR step or the wide-phone fallback.
    if (cards?.split && chosen.length < p.maxVariants) {
      const measured = compactStep(cards, chosen, p, size, format, available, !!taggedPhoto)
      const step = measured === 'marginal' ? undefined : measured
      if (measured === 'marginal') this.stats.marginalSkips++
      if (
        !measured &&
        typeof p.maxPublicBytes === 'number' &&
        typeof compactStep(cards, chosen, p, size, format, Infinity, !!taggedPhoto) === 'object'
      )
        this.stats.publicBudgetSkips++
      if (step && pixelsAt(step.width) <= remaining && validWidth(step.width)) {
        this.stats.variantPixels += pixelsAt(step.width)
        const file = await candidate(step.width, 'webp', p.quality, step.search)
        if (
          file &&
          step.accept(file.bytes) &&
          fallback - file.bytes >=
            Math.max(1024, p.minSavingsBytes, (fallback * Math.max(10, p.minSavingsPercent)) / 100)
        ) {
          chosen.push(file)
          this.stats.compactVariants++
        } else this.stats.compactSkips++
      } else this.stats.compactSkips++
    }
    for (const item of chosen.sort((a, b) => a.width - b.width)) {
      while (variants.length && variants.at(-1)!.bytes >= item.bytes) variants.pop()
      variants.push(item)
    }
    // Plan a compact, native-resolution JPEG *after* the low-density
    // rungs. Never evict a good phone size to pay for a full-size file.
    let jpegQuality: number | undefined
    if (
      !full &&
      fullPossible &&
      gallery &&
      smart &&
      autoPhoto &&
      p.compress &&
      !preserve &&
      !m.hasProfile &&
      format === 'jpeg' &&
      width >= 640 &&
      width * height <= 2_000_000 &&
      size >= normalBytes &&
      size < width * height * 0.2
    ) {
      const used = variants.reduce((n, f) => n + f.bytes, 0)
      const extra = p.maxPublicBytes === 'auto' && used ? Math.min(49152, Math.floor(size / 2)) : 0
      const limit = Math.min(
        (publicBudget ?? Infinity) + extra - used,
        size - Math.max(p.minSavingsBytes, (size * p.minSavingsPercent) / 100),
      )
      if (limit > used) {
        for (const q of [76, 79]) {
          const file = await candidate(width, 'jpeg', q)
          if (!file) continue
          if (
            file.bytes <= limit &&
            file.bytes >= used &&
            variants.every(
              (v) =>
                file.bytes - v.bytes >=
                Math.max(1024, (file.bytes * Math.max(10, p.minSavingsPercent)) / 100),
            )
          ) {
            full = file
            jpegQuality = q
            webpQuality = undefined
            if (extra && base.publicBudget !== undefined) base.publicBudget += extra
          }
          break
        }
      }
    }
    const denseWidth = threshold?.displayWidth
      ? 3 * threshold.displayWidth
      : (high ?? (wide ? 3 * wide : fluid ? widePhone * scale * 3 : undefined))
    if (smart && denseWidth && variants.some((v) => v.width >= denseWidth)) this.stats.highDprVariants++
    return {
      ...base,
      threshold,
      background: variants.length ? mobile : undefined,
      webpQuality: full ? webpQuality : undefined,
      jpegQuality,
      status: full || variants.length ? 'optimized' : 'no-benefit',
      full,
      variants,
      sizes: variants.length ? sizes : undefined,
      reserve: !!(variants.length && layout?.reserve),
    }
  }

  private async encode(
    input: () => Promise<Buffer>,
    key: string,
    width: number,
    original: number,
    format: Format,
    quality: number,
    lossless: boolean,
    strict: boolean,
    icc: Buffer | undefined,
    cropLeft: number | undefined,
    height: number,
    {
      effort,
      chroma444,
      verifyDisplay,
    }: {
      effort: number | undefined
      chroma444: boolean
      verifyDisplay: boolean
    },
    cost: (pixels: number) => number,
    open?: OpenImage,
  ): Promise<File | undefined> {
    const path = join(this.dir, key + '.' + (format === 'jpeg' ? 'jpg' : format))
    const skipped = join(this.dir, key + '.skip')
    // A cold or partially populated directory shouldn't pay three failed
    // filesystem reads per candidate. Hits still require the original checksum.
    const files = this.cache
      ? await (this.existing ??= readdir(this.dir).then(
          (names) => new Set(names),
          () => new Set<string>(),
        ))
      : undefined
    if (files?.has(key + '.' + (format === 'jpeg' ? 'jpg' : format))) {
      try {
        // Read the token and verify the payload independently. Never
        // admit a path based on a directory listing or metadata alone.
        const [valid, checksum] = await Promise.all([
          lstat(path).then(async (info) => {
            if (!info.isFile() || !info.size || info.size > maxBytes) return
            if (info.size > blockSize) return { size: info.size, hash: await this.checksum(path, info.size) }
            const data = await readSmall(path)
            if (data.length === info.size) return { size: info.size, hash: digest(data) }
          }),
          readToken(path + '.sha256'),
        ])
        if (valid && valid.hash === checksum) {
          this.stats.cached++
          return { path, bytes: valid.size, width, format }
        }
      } catch {
        // Rebuild missing or damaged cache entries, even with a stale skip file.
      }
    } else if (files?.has(key + '.skip') && (await readToken(skipped)) === digest('rejected:' + key)) {
      this.stats.cachedRejections++
      return
    }
    const reject = async () => {
      if (this.cache) {
        await mkdir(this.dir, { recursive: true })
        await replaceFile(skipped, digest('rejected:' + key))
      }
      return undefined
    }
    const outputPixels = width * (cropLeft === undefined ? Math.ceil((height * width) / original) : height)
    const sourcePixels = original * height
    return this.withSurfaces(
      sourcePixels + outputPixels * (icc ? 3 : 2),
      async () => {
        const sharp = await this.load()
        if (this.profile) {
          this.codec = sharp
          this.sampleMemory()
        }
        const data = await input()
        this.stats.encoded++
        const prepared = performance.now()
        const ref = open ? await open() : sharp(data, { limitInputPixels: maxPixels })
        if (cropLeft !== undefined) ref.extract({ left: cropLeft, top: 0, width, height })
        else if (width < original) ref.resize({ width, withoutEnlargement: true })
        // Reuse a bounded resize for both encoding and display validation.
        // A raw surface would lose a profile. Keep a lossless tagged reference
        // for those sources, and still verify unmanaged pixels independently.
        const reusable =
          format === 'webp' &&
          width < original &&
          cropLeft === undefined &&
          width * Math.ceil((height * width) / original) <= 1_000_000
        const taggedReference = () => ref.clone().keepIccProfile().png({ compressionLevel: 0 }).toBuffer()
        const tagged = reusable && icc ? await taggedReference() : undefined
        const resized =
          reusable && lossless && !icc
            ? await ref.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
            : undefined
        // Resizing can use premultiplication internally, but raw output is
        // straight alpha. Never unpremultiply partially transparent pixels twice.
        const enc = tagged
          ? sharp(tagged, { limitInputPixels: maxPixels })
          : resized
            ? sharp(resized.data, { raw: { ...resized.info, premultiplied: false } })
            : ref.clone()
        if (icc) enc.keepIccProfile()
        if (format === 'webp')
          enc.webp({ lossless, quality, smartSubsample: true, ...(effort === undefined ? {} : { effort }) })
        else if (format === 'png') enc.png({ compressionLevel: 9, adaptiveFiltering: true })
        else enc.jpeg({ quality, mozjpeg: true, ...(chroma444 ? { chromaSubsampling: '4:4:4' } : {}) })
        this.record('prepareMs', prepared)
        const encoding = performance.now()
        const result = await enc.toBuffer()
        this.record('encodeMs', encoding)
        if (result.length >= data.length) return reject()
        const validating = performance.now()
        try {
          // Keep the source profile byte-for-byte. A tagged reference must be
          // resized in the source color space before applying the display profile.
          if (icc) {
            const output = await sharp(result, { limitInputPixels: maxPixels }).metadata()
            if (!output.icc?.equals(icc)) return reject()
            const pixels = (input: Buffer) =>
              sharp(input, { limitInputPixels: maxPixels, ignoreIcc: true }).ensureAlpha().raw().toBuffer()
            const rawSource = sharp(data, { limitInputPixels: maxPixels, ignoreIcc: true })
            if (width < original) rawSource.resize({ width, withoutEnlargement: true })
            if (lossless) {
              const reference = () => rawSource.ensureAlpha().raw().toBuffer()
              const [left, right] =
                width <= 512 && height <= 512
                  ? await Promise.all([reference(), pixels(result)])
                  : [await reference(), await pixels(result)]
              if (!equalRgba(left, right, strict)) return reject()
            } else {
              const source = await rawSource.removeAlpha().raw().toBuffer()
              const decoded = await sharp(result, { limitInputPixels: maxPixels, ignoreIcc: true })
                .removeAlpha()
                .raw()
                .toBuffer()
              if (!similar(source, decoded, width)) return reject()
            }
          }
          const raw = (img: ReturnType<Sharp>) =>
            (lossless ? img.ensureAlpha() : img.removeAlpha()).raw().toBuffer()
          // Overlap only small, independent validation reads. Large surfaces
          // retain the serial memory bound and tagged references keep their ICC.
          const reference = async () => {
            if (resized) return resized.data
            if (!icc || width >= original) return raw(ref)
            return raw(sharp(tagged ?? (await taggedReference()), { limitInputPixels: maxPixels }))
          }
          const output = () => raw(sharp(result, { limitInputPixels: maxPixels }))
          const [a, b] =
            width <= 512 && height <= 512
              ? await Promise.all([reference(), output()])
              : [await reference(), await output()]
          if (
            !(lossless
              ? equalRgba(a, b, strict)
              : format === 'jpeg' && width === original
                ? clearPhoto(a, b, width)
                : similar(a, b, width))
          )
            return reject()
          // Compare a direct display-space resize too. Color conversion
          // before and after filtering need not round to the same values.
          if (verifyDisplay) {
            const target = await ref.clone().removeAlpha().raw().toBuffer()
            const display = lossless ? await sharp(result).removeAlpha().raw().toBuffer() : b
            if (!similar(target, display, width)) return reject()
          }
        } finally {
          this.record('validateMs', validating)
        }
        const writing = performance.now()
        await mkdir(this.dir, { recursive: true })
        await replaceFile(path, result)
        if (this.cache) await replaceFile(path + '.sha256', digest(result))
        this.record('writeMs', writing)
        return { path, bytes: result.length, width, format }
      },
      cost(outputPixels),
    )
  }
}
