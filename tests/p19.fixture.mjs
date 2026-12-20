import { startup } from './p18.fixture.mjs'
export const rows = Array.from('ABCDE', (letter) => ({ jsonPath: '/part-' + letter + '.json' }))
export const loop = `const list=await (await fetch('/list.json')).json()
for(const item of list.parts){
 item.data=await (await fetch(item.jsonPath)).json()
}`
export async function manifest(f, kind) {
  const entry = await startup(f, kind, loop)
  for (const { jsonPath } of rows) await f.put('public' + jsonPath, JSON.stringify({ value: jsonPath[6] }))
  await f.put('public/list.json', JSON.stringify({ parts: rows }))
  const id = kind === 'vue' ? 'App.vue' : entry
  await f.put(
    id,
    (await f.read(id)).replace(
      'return (await first.json()).value+(await second.json()).value',
      "return list.parts.map(item=>item.data.value).join('')",
    ),
  )
  return id
}
