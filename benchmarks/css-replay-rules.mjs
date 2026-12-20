// Negative control. This adapter is explicitly pinned to Vite 8.4.4's internal helper.
export function rulesBridge(file, parts) {
  let hits = 0
  return {
    name: 'css-replay-private-control',
    enforce: 'pre',
    transform(code, id) {
      if (id !== '\0vite/preload-helper.js') return
      const mark = 'export const __vitePreload = '
      if (code.split(mark).length !== 2) throw Error('Unexpected helper')
      hits++
      return (
        code.replace(mark, 'const loadOriginal = ') +
        `
const copies=new Map(), ranges=${JSON.stringify(parts)}
function replay(key,sheet){
 if(copies.get(key)?.isConnected)return true
 let node
 try{
  const [from,to]=ranges[key]
  const rules=[...sheet.cssRules].slice(from,to)
  if(rules.length!==to-from)return false
  node=document.createElement('style')
  node.dataset.replay=key
  node.textContent=rules.map(r=>r.cssText).join('\\n')
  document.head.append(node)
  if(node.sheet?.cssRules.length===rules.length){
    copies.set(key,node)
    return true
  }
 }catch{}
 node?.remove()
 return false
}
export function __vitePreload(fn,deps,url){
 const link=typeof document!=='undefined'&&document.head.querySelector('link[rel="stylesheet"][href="/${file}"]')
 if(!link?.sheet||link.media||link.sheet.disabled||!deps?.some(d=>Object.hasOwn(ranges,d)))return loadOriginal(fn,deps,url)
 const tasks=[]
 let batch=[]
 function flush(){
   if(batch.length)tasks.push(loadOriginal(()=>Promise.resolve(),batch,url))
   batch=[]
 }
 for(const key of deps){
   if(Object.hasOwn(ranges,key)){
     flush()
     if(replay(key,link.sheet))continue
   }
   batch.push(key)
 }
 flush()
 return Promise.all(tasks).then(()=>fn())
}`
      )
    },
    generateBundle() {
      if (hits !== 1) throw Error('Missing helper')
    },
  }
}
