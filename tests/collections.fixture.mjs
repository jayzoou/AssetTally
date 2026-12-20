import sharp from 'sharp'
// Smooth contours plus semitransparent edges. A flat icon can already
// compress below the minimum savings needed for another width.
export async function cardImage(seed = 1) {
  const width = 960,
    height = 480
  const pixels = Buffer.alloc(width * height * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % width,
      y = Math.floor(i / 4 / width)
    pixels[i] = (x + y) % 256
    pixels[i + 1] = (y + x / 2) % 256
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    pixels[i + 2] = 64 + (seed >>> 25)
    pixels[i + 3] = 1 + (x % 255)
  }
  return sharp(pixels, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 0 })
    .toBuffer()
}

export async function collectionFixture(f, kind) {
  await f.put('public/hero.png', await cardImage())
  await f.put('public/second.png', await cardImage(3))
  await f.put('bg.css', '.thumb{width:180px;height:auto}')
  await f.put(
    'items.ts',
    `export const records={
    A:{IMAGE:'/hero.png'},B:{IMAGE:'/second.png'},C:{IMAGE:String('/hero.png')},D:{}
  } as const
  export const other={E:{IMAGE:'/second.png'}}
  export const DB={home:records,more:other}`,
  )
  if (kind === 'react') {
    await f.put(
      'Grid.tsx',
      `export default function Grid({data:cards}){
      if(!Object.keys(cards).length)return null
      return <div>{Object.entries(cards).map(([key,value])=>value.IMAGE&&
        <a href={value.IMAGE} key={key}><img className="thumb" src={value.IMAGE} alt={key}/></a>)}</div>
    }`,
    )
    await f.put(
      'main.tsx',
      `import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import Grid from './Grid'
    import {DB} from './items'
    function App(){const [next,set]=useState(false);return <><button onClick={()=>set(!next)}>switch</button>{next?<Grid data={DB.more}/>:<Grid data={DB.home}/>}</>}
    createRoot(document.getElementById('app')!).render(<App/>)`,
    )
  } else {
    await f.put(
      'Grid.vue',
      `<script setup lang="ts">const props=defineProps<{data:Record<string, { IMAGE?:string }>}>()</script>
    <template><div><a v-for="(value,key) in props.data" :key="key" :href="value.IMAGE"><img v-if="value.IMAGE" class="thumb" :src="value.IMAGE" :alt="key"></a></div></template>`,
    )
    await f.put(
      'App.vue',
      `<script setup>import {ref} from 'vue'
      import {DB} from './items'
      import Grid from './Grid.vue'
      const next=ref(false)</script>
      <template><button @click="next=!next">switch</button><Grid v-if="next" :data="DB.more"/><Grid v-else :data="DB.home"/></template>`,
    )
  }
}
