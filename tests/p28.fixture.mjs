import { fixture, markup } from './fixtures.mjs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

export async function gated(t) {
  const f = await fixture('vue')
  t.after(f.clean)
  await f.put(
    'index.html',
    markup + '<div id="app"></div><script type="module" src="/main.ts"></script></body></html>',
  )
  await mkdir(join(f.root, 'node_modules/vue-router'), { recursive: true })
  await f.put(
    'node_modules/vue-router/package.json',
    '{"type":"module","name":"vue-router","main":"index.js"}',
  )
  await f.put('node_modules/vue-router/index.js', 'export const createRouter=x=>x, createWebHistory=x=>x')
  const entry = `import {createApp} from 'vue'
import {createRouter,createWebHistory} from 'vue-router'
import Home from './Home.vue'
const router=createRouter({history:createWebHistory(import.meta.env.BASE_URL),routes:[{path:'/',component:Home}]})
if(location.pathname===router.history)setTimeout(()=>createApp(router.routes[0].component).mount('#app'),220)`
  await f.put('main.ts', entry)
  await f.put(
    'Home.vue',
    `<template><HeroSection/></template><script setup>import HeroSection from './HeroSection.vue'</script>`,
  )
  const hero = `<template><Frame logo="/hero.png" /></template><script setup>import Frame from './Frame.vue'</script>`
  await f.put('HeroSection.vue', hero)
  await f.put(
    'Frame.vue',
    `<template><Photo :src="logo"/></template><script setup>
 import Photo from './Photo.vue'
 const props=defineProps({logo:String})</script>`,
  )
  const leaf = `<template><img :src="src" v-show="ready" @load="ready=true"></template><script setup>
 import {ref} from 'vue'
 const props=defineProps({src:String})
 const ready=ref(false)</script>`
  await f.put('Photo.vue', leaf)
  const make = (w) =>
    sharp({ create: { width: w, height: w, channels: 3, background: '#7878df' } })
      .png({ compressionLevel: 0 })
      .toBuffer()
  await f.put('public/hero.png', await make(384))
  const run = (images = {}, options = {}) =>
    f.run({ images: { minBytes: 0, ...images }, ...options }, { base: '/app/' })
  const js = async () =>
    (
      await Promise.all((await f.files()).filter((k) => k.endsWith('.js')).map((k) => f.read('dist/' + k)))
    ).join('')
  return { f, run, entry, leaf, hero, make, js }
}
