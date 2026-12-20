import { mkdtemp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import react from '@vitejs/plugin-react'
import sharp from 'sharp'
import assetTally from '../dist/index.js'

// Pixel assertions open output files by path. libvips must release them
// before Vite replaces the output directory or a test invalidates the cache.
if (process.platform === 'win32') sharp.cache(false)

// These tests assert the full concurrency tier. Low-memory and live
// feedback behavior are exercised separately with changing signals.
export function fullMemoryBudget(t) {
  t.mock.method(process, 'availableMemory', () => 2 * 1024 ** 3)
  t.mock.method(process, 'constrainedMemory', () => 0)
  t.mock.method(process.memoryUsage, 'rss', () => 200 * 1024 ** 2)
}

export const sizes = { sizes: '240px', widths: [240, 480], minBytes: 0 }
export const shared =
  '<img id="original" src="/hero.png" no-assettaiiy /><img id="auto" src="/hero.png" /><img id="fixed" src="/hero.png" no-assettally="responsive" />'
export const markup =
  '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><h1>AssetTally</h1>'
export async function photo(out, color = '#3898d0') {
  const svg = Buffer.from(
    `<svg width="960" height="480" xmlns="http://www.w3.org/2000/svg"><rect width="960" height="480" fill="${color}"/><circle cx="210" cy="180" r="110" fill="white"/></svg>`,
  )
  await sharp(svg).png({ compressionLevel: 0 }).toFile(out)
}

export async function fixture(kind = 'html', root) {
  root ??= await mkdtemp(resolve('.tmp-' + kind + '-'))
  const put = (file, body) => writeFile(join(root, file), body)
  const read = (file) => readFile(join(root, file), 'utf8')
  await mkdir(join(root, 'public'), { recursive: true })
  await photo(join(root, 'public/hero.png'))
  await photo(join(root, 'source.png'), '#493165')
  await put('bg.css', '.bg { background-image: url("./source.png"); height: 12px }')
  await put(
    'index.html',
    markup +
      '<link rel="stylesheet" href="./bg.css"><div class="bg"></div>' +
      (kind === 'html'
        ? shared + '<img id="local" src="./source.png"/>'
        : '<div id="app"></div><script type="module" src="./main.' +
          (kind === 'vue' ? 'ts' : 'tsx') +
          '"></script>') +
      '</body></html>',
  )
  if (kind === 'react') {
    await put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
import hero from './source.png'
function App(){return <>${shared}
<img id="local" src={hero} /><img id="keep" src={hero} no-assettally />
<button onClick={e=>e.currentTarget.textContent='done'}>go</button></>}
createRoot(document.getElementById('app')!).render(<App/>)`,
    )
  } else if (kind === 'vue') {
    await put(
      'main.ts',
      "import {createApp} from 'vue';import App from './App.vue';createApp(App).mount('#app')",
    )
    await put(
      'App.vue',
      `<script setup lang="ts">
import {ref} from 'vue'
import hero from './source.png'
const count=ref(0)
</script><template>${shared}
<img id="local" :src="hero" /><img id="keep" :src="hero" no-assettally />
<button @click="count++">{{count}}</button></template>`,
    )
  }
  const plugins = () => (kind === 'vue' ? [vue()] : kind === 'react' ? [react()] : [])
  const run = async (options = {}, extra = {}) => {
    await build({
      configFile: false,
      root,
      logLevel: 'warn',
      plugins: [...plugins(), assetTally({ report: 'detailed', images: sizes, ...options })],
      build: { manifest: true },
      ...extra,
    })
    return JSON.parse(await read('.assettally/build.json'))
  }
  return {
    root,
    put,
    read,
    run,
    plugins,
    files: async () =>
      (await readdir(join(root, 'dist'), { recursive: true })).map((file) => file.replaceAll('\\', '/')),
    // Finder may recreate .DS_Store while Node is walking the temporary tree.
    clean: () => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }),
  }
}

export async function componentFixture(f, kind) {
  // One value crosses two components, one is an ordinary public URL.
  await f.put('bg.css', '.bg { display:block }')
  if (kind === 'react') {
    await f.put(
      'Picture.tsx',
      `export const Photo = (props:{src:string}) => <img src={props.src} alt="photo" />`,
    )
    await f.put(
      'Card.tsx',
      `import {Photo as Portrait} from './Picture'
      export default function Card({image: cover}:{image:string}) {return <section><Portrait src={cover}/></section>}`,
    )
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
      import Card from './Card'
      import photo from './source.png'
      createRoot(document.getElementById('app')!).render(<><Card image={photo}/><Card image="/hero.png" /></>)`,
    )
  } else if (kind === 'vue') {
    await f.put(
      'Picture.vue',
      `<script setup lang="ts">
    import {watch,ref} from 'vue'
    const loading=ref(false)
    const props=defineProps<{ src:string }>()
    watch(()=>props.src,()=>{loading.value=true})
    </script><template><img :src="src" alt="photo" @load="loading=false" /></template>`,
    )
    await f.put(
      'Card.vue',
      `<script setup>import Picture from './Picture.vue'
    const props=defineProps({cardImage:String})</script>
    <template><section><Picture v-if="props.cardImage" :src="props.cardImage" /></section></template>`,
    )
    await f.put(
      'App.vue',
      `<script setup lang="ts">
    import UserCard from './Card.vue'
    import photo from './source.png'
    </script><template><UserCard :card-image="photo" /><user-card card-image="/hero.png" /></template>`,
    )
  }
}

// A detailed raster that compresses well at multiple widths, with an exact
// aspect ratio at the entire default candidate ladder.
export async function layoutFixture(f, kind) {
  const width = 1200,
    height = 600
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 42
  for (let i = 0; i < pixels.length; i += 3) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels.fill(seed >>> 24, i, i + 3)
  }
  await sharp(pixels, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toFile(join(f.root, 'source.png'))
  const css = '.hero {width:100vw;height:auto;display:block}@media (min-width: 720px){.hero {width:50vw}}'
  await f.put('bg.css', 'body{margin:0}' + (kind === 'html' ? css : ''))
  if (kind === 'html') {
    await f.put(
      'index.html',
      markup +
        '<link rel="stylesheet" href="./bg.css"><img class="hero" src="./source.png" alt="hero"><p>after image</p></body></html>',
    )
  } else if (kind === 'vue') {
    await f.put(
      'App.vue',
      '<script setup>import hero from "./source.png"</script><template><img class="hero" :src="hero" alt="hero"/><p>after image</p></template><style scoped>' +
        css +
        '</style>',
    )
  } else {
    await f.put('hero.css', css)
    await f.put(
      'Hero.tsx',
      'import hero from "./source.png";export default function Hero(){return <img className="hero" src={hero} alt="hero"/>}',
    )
    await f.put(
      'main.tsx',
      'import "./hero.css";import Hero from "./Hero";import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")!).render(<><Hero/><p>after image</p></>)',
    )
  }
}

// A single shared leaf reached both through static props and through a
// dynamic consumer. Import the child early to exercise transform order.
export async function responsiveComponent(f, kind) {
  await layoutFixture(f, kind)
  await componentFixture(f, kind)
  if (kind === 'react') {
    await f.put(
      'Picture.tsx',
      `export const Photo=(p:{src:string})=>
      <img style={{width:'100vw',height:'auto'}} src={p.src} alt="image" onLoad={e=>e.currentTarget.dataset.ready='yes'}/>`,
    )
    await f.put(
      'main.tsx',
      `import {Photo} from './Picture'
      import Card from './Card'
      import photo from './source.png'
      import {useState} from 'react'
      import {createRoot} from 'react-dom/client'
      function Gallery(){
        const [toggle,set]=useState(false)
        const url=import.meta.env.BASE_URL+'hero.png'
        return <><button onClick={()=>set(!toggle)}>swap</button>
        {toggle?<Card image={url}/>:<Card image={photo}/>}
        <Photo src={url}/></>
      }
      createRoot(document.getElementById('app')!).render(<Gallery/>)`,
    )
  } else {
    await f.put(
      'Picture.vue',
      `<script setup lang="ts">
      import {watch,ref} from 'vue'
      const props=defineProps<{src:string}>()
      const ready=ref(false)
      watch(()=>props.src,()=>{ready.value=false})
      </script>
      <template><img class="photo" :src="src" alt="image" :data-ready="ready?'yes':'no'" @load="ready=true"/></template>
      <style scoped>.photo {width:100vw;height:auto}</style>`,
    )
    await f.put(
      'App.vue',
      `<script setup>
      import Photo from './Picture.vue'
      import Card from './Card.vue'
      import photo from './source.png'
      import {ref} from 'vue'
      const toggle=ref(false)
      const url=import.meta.env.BASE_URL+'hero.png'
      </script>
      <template><button @click="toggle=!toggle">swap</button>
      <Card v-if="toggle" :card-image="url"/><Card v-else :card-image="photo"/>
      <Photo :src="url"/></template>`,
    )
  }
}

export async function containerFixture(f, kind, mode) {
  await layoutFixture(f, kind)
  const css =
    'body{margin:0} *{box-sizing:border-box}.shell{max-width:920px;padding:0 16px;margin:0 auto}.item{min-width:0}.hero{display:block;width:100%;height:auto}' +
    (mode === 'grid'
      ? '.row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 12px}@media(min-width:720px){.row{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}}'
      : '.row{display:flex;gap:12px}.item{flex:1 1 0%;margin:0 4px}@media(min-width:720px){.row{gap:16px}}')
  const file = kind === 'html' ? 'index.html' : kind === 'react' ? 'Hero.tsx' : 'App.vue'
  const source = await f.read(file)
  const name = kind === 'react' ? 'className' : 'class'
  let next = source.replace(
    /<img [^>]*>/,
    (image) =>
      `<main ${name}="shell"><section ${name}="row"><div ${name}="item">${image}</div><div ${name}="item"></div></section></main>`,
  )
  if (kind === 'vue')
    next = next.replace(
      /<style scoped>.*<\/style>/,
      '<style scoped>' + css.slice('body{margin:0}'.length) + '</style>',
    )
  else await f.put(kind === 'html' ? 'bg.css' : 'hero.css', css)
  await f.put(file, next)
}

export async function dataFixture(f, kind, mode = 'component') {
  await layoutFixture(f, kind)
  await f.put('public/other.png', await sharp(join(f.root, 'source.png')).flop().png().toBuffer())
  await f.put('images.ts', "export {default as photo} from './source.png'")
  await f.put(
    'cards.ts',
    `import {photo} from './images'
export const cards=[{id:'a',image:photo},{id:'b',image:'/other.png'}]
export const page={hero:{cover:photo}} as const`,
  )
  const css = '.data-img{width:180px;height:auto;display:block}'
  await f.put('bg.css', css)
  if (kind === 'react') {
    await f.put(
      'Thumb.tsx',
      `import {memo} from 'react'
export default memo(({image}:{image:string})=><img className="data-img" alt="" src={image}/>)`,
    )
    await f.put('barrel.ts', "export {default as Thumb} from './Thumb'")
    if (mode === 'record')
      await f.put(
        'Thumb.tsx',
        'export default function Thumb({item}){return <img className="data-img" src={item.image}/>}',
      )
    const element =
      mode === 'record'
        ? '<Thumb item={entry}/>'
        : mode === 'component'
          ? '<Thumb image={entry.image}/>'
          : mode === 'spread'
            ? '<Thumb {...entry}/>'
            : mode === 'object'
              ? '<img className="data-img" src={page.hero.cover}/>'
              : '<img className="data-img" src={entry.image}/>'
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {cards,page} from './cards'
import {Thumb} from './barrel'
function Gallery(){
 const [flip,setFlip]=useState(false)
 return <><button onClick={()=>{cards.reverse();setFlip(!flip)}}>flip</button>
 {cards.map((entry,index)=><section key={entry.id}><a href={entry.image}>{entry.id}</a>${element}</section>)}</>
}
createRoot(document.getElementById('app')!).render(<Gallery/>)`,
    )
  } else {
    await f.put(
      'Thumb.vue',
      `<script setup lang="ts">defineProps<{image:string}>()</script><template><img class="data-img" :src="image" alt=""/></template>`,
    )
    if (mode === 'record')
      await f.put(
        'Thumb.vue',
        '<script setup>const props=defineProps({item:Object})</script><template><img class="data-img" :src="props.item.image" :alt="props.item.id"/></template>',
      )
    const element =
      mode === 'record'
        ? '<Thumb :item="entry"/>'
        : mode === 'component'
          ? '<Thumb :image="entry.image"/>'
          : mode === 'spread'
            ? '<Thumb v-bind="entry"/>'
            : mode === 'object'
              ? '<img class="data-img" :src="page.hero.cover"/>'
              : '<img class="data-img" :src="entry.image"/>'
    await f.put(
      'App.vue',
      `<script setup lang="ts">
import Thumb from './Thumb.vue'
import {cards,page} from './cards'
import {ref} from 'vue'
const flip=ref(false)
function reverse(){cards.reverse();flip.value=!flip.value}
</script><template><button @click="reverse">{{flip?'back':'flip'}}</button>
<section v-for="(entry,i) in cards" :key="entry.id"><a :href="entry.image">{{entry.id}}</a>${element}</section>
</template>`,
    )
  }
}

export async function smallPng(width) {
  const pixels = Buffer.alloc(width * width * 3)
  let seed = 2
  for (let i = 0; i < pixels.length; i += 3) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
    pixels[i + 2] = 80
  }
  return sharp(pixels, { raw: { width, height: width, channels: 3 } })
    .png()
    .toBuffer()
}

// Same CSS slot for an oversize source and an already adequate 2x source.
export async function smallFixture(f, kind) {
  if (kind === 'html') {
    await f.put(
      'index.html',
      markup +
        '<link rel="stylesheet" href="./bg.css"><img class="data-img" src="./source.png"><img class="data-img" src="/other.png"></body></html>',
    )
  } else await dataFixture(f, kind, 'record')
  await f.put('bg.css', '.data-img{width:48px;height:auto;display:block}')
  await f.put('source.png', await smallPng(192))
  await f.put('public/other.png', await smallPng(96))
}

export async function backgroundFixture(
  f,
  kind,
  css = '.hero{height:220px;background:url("./source.png") center / cover no-repeat}',
) {
  await layoutFixture(f, kind)
  const link = '<link rel="stylesheet" href="./bg.css">'
  if (kind === 'html') {
    await f.put(
      'index.html',
      markup.replace('</head>', link + '</head>') + '<header class="hero"></header></body></html>',
    )
    await f.put('bg.css', css)
  } else if (kind === 'react') {
    await f.put('hero.css', css)
    await f.put('Hero.tsx', 'export default function Hero(){return <header className="hero"/>}')
  } else {
    await f.put(
      'App.vue',
      '<template><header class="hero"></header></template><style scoped>' + css + '</style>',
    )
  }
}
// A static, ordered SPA with two intervening sections. No plugin markup.
// WOFF2 stub tests Vite URL generation only. Browser tests use no fake fonts.
export async function entryFixture(f, kind, withFont = true) {
  const vue = kind === 'vue'
  const html = kind === 'html'
  const ext = vue ? '.vue' : '.tsx'
  const css = withFont
    ? '@font-face{font-family:Reading;src:url("./reading.woff2") format("woff2");font-weight:400;font-display:swap}.copy{font-family:Reading,sans-serif}'
    : ''
  if (withFont) await f.put('reading.woff2', Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(6900)]))
  const content = '<p class="copy">A short introduction</p>'
  if (!html) await layoutFixture(f, kind)
  await f.put(
    'bg.css',
    css + 'body{margin:0}.wide{width:100vw;height:auto;display:block}.space{height:3400px}',
  )
  const app = html
    ? content + '<img class="hero" src="./source.png" alt="hero">'
    : '<div id="app"></div><script type="module" src="./main.' + (vue ? 'ts' : 'tsx') + '"></script>'
  await f.put(
    'index.html',
    '<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="./bg.css"></head><body>' +
      app +
      '</body></html>',
  )
  if (html) return
  await sharp(join(f.root, 'source.png')).flop().png({ compressionLevel: 0 }).toFile(join(f.root, 'late.png'))
  if (!vue)
    await f.put(
      'main.tsx',
      'import {createRoot} from "react-dom/client";import App from "./App";createRoot(document.getElementById("app")!).render(<App/>)',
    )
  const component = (imports, markup) =>
    vue
      ? '<script setup>' + imports + '</script><template>' + markup + '</template>'
      : imports +
        'export default function Section(){return ' +
        markup.replaceAll('class=', 'className=') +
        '}'
  const names = ['Hero', 'Intro', 'Features', 'Pricing']
  const imports = names.map((x) => 'import ' + x + ' from "./' + x + ext + '";').join('')
  await f.put(
    'App' + ext,
    component(imports, '<main>' + names.map((x) => '<' + x + '/>').join('') + '</main>'),
  )
  for (const name of ['Intro', 'Features'])
    await f.put(name + ext, component('', '<div class="space">More content</div>'))
  for (const name of ['Hero', 'Pricing']) {
    const hero = name === 'Hero'
    const src = vue ? ':src="image"' : 'src={image}'
    await f.put(
      name + ext,
      component(
        'import image from "./' + (hero ? 'source' : 'late') + '.png";',
        '<section>' + (hero ? content : '') + '<img class="wide" alt="' + name + '" ' + src + '/></section>',
      ),
    )
  }
}
