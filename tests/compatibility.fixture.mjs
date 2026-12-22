import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { layoutFixture, markup } from './fixtures.mjs'

export async function catalog(f) {
  await layoutFixture(f, 'html')
  await copyFile(join(f.root, 'source.png'), join(f.root, 'public/catalog.png'))
  await f.put(
    'bg.css',
    `
 .loader{position:fixed;top:0;left:0;width:100vw;height:100vh;background:teal}
 .loader.loader-exit{top:-100vh;transition:top .12s linear}
 img[src="/hero.png"]{outline:2px solid red}
 `,
  )
  await f.put(
    'index.html',
    markup +
      `
 <link rel="stylesheet" href="./bg.css">
 <div class="loader">Loading</div>
 <img id="product" src="/catalog.png" style="width:240px;height:auto">
 <img id="still" src="/catalog.png" style="width:240px;height:auto">
 <img id="zoom" src="/hero.png" style="width:240px;height:auto">
 <button id="buy">Buy</button><button id="swap">Swap</button>
 <script type="module" src="./main.js"></script></body></html>`,
  )
  await f.put(
    'main.js',
    `
 import './events'
 document.getElementById("swap").onclick=()=>{document.getElementById("product").src="/hero.png"}
 `,
  )
  await f.put(
    'events.js',
    `
 const mask=document.querySelector(".loader")
 document.body.style.overflow="hidden"
 mask.addEventListener("transitionend",e=>{
  document.body.dataset.event=e.propertyName
  if(e.propertyName==="top"){
   mask.remove()
   document.body.style.overflow=""
   document.querySelector("#buy").onclick=()=>{
    if(document.querySelector('img[src="/hero.png"]')) document.body.dataset.cart="added"
   }
  }
 })
 setTimeout(()=>mask.classList.add("loader-exit"),100)
 `,
  )
}

export async function direct(f, kind) {
  await f.put('bg.css', '')
  if (kind === 'html') await f.put('index.html', '<!DOCTYPE html><img src="./source.png">')
  if (kind === 'css') {
    await f.put(
      'index.html',
      '<!DOCTYPE html><link rel="stylesheet" href="./bg.css"><div class="card">Test</div>',
    )
    await f.put('bg.css', '.card{background-image:url(./source.png)}')
  }
  if (kind === 'react')
    await f.put(
      'main.tsx',
      'import {createRoot} from "react-dom/client";import file from "./source.png";createRoot(document.getElementById("app")).render(<img src={file}/>)',
    )
  if (kind === 'vue') await f.put('App.vue', '<template><img src="./source.png"/></template>')
}

export async function indirect(f) {
  await f.put('bridge.ts', 'export {hydrateRoot as boot,createRoot as mount} from "react-dom/client"')
  await f.put(
    'main.tsx',
    `import {boot} from "./bridge";import {useState} from "react"
 function App(){const [id,setId]=useState(0);return <><img key={id} src="/hero.png"/><button onClick={()=>setId(id+1)}>next {id}</button></>}
 boot(document.getElementById("app"),<App/>)`,
  )
}

export async function slides(f) {
  const { default: sharp } = await import('sharp')
  const width = 1000,
    height = 500
  for (let n = 1; n <= 3; n++) {
    const data = Buffer.alloc(width * height * 3)
    let seed = n
    for (let i = 0; i < data.length; i += 3) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      data[i + n - 1] = 128 + (seed >>> 25)
    }
    await sharp(data, { raw: { width, height, channels: 3 } })
      .png()
      .toFile(join(f.root, 'public', 'item-' + n + '.png'))
  }
  await f.put(
    'index.html',
    markup +
      '<img id="item" src="/item-1.png" style="width:160px;height:auto"><button data-image="2">next</button><button data-image="3">more</button><script type="module" src="./main.js"></script></body></html>',
  )
  await f.put(
    'main.js',
    `
 const photos=[{full:"./item-1.png"},{full:"./item-2.png"},{full:"./item-3.png"}]
 const pic=document.querySelector("#item")
 let reads=0
 window.pick=i=>pic.src=photos[(reads++,i)].full
 window.attr=i=>pic.setAttribute("src", photos[i].full)
 window.custom=value=>pic.src=value
 window.reads=()=>reads
 `,
  )
}

// Already compressed photos with fine texture. Use the same bytes across
// projects to exercise both the low-density and native fallback paths.
export async function product(f, mode = 'flex') {
  const { default: sharp } = await import('sharp')
  const width = 1280
  for (const n of [1, 2]) {
    let seed = 123
    const data = Buffer.alloc(width * width * 3)
    for (let i = 0; i < width * width; i++) {
      const x = i % width,
        y = Math.floor(i / width)
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const v = 105 + 40 * Math.sin(x / 27) * Math.cos(y / 40) + Math.floor(5 * (seed / 4294967296 - 0.5))
      data.set(n === 1 ? [v + 45, v, v - 10] : [v - 10, v, v + 45], i * 3)
    }
    await sharp(data, { raw: { width, height: width, channels: 3 } })
      .jpeg({ quality: 80 })
      .toFile(join(f.root, 'public', 'product-' + n + '.jpg'))
  }
  const hero = '<img id="hero" src="/product-1.jpg">'
  const script = '<script type="module" src="./main.js"></script>'
  const stacked = mode === 'carousel'
  await f.put(
    'index.html',
    markup +
      '<link rel="stylesheet" href="./bg.css">' +
      (stacked
        ? '<main><div class="slides"><img class="slide active" src="/product-1.jpg"><img class="slide" src="/product-2.jpg"></div><section>' +
          hero +
          '</section></main>'
        : '<main><section>' +
          hero +
          '</section><section>Info</section></main><div class="modal hidden"><img id="zoom" src="/product-1.jpg"></div>') +
      '<button id="pick">next</button>' +
      script +
      '</body></html>',
  )
  await f.put(
    'bg.css',
    '*{margin:0}img{max-width:100%}' +
      (stacked
        ? '.slides{position:relative}.slides .slide{position:absolute;visibility:hidden}.slides .active{position:relative;visibility:visible}section{display:none}@media only screen and (min-width: 900px){.slides{display:none}main{display:flex}section{display:flex}}'
        : 'main{display:flex;flex-direction:column}main section #hero{width:100%;height:18rem;object-fit:cover}.modal{position:fixed}.hidden{display:none}.modal > img{width:26rem}@media only screen and (min-width: 900px){main{flex-direction:row}section{width:50%}main section #hero{width:100%;height:auto;object-fit:fill}}'),
  )
  await f.put(
    'main.js',
    'const hero=document.querySelector("#hero");' +
      (stacked
        ? 'const cards=document.querySelectorAll(".slide");document.querySelector("#pick").onclick=()=>{cards.forEach(el=>el.classList.toggle("active"));hero.src=document.querySelector(".active").src}'
        : 'const zoom=document.querySelector("#zoom");const photos=["./product-1.jpg","./product-2.jpg"];window.change=i=>{hero.src=photos[i];zoom.src=photos[i]};document.querySelector("#pick").onclick=()=>window.change(1);hero.onclick=()=>document.querySelector(".modal").classList.remove("hidden")'),
  )
}
