// Wall time, including awaits. Keep constant state even on large module graphs.
type Stage =
  | 'preflight'
  | 'entryStyles'
  | 'route'
  | 'graph'
  | 'transform'
  | 'html'
  | 'imageRequests'
  | 'sass'
  | 'layoutSass'
  | 'runtimeCatalog'
  | 'runtimeLayouts'
  | 'runtimeSass'
  | 'bundle'
  | 'publicCopies'
  | 'cacheRead'
type Phase = 'setup' | 'modules' | 'drain' | 'render' | 'bundle' | 'output' | 'report'

class Meter {
  calls = 0
  active = 0
  peak = 0
  private last = 0
  sum = 0
  busy = 0
  overlap = 0
  advance(now: number) {
    const delta = now - this.last
    if (this.active > 0) this.busy += delta
    if (this.active > 1) this.overlap += delta
    this.sum += delta * this.active
    this.last = now
  }
  begin(now: number) {
    this.advance(now)
    this.active++
    this.peak = Math.max(this.peak, this.active)
    this.calls++
  }
  end(now: number) {
    this.advance(now)
    this.active--
  }
  result() {
    return { calls: this.calls, peak: this.peak, totalMs: this.sum, wallMs: this.busy }
  }
}

export class BuildClock {
  private stages = new Map<Stage, Meter>()
  private all = new Meter()
  private phases: Partial<Record<Phase, number>> = {}
  private phase: Phase = 'setup'
  private last: number
  private cursor: number
  private attribution: Partial<Record<Phase, Record<string, number>>> = {}
  // Disjoint wall windows, including awaits. A nested catalog or image
  // request takes precedence over its enclosing graph/transform hook.
  // Simultaneous specific activities share a single overlap bucket.
  private charge(now: number) {
    const delta = now - this.cursor
    this.cursor = now
    if (!delta) return
    const row = (this.attribution[this.phase] ??= {})
    let key = 'untracked'
    if (this.all.active) {
      const busy = (name: Stage) => !!this.stages.get(name)?.active
      const labels = []
      if (busy('imageRequests')) labels.push('images')
      if (busy('runtimeCatalog')) labels.push('catalog')
      if (busy('sass') || busy('layoutSass') || busy('runtimeSass')) labels.push('sass')
      else if (busy('runtimeLayouts')) labels.push('layout')
      if (busy('cacheRead')) labels.push('cache')
      key = labels.length > 1 ? 'concurrent' : (labels[0] ?? 'otherTracked')
    }
    row[key] = (row[key] ?? 0) + delta
  }
  constructor(
    private start: number,
    private now = () => performance.now(),
  ) {
    this.cursor = this.last = start
  }
  next(phase: Phase) {
    const now = this.now()
    this.charge(now)
    this.phases[this.phase] = (this.phases[this.phase] ?? 0) + now - this.last
    this.last = now
    this.phase = phase
  }
  enter(name: Stage) {
    const meter = this.stages.get(name) ?? new Meter()
    this.stages.set(name, meter)
    const start = this.now()
    this.charge(start)
    meter.begin(start)
    this.all.begin(start)
    let done = false
    return () => {
      if (done) return
      done = true
      const now = this.now()
      this.charge(now)
      meter.end(now)
      this.all.end(now)
    }
  }
  wrap<T, A extends unknown[], R>(stage: Stage, fn: (this: T, ...args: A) => Promise<R>) {
    const clock = this
    return async function (this: T, ...args: A) {
      const end = clock.enter(stage)
      try {
        return await fn.apply(this, args)
      } finally {
        end()
      }
    }
  }
  snapshot() {
    this.next(this.phase)
    this.all.advance(this.last)
    for (const meter of this.stages.values()) meter.advance(this.last)
    const stages = Object.fromEntries(Array.from(this.stages, ([key, value]) => [key, value.result()]))
    return {
      elapsedMs: this.last - this.start,
      phases: { ...this.phases },
      attribution: structuredClone(this.attribution),
      stages,
      trackedWallMs: this.all.busy,
      overlappingMs: this.all.overlap,
      pending: this.all.active,
    }
  }
}

// Standalone verification must not pull Vite's types into consumers.
export type HydrationSource = 'sidepages' | 'ssr-or-prerender' | 'hydration-entry'
export type BuildSummary = {
  staticApplied?: number
  hydrationSource?: HydrationSource
  elapsedMs: number
  totalBytes: number
  encoded: number
  cached: number
  optimized: number
  timings?: ReturnType<BuildClock['snapshot']>
}
