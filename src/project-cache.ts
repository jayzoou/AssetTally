import { fingerprint, type AnalysisCache } from './analysis-cache.js'
import type { Site } from './sources.js'
import type { RecordLine } from './transform.js'

// One slot per project, module and pass. Look up only IDs discovered
// during this build. Never resolve a path or emit code from a record.
type Pass = 'direct' | 'root' | 'native' | 'graph'
type Entry<T> = { digest: string; facts: T }
export class ProjectCache {
  readonly stats = {
    checked: 0,
    changed: 0,
    preflightHits: 0,
    graphHits: 0,
    parentSkips: 0,
    slotHits: 0,
    nativeHits: 0,
    skippedSites: 0,
  }
  private prefix: string
  // Direct preflight already retains these bounded strings. Share a
  // digest only for the same file and exact live contents in this build.
  private inputs = new Map<string, { code: string; digest: string }>()
  constructor(
    private analysis: AnalysisCache,
    root: string,
    mode: string,
  ) {
    this.prefix = fingerprint(JSON.stringify(['project-v1', root, mode]))
  }

  async module<T>(pass: Pass, id: string, code: string, mode = '') {
    const key = fingerprint(this.prefix + '\0' + pass + '\0' + mode + '\0' + id)
    const input = pass === 'native' ? this.inputs.get(id) : undefined
    const digest = input?.code === code ? input.digest : fingerprint(code)
    if (pass === 'direct' || pass === 'root') this.inputs.set(id, { code, digest })
    this.stats.checked++
    const prior = await this.analysis.get<Entry<T>>(key, (entry) => {
      if (entry?.digest === digest) return true
      this.stats.changed++
      return false
    })
    return {
      facts: prior?.facts,
      save: (facts: T) => this.analysis.put(key, { digest, facts }),
    }
  }

  async native(id: string, code: string, light: boolean) {
    const record = await this.module<number[]>('native', id, code, light ? 'light' : 'full')
    const facts = record.facts
    return {
      replay: (rows: RecordLine[], importer: string) => {
        if (
          !Array.isArray(facts) ||
          facts.length > 128 ||
          !facts.every((n) => Number.isSafeInteger(n) && n !== 0 && Math.abs(n) <= code.length)
        )
          return false
        let line = 1,
          cursor = 0
        for (const n of facts) {
          const offset = Math.abs(n) - 1
          if (offset < cursor) {
            cursor = 0
            line = 1
          }
          for (; cursor < offset; cursor++) if (code.charCodeAt(cursor) === 10) line++
          rows.push({
            importer,
            line,
            column: offset - code.lastIndexOf('\n', offset - 1),
            status: 'unsupported',
            kind: 'img',
            reason:
              n < 0
                ? 'unresolved, external or unsupported source'
                : 'dynamic, protected or author-managed reference',
          })
        }
        this.stats.nativeHits++
        this.stats.skippedSites += facts.length
        return true
      },
      save: (sites: Site[]) => {
        // A real local binding, import, marker or collection is always
        // re-resolved, even if no eligible file existed last time.
        if (sites.length > 128) return
        const positions: number[] = []
        for (const site of sites) {
          const sources = site.attrs.filter((a) => a.name === 'src')
          const src = sources[0]
          if (
            site.forward ||
            site.protected ||
            sources.length !== 1 ||
            src.data ||
            src.imported ||
            src.symbol ||
            site.attrs.some((a) =>
              /^(?:no-assetta|srcset$|sizes$|data-src|usemap$|integrity$|crossorigin$)/i.test(a.name),
            )
          )
            return
          if (src.dynamic && !src.value) positions.push(src.start + 1)
          else if (site.syntax === 'vue' && /^https?:\/\//i.test(src.value ?? ''))
            positions.push(-1 - src.start)
          else return
        }
        record.save(positions)
      },
    }
  }
}
