export const canvasCSS = `div.backdrop{position:fixed;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;display:flex;align-items:center;justify-content:center;background:#fff}
#sky{height:100%}`
export const writes =
  'const art=document.getElementById("sky");art.width=window.innerWidth;art.height=window.innerHeight;'
const draw = `function draw(){
 ${writes}
 const ctx=art.getContext('2d')
 ctx.fillStyle='teal'
 ctx.fillRect(0,0,art.width,art.height)
 document.body.dataset.ready='yes'
}`
const head = '<!doctype html><html><head><meta name="viewport" content="width=device-width">'
export async function setupCanvas(f, kind) {
  const layer = '<div class="backdrop"><canvas id="sky"></canvas></div>'
  const content = '<p>Canvas test</p>'
  if (kind === 'html') {
    await f.put(
      'index.html',
      head +
        '<style>' +
        canvasCSS +
        '</style></head><body>' +
        content +
        '<script>' +
        draw +
        ';setTimeout(()=>{document.body.insertAdjacentHTML("beforeend",\'' +
        layer +
        "');setTimeout(draw,1200)},160)</script></body></html>",
    )
    return
  }
  const vue = kind === 'vue'
  await f.put(
    'index.html',
    head +
      '</head><body><div id="app"></div><script type="module" src="./main.' +
      (vue ? 'ts' : 'tsx') +
      '"></script></body></html>',
  )
  if (vue) {
    await f.put(
      'App.vue',
      `<script setup>
 import {onMounted} from 'vue'
 ${draw}
 onMounted(()=>setTimeout(draw,320))
 </script><template>${content}${layer}</template><style scoped>${canvasCSS}</style>`,
    )
  } else {
    await f.put('canvas.css', canvasCSS)
    await f.put(
      'main.tsx',
      `import './canvas.css'
 import {createRoot} from 'react-dom/client'
 import {useEffect} from 'react'
 ${draw}
 function App(){useEffect(()=>{setTimeout(draw,320)},[])
 return <>${content}${layer.replace('class=', 'className=')}</>}
 createRoot(document.getElementById('app')).render(<App/>)`,
    )
  }
}

export const mockup =
  '<svg width="640" height="320" viewBox="0 0 640 320" xmlns="http://www.w3.org/2000/svg"><!--' +
  'a'.repeat(66000) +
  '--><rect width="640" height="320" fill="teal"/></svg>'

export async function setupSections(f, kind) {
  const vue = kind === 'vue'
  const img = '<img class="img-fluid" alt="preview" src="/mockup.svg"/>'
  const gallery = '<section id="highlights">' + img + '</section>'
  const style = '.img-fluid{max-width:100%;height:auto}.gap{height:6500px}'
  await f.put('public/mockup.svg', mockup)
  await f.put('gallery.css', style)
  const page = head + '<link rel="stylesheet" href="./gallery.css"></head><body>'
  if (kind === 'html') {
    const doc =
      page +
      '<header class="hero">Hello</header><section class="gap">Features</section>' +
      gallery +
      '<div class="modal" role="dialog" aria-hidden="true" hidden>' +
      img +
      '</div></body></html>'
    await f.put('index.html', doc)
    return doc
  }
  await f.put(
    'index.html',
    page +
      '<div id="app"></div><script type="module" src="./main.' +
      (vue ? 'ts' : 'tsx') +
      '"></script></body></html>',
  )
  if (vue) {
    await f.put('Highlights.vue', '<template>' + gallery + '</template>')
    await f.put('Hero.vue', '<template><header>Hello</header></template>')
    await f.put('Features.vue', '<template><section class="gap">Features</section></template>')
    await f.put(
      'App.vue',
      `<script setup>
 import Hero from './Hero.vue'
 import Features from './Features.vue'
 import Highlights from './Highlights.vue'
 </script><template><main><Hero/><Features/><Highlights/></main></template>`,
    )
  } else {
    await f.put(
      'Highlights.tsx',
      'export default function Highlights(){return ' + gallery.replace('class=', 'className=') + '}',
    )
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
 import Highlights from './Highlights'
 const Hero=()=><header>Hello</header>
 const Features=()=><section className="gap">Features</section>
 createRoot(document.getElementById('app')).render(<main><Hero/><Features/><Highlights/></main>)`,
    )
  }
}
