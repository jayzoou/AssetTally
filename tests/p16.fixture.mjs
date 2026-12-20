import sharp from 'sharp'
import { join } from 'node:path'
export const base =
  '.app-loader{position:fixed;z-index:5;width:100vw;height:125vh;height:125svh;left:0;top:-12.5vh;top:-12.5svh;background:teal;transition:opacity 0.3s ease-in}'
export const exit = '{top:-125vh;transition:1.2s top cubic-bezier(0.68,-0.55,0.265,1.55)}'
export const overlay = base + '.app-loader.app-loader-exit' + exit
export const sfc = `<script setup>import {ref} from 'vue'
const out=ref(false)
</script>
<template><div class="app-loader" :class="{'app-loader-exit':out}">
<img src="logo.png" @load="out=true" alt="mark">
</div></template>
<style scoped>${base}.app-loader-exit${exit}</style>`

export async function setupLoader(f) {
  await sharp({ create: { width: 64, height: 32, channels: 3, background: 'green' } })
    .png()
    .toFile(join(f.root, 'public/logo.png'))
  await f.put(
    'ImageView.vue',
    '<script setup>defineProps({src:String})</script><template><img :src="src"></template>',
  )
  await f.put(
    'App.vue',
    sfc
      .replace('const out=', "import ImageView from './ImageView.vue'\nconst out=")
      .replace('<img ', '<ImageView ')
      .replace('alt="mark">', 'alt="mark"/>'),
  )
  await f.put(
    'index.html',
    '<!doctype html><html><head><title>Example</title></head><body><div id="app"></div><script type="module" src="./main.ts"></script></body></html>',
  )
}

export async function setupPortraits(f) {
  for (const color of ['blue', 'red'])
    await sharp({ create: { width: 500, height: 500, channels: 3, background: color } })
      .png({ compressionLevel: 0 })
      .toFile(join(f.root, color + '.png'))
  await f.put(
    'bg.css',
    `header.masthead{background:url(./source.png) no-repeat center center;background-size:cover;min-height:50vh}
 .cta{background:url(./source.png) no-repeat center center;background-size:cover}
 .img-fluid{max-width:100%;height:auto}
 .testimonials img{max-width:120px}
 .gap{height:2600px}`,
  )
  const page = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="./bg.css"></head>
 <body><header class="masthead">Hello</header><section class="gap">Products</section><section class="gap">Features</section>
 <section class="testimonials"><img class="img-fluid" src="./blue.png"><img class="img-fluid" src="./red.png" width="500" height="500"></section><section class="cta">More</section></body></html>`
  await f.put('index.html', page)
  return page
}
