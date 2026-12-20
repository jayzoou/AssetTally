import { readFileSync } from 'node:fs'
// Experiment only. This hook relies on the virtual helper ID and source shape of Vite 8.4.4.
// Check actual active sheets, never trust a marker on its own.
export function clientBridge(variant) {
  let hits = 0
  return {
    name: 'css-map-client',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('preload-helper')) return

      if (id !== '\0vite/preload-helper.js') return
      const marker = 'export const __vitePreload = '
      if (code.split(marker).length !== 2) throw Error('unknown helper')
      hits++
      if (variant === 'w') {
        const rows = JSON.parse(readFileSync('../i/mapping.json', 'utf8')).log
        const ids = new Set(rows.flatMap((row) => Object.values(row.imports)))
        if (ids.size !== 1) throw Error('Single group fixture only')
        const group = [...ids][0]
        if (!/^\/assets\/[\w-]+\.css$/.test(group)) throw Error('Unexpected group name')
        const parts = [...new Set(rows.flatMap((row) => Object.keys(row.imports).map((id) => id.slice(1))))]
        return (
          code.replace(marker, 'const originalPreload = ') +
          `
export const __vitePreload=(fn,deps,url)=>{
 if(deps?.length&&typeof document!=="undefined"){
 const tag=document.head.querySelector('link[rel="stylesheet"][href="${group}"]')
 if(tag?.sheet&&!tag.sheet.disabled&&!tag.media)deps=deps.filter(dep=>!${JSON.stringify(parts)}.includes(dep))
 }
 return originalPreload(fn,deps,url)
}`
        )
      }
      const loaded = variant === 'r' ? 'node.sheet' : 'hasRules(node)'
      const guard =
        variant === 'r'
          ? ''
          : 'function hasRules(link){try{return link.sheet?.cssRules.length}catch{return false}}'
      return (
        code.replace(marker, 'const originalPreload = ') +
        `
export const __vitePreload=(fn,deps,url)=>{
 if(deps?.length&&typeof document!=="undefined"){
  ${guard}
  const covered=new Set()
  for(const node of document.head.querySelectorAll('[data-at-css]')){
   if(${loaded}&&!node.sheet.disabled&&!node.media)
    for(const file of node.dataset.atCss.split(" "))covered.add(file)
  }
  if(covered.size)deps=deps.filter(dep=>!covered.has(dep))
 }
 return originalPreload(fn,deps,url)
}`
      )
    },
    generateBundle() {
      console.log('helper count', hits)
      if (hits !== 1) throw Error('No unique Vite preload helper')
    },
  }
}
