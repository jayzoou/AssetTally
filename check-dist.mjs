// tsc emits changed modules but never removes outputs for deleted sources.
// Refuse stale files at pack time without deleting anything from a checkout.
import { readdir } from 'node:fs/promises'

const expected = new Set(['visitors.LICENSE.md'])
for (const file of await readdir('src', { withFileTypes: true })) {
  if (!file.isFile() || !file.name.endsWith('.ts') || file.name.endsWith('.d.ts')) continue
  const stem = file.name.slice(0, -3)
  expected.add(stem + '.js')
  expected.add(stem + '.d.ts')
}
for (const file of await readdir('dist', { withFileTypes: true })) {
  // Other extensions are excluded by the package.json allowlist.
  if (!file.name.endsWith('.js') && !file.name.endsWith('.d.ts') && file.name !== 'visitors.LICENSE.md')
    continue
  if (!file.isFile() || !expected.delete(file.name))
    throw Error('Unexpected dist entry. Inspect before packing: ' + file.name)
}
if (expected.size) throw Error('Missing build output: ' + [...expected].join(', '))
