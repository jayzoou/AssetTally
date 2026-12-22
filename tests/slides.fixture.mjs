import { join } from 'node:path'
import { fixture, photo } from './fixtures.mjs'

export async function carousel(t) {
  const f = await fixture()
  t.after(f.clean)
  const files = ['#c12345', '#23cf12', '#1234ef', '#f3cd34']
  await Promise.all(files.map((color, i) => photo(join(f.root, 'public', i + '.png'), color)))
  const html =
    '<!doctype html><html><head><link rel="stylesheet" href="./bg.css"></head><body><div class="stack">' +
    files
      .map(
        (_, i) => '<img class="card' + (i ? '' : ' active') + '" src="/' + i + '.png" alt="image ' + i + '">',
      )
      .join('') +
    '</div><button id="next">next</button><button id="back">back</button><script type="module" src="./main.js"></script></body></html>'
  const css =
    '.stack{position:relative;width:320px;height:160px}.card{position:absolute;width:100%;opacity:0;transition:opacity .24s linear}.card.active{opacity:1}'
  const js = `const cards=document.querySelectorAll('.card')
let index=0;
document.querySelector('#next').onclick=()=>{
 cards[index].classList.remove('active')
 index++
 if(index>cards.length-1){index=0}
 cards[index].classList.add('active')
}
document.querySelector('#back').onclick=()=>{
 cards[index].classList.remove('active')
 index--
 if(index<0){index=cards.length-1}
 cards[index].classList.add('active')
}`
  await f.put('index.html', html)
  await f.put('bg.css', css)
  await f.put('main.js', js)
  return { f, html, js, css }
}

export async function wrappers(t) {
  const { f, html } = await carousel(t)
  await f.put(
    'index.html',
    html.replace(/<img [^>]*>/g, (img) => '<div class="slide">' + img + '</div>'),
  )
  await f.put(
    'bg.css',
    '.slide img{width:320px}.slide{animation:fade .18s}@keyframes fade{from{opacity:.4}to{opacity:1}}',
  )
  const code = `let index=0;
function show(){
 const list=document.querySelectorAll(".slide")
 for(let i=0;i<list.length;i++){
  list[i].style.display="none"
 }
 list[index].style.display="block"
}
show()
document.querySelector("#next").onclick=()=>{index=(index+1)%4;show()}
document.querySelector("#back").onclick=()=>{index=(index+3)%4;show()}`
  await f.put('main.js', code)
  return { f, code }
}
