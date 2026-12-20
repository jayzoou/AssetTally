import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { markup } from './fixtures.mjs'

// The same JSON is fetched by the consumer in every framework.
export async function runtimeFixture(f, kind) {
  await mkdir(join(f.root, 'public/data'), { recursive: true })
  await f.put('bg.css', '')
  await f.put('public/data/root.json', JSON.stringify({ jsonPath: '/data/list.json' }))
  await f.put(
    'public/data/list.json',
    JSON.stringify({ items: [{ image: 'hero.png' }], jsonPath: '/data/root.json' }),
  )
  const loader = `const load=async()=>{
    const root=await (await fetch(import.meta.env.BASE_URL+'data/root.json')).json()
    const data=await (await fetch(import.meta.env.BASE_URL+root.jsonPath.slice(1))).json()
    return data.items
  }`
  const base = `const resolveUrl=(src)=>import.meta.env.BASE_URL+src`
  if (kind === 'html') {
    await f.put(
      'index.html',
      markup + '<main id="app"></main><script type="module" src="./main.js"></script></body></html>',
    )
    await f.put(
      'main.js',
      `${loader}
    ${base}
    load().then(([row])=>{
      const photo=document.createElement("img")
      photo.src=resolveUrl(row.image)
      document.getElementById("app").appendChild(photo)
    })`,
    )
  } else if (kind === 'react') {
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
    ${loader}
    ${base}
    function Photo({src}){const resolved=resolveUrl(src);return <img src={resolved} alt="test"/>}
    load().then(([row])=>createRoot(document.getElementById('app')).render(<><img hidden src={resolveUrl(row.image)}/><Photo src={row.image}/></>))`,
    )
  } else {
    await f.put(
      'App.vue',
      `<script setup>
      import {ref} from 'vue'
      ${loader}
      ${base}
      const rows=ref([])
      load().then(data=>rows.value=data)
    </script><template><img v-for="row in rows" :key="row.image" :src="resolveUrl(row.image)" alt="test"></template>`,
    )
  }
  return kind === 'html' ? 'main.js' : kind === 'react' ? 'main.tsx' : 'App.vue'
}
