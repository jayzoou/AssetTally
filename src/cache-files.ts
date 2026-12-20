import { readFile as read } from 'node:fs'
import { promisify } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { open, lstat, readdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'

// One completion promise per small file. Avoid a chain of FileHandle
// promises for every open, read and close in the bounded scan batches.
export const readSmall = promisify(read)
export const blockSize = 512 * 1024

// Each concurrent reader owns its buffer. Sequential report reads can
// reuse the same allocation even when the site contains many large files.
export async function fileDigest(path: string, size: number, buffer: Buffer = Buffer.allocUnsafe(blockSize)) {
  const file = await open(path, 'r')
  try {
    const hash = createHash('sha256')
    let remaining = size
    while (remaining > 0) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, remaining))
      if (!bytesRead) throw Error('File changed during build')
      hash.update(buffer.subarray(0, bytesRead))
      remaining -= bytesRead
    }
    if ((await file.read(buffer, 0, 1)).bytesRead) throw Error('File changed during build')
    return hash.digest('hex')
  } finally {
    await file.close()
  }
}

export async function readToken(path: string) {
  try {
    const info = await lstat(path)
    if (info.isFile() && info.size === 64) return await readSmall(path, 'utf8')
  } catch {
    // Missing and invalid sidecars are cache misses.
  }
}

export async function replaceFile(path: string, contents: string | Buffer) {
  const tmp = path + '.' + randomUUID()
  const out = await open(tmp, 'wx')
  try {
    try {
      await out.writeFile(contents)
    } finally {
      await out.close()
    }
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
}

const payload = /^[a-f0-9]{64}\.(?:png|webp|jpg|skip)$/
const temporary =
  /^(?:analysis-v1\.json|[a-f0-9]{64}\.(?:png|webp|jpg|skip)(?:\.sha256)?)\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export const hour = 3600000
const budget = 256 * 1024 * 1024

// No recursive deletes. Only remove recognized regular files, never a
// symlink or a directory. Recent and in-use entries can exceed the budget.
export async function sweep(dir: string, active: ReadonlySet<string>, now: number) {
  const names = await readdir(dir)
  const all = new Set(names)
  const entries = []
  let total = 0
  const namesToCheck = names.filter(
    (name) =>
      payload.test(name) ||
      temporary.test(name) ||
      (name.endsWith('.sha256') && payload.test(name.slice(0, -7)) && !all.has(name.slice(0, -7))),
  )
  for (let i = 0; i < namesToCheck.length; i += 16) {
    const batch = namesToCheck.slice(i, i + 16)
    const infos = await Promise.all(batch.map((name) => lstat(join(dir, name)).catch(() => undefined)))
    for (const [j, name] of batch.entries()) {
      const info = infos[j]
      if (!info?.isFile()) continue
      const size = Math.max(4096, info.size) + (all.has(name + '.sha256') ? 4096 : 0)
      total += size
      if (now - info.mtimeMs < hour || active.has(name.slice(0, 64))) continue
      entries.push({ name, size, mtime: info.mtimeMs })
    }
  }
  for (const { name, size, mtime } of entries.sort((a, b) => a.mtime - b.mtime)) {
    const path = join(dir, name)
    const artifact = payload.test(name)
    if (artifact && total <= budget && now - mtime < 30 * 24 * hour) continue
    const current = await lstat(path).catch(() => undefined)
    if (!current?.isFile() || current.mtimeMs !== mtime) continue
    if (!artifact && name.endsWith('.sha256') && (await lstat(path.slice(0, -7)).catch(() => undefined)))
      continue
    try {
      await unlink(path)
    } catch {
      continue
    }
    total -= size
    if (artifact && all.has(name + '.sha256')) {
      const side = await lstat(path + '.sha256').catch(() => undefined)
      if (side?.isFile() && now - side.mtimeMs >= hour) await unlink(path + '.sha256').catch(() => undefined)
    }
  }
}
