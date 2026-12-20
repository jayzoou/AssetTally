import { entryStyle, styleSample } from './p20.fixture.mjs'

export async function smallEntry(f, kind) {
  const file = await entryStyle(f, kind)
  await f.put(file, "import './delay.css'\n" + (await f.read(file)))
  await f.put(
    'index.html',
    (await f.read('index.html')).replace('<link rel="stylesheet" href="./delay.css">', ''),
  )
  await f.put('delay.css', styleSample(220))
  return file
}
