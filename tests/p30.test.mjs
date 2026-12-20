import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { lstat, mkdir, readFile, readdir, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { Encoder } from '../dist/images.js'
import { installationKey } from '../dist/codec.js'
import { configure } from '../dist/config.js'
import { AnalysisCache, fingerprint } from '../dist/analysis-cache.js'
import { fileDigest, blockSize, hour, replaceFile, sweep, readToken } from '../dist/cache-files.js'
import { fixture, sizes } from './fixtures.mjs'

const policy = (images = sizes) =>
  configure({ images }).decide({
    asset: 'public/hero.png',
    public: true,
    kind: 'img',
    importer: 'index.html',
  }).p

test('worker uses its own ESM entry even under node --input-type and loads the actual Sharp binary', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const script = `
  import {createLane} from './dist/image-lane.js'
  import {Encoder} from './dist/images.js'
  import assert from 'node:assert/strict'
  const dir=process.env.WORKER_DIR
  const owner=new Encoder(dir,true)
  const lane=createLane(owner,dir,true)
  try {
    const result=await lane.run([${JSON.stringify(join(f.root, 'public/hero.png'))},${JSON.stringify(policy())}])
    assert.equal(result?.width,960)
    assert.ok(owner.stats.imageWorker&&owner.stats.codecLoaded&&owner.stats.encoded>0)
    await owner.analysis.save()
  } finally {await lane.close()}`
  const cases = [['--input-type=module'], ['--input-type', 'module'], ['--max-old-space-size=512']]
  for (const [i, args] of cases.entries()) {
    const dir = join(f.root, 'worker space #' + i)
    const child = spawnSync(process.execPath, args, {
      input: script,
      env: { ...process.env, WORKER_DIR: dir },
      encoding: 'utf8',
      timeout: 30000,
    })
    assert.equal(child.status, 0, child.stderr || String(child.error))
    const warm = new Encoder(dir, true)
    await warm.optimize(join(f.root, 'public/hero.png'), policy())
    assert.equal(warm.stats.encoded, 0)
    if (await installationKey()) assert.equal(warm.stats.codecLoaded, false)
  }
})

test('a late analysis read merges worker updates and save without get preserves earlier entries', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const first = new AnalysisCache(f.root, true)
  first.put('old', 12)
  first.put('unchanged', true)
  await first.save()
  const owner = new AnalysisCache(f.root, true)
  const loading = owner.get('old')
  owner.put('old', 13)
  owner.put('worker', 14)
  assert.equal(await loading, 13)
  await owner.save()
  const other = new AnalysisCache(f.root, true)
  other.put('new', 15)
  await other.save()
  const file = join(f.root, 'analysis-v1.json')
  const stamp = await stat(file, { bigint: true })
  await other.save()
  assert.equal((await stat(file, { bigint: true })).ino, stamp.ino)
  const result = new AnalysisCache(f.root, true)
  assert.deepEqual(await Promise.all(['old', 'unchanged', 'worker', 'new'].map((k) => result.get(k))), [
    13,
    true,
    14,
    15,
  ])
})

test('analysis stays under both limits before save including escaped unicode, and failed writes clean up', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const a = new AnalysisCache(f.root, true)
  for (let i = 0; i < 1200; i++) a.put(String(i), i)
  assert.equal(a.entries.size, 1024)
  for (let i = 0; i < 600; i++) a.put(String(i), '字"'.repeat(1450))
  assert.ok(a.bytes <= 2 * 1024 * 1024 && a.entries.size < 400)
  await a.save()
  assert.ok((await stat(join(f.root, 'analysis-v1.json'))).size <= 2 * 1024 * 1024)
  assert.equal(await new AnalysisCache(f.root, true).get('599'), '字"'.repeat(1450))
  await assert.rejects(replaceFile(join(f.root, 'public'), 'bad'))
  assert.deepEqual(
    (await readdir(f.root)).filter((x) => x.startsWith('public.')),
    [],
  )
})

test('large cache hits stream one fingerprint per file across layouts and detect same-size changes', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = join(f.root, 'public/hero.png'),
    dir = join(f.root, 'cache')
  const data = await readFile(file)
  assert.ok(data.length > blockSize)
  assert.equal(await fileDigest(file, data.length), fingerprint(data))
  for (const n of [-1, 1]) await assert.rejects(fileDigest(file, data.length + n), /changed/)
  const cold = new Encoder(dir, true)
  const first = await cold.optimize(file, policy())
  assert.ok(first.variants.length)
  await cold.trimCache()
  const warm = new Encoder(dir, true)
  const [hit] = await Promise.all([
    warm.optimize(file, policy()),
    warm.optimize(file, policy({ ...sizes, sizes: '200px' })),
  ])
  assert.deepEqual(hit, first)
  assert.equal(warm.stats.encoded, 0)
  assert.equal(warm.stats.streamedSources, 1)
  if (await installationKey()) assert.equal(warm.stats.codecLoaded, false)
  const changed = await readFile(join(f.root, 'source.png'))
  assert.equal(changed.length, data.length)
  await writeFile(file, changed)
  const next = await warm.optimize(file, policy())
  assert.notEqual(next.variants[0].path, first.variants[0].path)
  assert.ok(warm.stats.encoded > 0)
})

test('a changed source between a streamed fingerprint and an encoding miss cannot poison the cache', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'cache'),
    file = join(f.root, 'public/hero.png')
  const cold = new Encoder(dir, true)
  await cold.optimize(file, policy())
  await cold.trimCache()
  const warm = new Encoder(dir, true)
  const checksum = warm.checksum.bind(warm)
  t.mock.method(warm, 'checksum', async (...args) => {
    const hash = await checksum(...args)
    if (args[0] === file) await writeFile(file, await readFile(join(f.root, 'source.png')))
    return hash
  })
  await assert.rejects(warm.optimize(file, policy({ ...sizes, widths: [144] })), /changed/)
  assert.equal(warm.stats.encoded, 0)
})

test('all-hit builds collect expired orphans once, keep active entries, fresh writes and unrelated files', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'cache'),
    file = join(f.root, 'public/hero.png')
  const cold = new Encoder(dir, true)
  const first = await cold.optimize(file, policy())
  cold.analysis.put('last-sweep', Date.now() - 2 * hour)
  await cold.analysis.save()
  const active = first.variants[0].path
  const old = new Date(Date.now() - 31 * 24 * hour)
  await utimes(active, old, old)
  const garbage = [
    'a'.repeat(64) + '.webp',
    'a'.repeat(64) + '.webp.sha256',
    'b'.repeat(64) + '.skip',
    'c'.repeat(64) + '.jpg.sha256',
    'analysis-v1.json.' + randomUUID(),
  ]
  for (const n of [...garbage, 'keep.png', 'notes.' + randomUUID()]) {
    const path = join(dir, n)
    await writeFile(path, 'old')
    await utimes(path, old, old)
  }
  const recent = join(dir, 'd'.repeat(64) + '.skip')
  await writeFile(recent, 'new')
  const warm = new Encoder(dir, true)
  assert.deepEqual(await warm.optimize(file, policy()), first)
  assert.equal(warm.stats.encoded, 0)
  await warm.trimCache()
  for (const name of garbage) await assert.rejects(stat(join(dir, name)), { code: 'ENOENT' })
  assert.ok((await stat(active)).isFile())
  assert.equal(await readFile(join(dir, 'keep.png'), 'utf8'), 'old')
  await utimes(recent, old, old)
  const other = new Encoder(dir, true)
  await other.optimize(file, policy())
  await other.trimCache()
  assert.equal(await readFile(recent, 'utf8'), 'new')
})

test('soft byte budget evicts the oldest inactive file and ignores large tokens, directories and links', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const dir = join(f.root, 'cache')
  await mkdir(dir)
  const large = join(dir, 'e'.repeat(64) + '.png')
  const recent = join(dir, 'f'.repeat(64) + '.png')
  const old = new Date(Date.now() - 2 * hour)
  await writeFile(large, 'cache')
  await truncate(large, 256 * 1024 * 1024)
  await utimes(large, old, old)
  assert.equal(await readToken(large), undefined)
  await writeFile(recent, 'recent')
  const folder = join(dir, '1'.repeat(64) + '.skip')
  await mkdir(folder)
  const link = join(dir, '2'.repeat(64) + '.webp')
  if (process.platform !== 'win32') await symlink(recent, link)
  await sweep(dir, new Set(), Date.now())
  await assert.rejects(stat(large), { code: 'ENOENT' })
  assert.ok((await stat(folder)).isDirectory())
  if (process.platform !== 'win32') assert.ok((await lstat(link)).isSymbolicLink())
  assert.equal(await readFile(recent, 'utf8'), 'recent')
})
