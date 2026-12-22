import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, symlink } from 'node:fs/promises'
import { fixture, markup } from './fixtures.mjs'
import { verify } from '../dist/verify.js'

if (
  process.platform !== 'win32' &&
  ['chromium', 'all'].includes(process.env.ASSETTALLY_BROWSER ?? 'chromium')
)
  test('verification replaces linked files without writing through them into a deployed page', async (t) => {
    const f = await fixture()
    t.after(f.clean)
    await f.put('public/index.html', markup)
    await f.put('public/existing.txt', 'preserve')
    await mkdir(join(f.root, 'reports'))
    for (const name of ['verify.json', 'viewport-0.png', 'report.html'])
      await symlink(join(f.root, 'public/existing.txt'), join(f.root, 'reports', name))
    const result = await verify(
      join(f.root, 'public'),
      { viewports: [{ width: 640, height: 480 }] },
      join(f.root, 'reports'),
    )
    assert.equal(result.status, 'passed')
    assert.deepEqual(result.scope, { interactions: 'untested', budgets: [] })
    assert.match(
      await f.read('reports/report.html'),
      /Load checks and configured budgets passed[\s\S]+Interactions not tested/,
    )
    assert.equal(await f.read('public/existing.txt'), 'preserve')
    assert.match(await f.read('reports/report.html'), /data:image\/png;base64,/)
    assert.equal(JSON.parse(await f.read('reports/verify.json')).status, 'passed')
  })
