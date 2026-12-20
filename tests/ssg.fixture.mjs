import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'

export async function site(t, kind = 'react', mode = 'static', hydrate = true) {
  const root = await mkdtemp(resolve('.tmp-ssg-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const put = (id, src) => writeFile(join(root, id), src)
  const read = (id) => readFile(join(root, id), 'utf8')
  await mkdir(join(root, 'pages'))
  await put(
    'index.html',
    '<!doctype html><html><head></head><body><main>SPA</main><script type="module" src="/app.js"></script></body></html>',
  )
  await put('app.js', 'document.querySelector("main").textContent="Client"')
  for (const name of ['first', 'second']) {
    await put(name + '.css', 'button{color:' + (name === 'first' ? 'red' : 'blue') + '}')
    const css = 'import "../' + name + '.css"'
    if (kind === 'react')
      await put(
        'pages/' + name + '.tsx',
        css +
          ';import React from "react";export default function Page(){const [n,set]=React.useState(0);return <button onClick={()=>set(n+1)}>' +
          name +
          ' {n}</button>}',
      )
    else
      await put(
        'pages/' + name + '.vue',
        '<script setup>' +
          css +
          ';import {ref} from "vue";const n=ref(0)</script><template><button @click="n++">' +
          name +
          ' {{n}}</button></template>',
      )
  }
  const run = async (settings = {}, outDir = 'dist', overrides = {}) => {
    await put(
      'vite.config.mjs',
      `import pages from 'sidepages/${kind}'
   import fw from '@vitejs/plugin-${kind}'
   import assetTally from '../dist/index.js'
   export default {base:'/site/',plugins:[fw(),pages(${JSON.stringify({ mode, dir: 'pages', hydrate })}),assetTally(${JSON.stringify(settings)})],build:{manifest:true,outDir:${JSON.stringify(outDir)}}}`,
    )
    await build({ root, logLevel: 'warn', ...overrides })
    if (settings.report === 'detailed') return JSON.parse(await read('.assettally/build.json')).staticPages
  }
  return { root, run, read, put }
}
