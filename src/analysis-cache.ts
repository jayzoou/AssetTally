import { hash } from 'node:crypto'
import { mkdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { replaceFile, readSmall } from './cache-files.js'

// Cache only bounded, content-derived facts. Never persist resolved paths,
// application modules, layout decisions or generated asset URLs.
export function fingerprint(input: string | Buffer) {
  return hash('sha256', input, 'hex')
}

const limit = 2 * 1024 * 1024
export class AnalysisCache {
  private entries = new Map<string, { json: string; size: number }>()
  private bytes = 0
  private loaded?: Promise<void>
  private pending = false
  hits = 0
  private persisted = false
  async hasIndex() {
    if (!this.enabled) return false
    await (this.loaded ??= this.load())
    return this.persisted
  }
  constructor(
    private dir: string,
    private enabled: boolean,
    private notify?: (key: string, value: unknown) => void,
  ) {}

  private insert(key: string, json: string) {
    const previous = this.entries.get(key)
    if (
      previous?.json === json ||
      Buffer.byteLength(json) > (key.startsWith('sheet:') ? 65536 : 8192) ||
      key.length > 512
    )
      return false
    const size = Buffer.byteLength(JSON.stringify([key, json])) + 1
    if (previous) {
      this.entries.delete(key)
      this.bytes -= previous.size
    }
    this.entries.set(key, { json, size })
    this.bytes += size
    while (this.entries.size > 1024 || this.bytes > limit - 128) {
      const [old, item] = this.entries.entries().next().value!
      this.entries.delete(old)
      this.bytes -= item.size
    }
    return true
  }

  private async load() {
    try {
      const file = join(this.dir, 'analysis-v1.json')
      const info = await lstat(file)
      if (!info.isFile() || info.size > limit) return
      const [checksum, data] = (await readSmall(file, 'utf8')).split('\n')
      if (!data || fingerprint(data) !== checksum) return
      const entries = JSON.parse(data)
      if (
        !Array.isArray(entries) ||
        entries.length > 1024 ||
        !entries.every(
          (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((x) => typeof x === 'string'),
        )
      )
        return
      // A worker can deliver updates before the first read finishes.
      // Replay those last, including when save() is the first reader.
      this.persisted = true
      const local = this.entries
      this.entries = new Map()
      this.bytes = 0
      for (const [k, v] of entries) this.insert(k, v)
      for (const [k, v] of local) this.insert(k, v.json)
    } catch {
      /* ignore missing, partial or obsolete indexes */
    }
  }
  async get<T>(key: string, accept?: (value: T) => boolean): Promise<T | undefined> {
    if (!this.enabled) return
    await (this.loaded ??= this.load())
    const json = this.entries.get(key)?.json
    if (!json) return
    try {
      const result = JSON.parse(json)
      if (accept && !accept(result)) return
      this.hits++
      return result
    } catch {
      return
    }
  }
  put(key: string, value: unknown) {
    if (!this.enabled || !this.insert(key, JSON.stringify(value))) return
    this.pending = true
    this.notify?.(key, value)
  }
  async save() {
    if (!this.pending) return
    await (this.loaded ??= this.load())
    this.pending = false
    try {
      const body = JSON.stringify(Array.from(this.entries, ([key, v]) => [key, v.json]))
      await mkdir(this.dir, { recursive: true })
      await replaceFile(join(this.dir, 'analysis-v1.json'), fingerprint(body) + '\n' + body)
    } catch (error) {
      this.pending = true
      throw error
    }
  }
}
