import { lstat, readFile, realpath } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { crc32, deflate, inflate } from 'node:zlib'
import { inside, slash, type Context } from './transform.js'

const unpack = promisify(inflate)
const pack = promisify(deflate)
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
// Preserve all metadata byte-for-byte. Never invalidate embedded content
// credentials, animations or unknown private chunks by rewriting their IDAT.
const allowed = new Set([
  'IHDR',
  'sRGB',
  'iCCP',
  'cHRM',
  'gAMA',
  'pHYs',
  'eXIf',
  'tEXt',
  'iTXt',
  'zTXt',
  'tIME',
  'IDAT',
  'IEND',
])

export async function repack(data: Buffer) {
  if (data.length > 524288 || !data.subarray(0, 8).equals(signature)) return
  let start = 0,
    end = 0,
    length = 0,
    stride = 0,
    finished = false
  const chunks: Buffer[] = []
  for (let pos = 8, count = 0; pos < data.length; count++) {
    if (count >= 128 || pos + 12 > data.length) return
    const size = data.readUInt32BE(pos)
    const next = pos + size + 12
    const tag = data.toString('latin1', pos + 4, pos + 8)
    if (
      next > data.length ||
      !allowed.has(tag) ||
      crc32(data.subarray(pos + 4, next - 4)) !== data.readUInt32BE(next - 4)
    )
      return
    if (pos === 8) {
      if (tag !== 'IHDR' || size !== 13) return
      const width = data.readUInt32BE(16),
        height = data.readUInt32BE(20)
      if (
        !width ||
        !height ||
        width * height > 512 * 512 ||
        data[24] !== 8 ||
        ![2, 6].includes(data[25]) ||
        data[26] ||
        data[27] ||
        data[28]
      )
        return
      stride = 1 + width * (data[25] === 2 ? 3 : 4)
      length = stride * height
    } else if (tag === 'IHDR') return
    if (tag === 'IDAT') {
      if (end && pos !== end) return
      start ||= pos
      end = next
      chunks.push(data.subarray(pos + 8, next - 4))
    }
    if (tag === 'IEND') {
      if (next !== data.length || size) return
      finished = true
    }
    pos = next
  }
  if (!finished || !start) return
  const source = await unpack(Buffer.concat(chunks), { maxOutputLength: length })
  if (source.length !== length) return
  for (let i = 0; i < length; i += stride) if (source[i] > 4) return
  const body = await pack(source, { level: 6 })
  if (end - start - body.length - 12 < Math.max(1024, data.length * 0.03)) return
  if (!(await unpack(body, { maxOutputLength: length })).equals(source)) return
  const block = Buffer.alloc(body.length + 12)
  block.writeUInt32BE(body.length)
  block.write('IDAT', 4)
  body.copy(block, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
  return Buffer.concat([data.subarray(0, start), block, data.subarray(end)])
}

export type Copy = { file: string; before: number; source: Buffer }
export async function prepareCopies(ctx: Context, dir: string) {
  const { root, publicDir } = ctx.config
  const out = resolve(root, dir)
  if (
    !inside(root, publicDir) ||
    !inside(root, out) ||
    inside(publicDir, out) ||
    inside(out, publicDir) ||
    ctx.protectedFiles.has('*')
  )
    return []
  const keep = new Set<string>()
  const targets = new Map<string, number>()
  for (const row of ctx.rows) {
    if (!row.asset || !row.public || !/\.png$/i.test(row.asset)) continue
    const path = resolve(root, row.asset)
    if (
      row.status !== 'optimized' ||
      row.ignore ||
      row.dataSource === 'runtime' ||
      !row.methods?.includes('compress')
    )
      keep.add(path)
    else if (
      row.originalBytes &&
      row.originalBytes >= 16384 &&
      row.originalBytes <= 524288 &&
      row.dimensions &&
      row.dimensions[0] * row.dimensions[1] <= 512 * 512
    )
      targets.set(path, row.originalBytes)
  }
  // Deterministic bounds even for large galleries. Keep libuv capacity
  // available for the framework and never traverse the public directory.
  const files = [...targets.keys()]
    .filter(
      (p) => inside(publicDir, p) && !keep.has(p) && !ctx.keepPublic?.has(p) && !ctx.protectedFiles.has(p),
    )
    .sort()
    .slice(0, 32)
  const result: Copy[] = []
  for (let i = 0; i < files.length; i += 2) {
    const pair = await Promise.all(
      files
        .slice(i, i + 2)
        .map(async (path) => {
          const file = slash(relative(publicDir, path))
          if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(file)) return
          const copy = resolve(out, file)
          const info = await lstat(copy)
          if (
            !info.isFile() ||
            info.nlink !== 1 ||
            info.size !== targets.get(path) ||
            (await realpath(copy)) !== copy ||
            (await realpath(path)) !== path
          )
            return
          const original = await readFile(path)
          if (!(await readFile(copy)).equals(original)) return
          const source = await ctx.encoder.publicPng(original, repack)
          if (source) return { file, before: original.length, source }
        })
        .map((p) => p.catch(() => undefined)),
    )
    for (const value of pair) if (value) result.push(value)
  }
  return result
}
