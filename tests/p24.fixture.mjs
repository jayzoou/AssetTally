import { createHash } from 'node:crypto'
import { smallEntry } from './p22.fixture.mjs'
export async function lateEntry(f, kind) {
  const entry = await smallEntry(f, kind)
  const source = await f.read(entry)
  await f.put(entry, source + '\nglobalThis.__assetTallyTest="' + 'm'.repeat(400000) + '"')
  const viewport = '<meta name="viewport" content="width=device-width">'
  const meta =
    '<meta name="description" content="' +
    Array.from({ length: 60 }, (_, i) => createHash('sha256').update(String(i)).digest('hex')).join('') +
    '">'
  const html = (await f.read('index.html')).replace('<head>', '<head>' + viewport + meta)
  await f.put('index.html', html)
  return { entry, source, html, viewport, meta }
}
