export const pair = `const first=await fetch(import.meta.env.BASE_URL+'a.json')
const second=await fetch(import.meta.env.BASE_URL+'b.json')`
export async function startup(f, kind, reads = pair) {
  await f.put('public/a.json', '{"value":"A"}')
  await f.put('public/b.json', '{"value":"B"}')
  const entry = kind === 'react' ? 'main.tsx' : kind === 'vue' ? 'main.ts' : 'main.js'
  await f.put(
    'index.html',
    '<!doctype html><html><head><link rel="stylesheet" href="./delay.css"></head><body><div id="app"></div><script type="module" src="./' +
      entry +
      '"></script></body></html>',
  )
  await f.put('delay.css', 'body{color:#111}')
  const load = `async function start(){
 ${reads}
 return (await first.json()).value+(await second.json()).value
 }`
  if (kind === 'vue') {
    await f.put(
      entry,
      "import {createApp} from 'vue';import App from './App.vue';createApp(App).mount('#app')",
    )
    await f.put(
      'App.vue',
      `<script setup>
 import {onMounted,ref} from 'vue'
 const label=ref('')
 ${load}
 onMounted(()=>{start().then(x=>label.value=x)})
 </script><template><h1>{{label}}</h1></template>`,
    )
  } else if (kind === 'react') {
    await f.put(
      entry,
      `import {useState,useEffect} from 'react'
 import {createRoot} from 'react-dom/client'
 ${load}
 function App(){const [text,set]=useState(""); useEffect(()=>{start().then(set)},[]);return <h1>{text}</h1>}
 createRoot(document.getElementById('app')!).render(<App/>)`,
    )
  } else await f.put(entry, load + `;start().then(x=>document.querySelector('#app').textContent=x)`)
  return entry
}
