import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { realpath } from 'node:fs/promises'
import { fixture, dataFixture } from './fixtures.mjs'
import { nativeId, slash } from '../dist/transform.js'
import { installationKey } from '../dist/codec.js'

test('local Vite ids match filesystem keys without rewriting virtual ids or query values', async (t) => {
  const f = await fixture()
  t.after(f.clean)
  const file = await realpath(join(f.root, 'index.html'))
  const query = '?html-proxy&src=/assets/bg.css'
  assert.equal(nativeId(slash(file) + query), file + query)
  for (const id of ['\0virtual:assettally/urls/a', 'virtual:assettally/urls/b', 'https://example.org/a']) {
    assert.equal(nativeId(id), id)
  }
})

for (const kind of ['react', 'vue']) {
  test(
    kind + ' keeps portable component URLs and reuses cached variants with Vite-style paths',
    async (t) => {
      const f = await fixture(kind)
      t.after(f.clean)
      await dataFixture(f, kind, 'component')
      const config = {
        root: slash(f.root),
        publicDir: slash(join(f.root, 'public')),
        cacheDir: slash(join(f.root, 'build cache')),
      }
      const run = () => f.run({ images: {} }, config)
      const cold = await run()
      assert.equal(cold.dataImages.responsive, 2)
      const files = await f.files()
      for (const file of cold.optimizedFiles) {
        assert.ok(!file.path.includes('\\') && files.includes(file.path), file.path)
      }
      const warm = await run()
      assert.equal(warm.buildId, cold.buildId)
      assert.equal(warm.encoded, 0)
      if (process.platform === 'win32' && process.arch === 'x64') {
        assert.match(await installationKey(), /^[a-f0-9]{64}$/)
        assert.equal(warm.codecLoaded, false)
      }
    },
  )
}
