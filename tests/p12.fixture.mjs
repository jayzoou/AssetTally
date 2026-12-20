import { runtimeFixture } from './runtime.fixture.mjs'

// One fetched list, two render paths. The DOM example uses a width set
// before src, React and Vue have a real CSS slot at the point of use.
export async function responsiveFixture(f, kind) {
  const file = await runtimeFixture(f, kind)
  let code = await f.read(file)
  if (kind === 'html') code = code.replace('photo.src=', 'photo.width=120; photo.src=')
  else if (kind === 'react') {
    code = code
      .replace('<img src={resolved}', '<img style={{width:120,height:"auto"}} src={resolved}')
      .replace('<img hidden src={resolveUrl(row.image)}/>', '')
      .replace('return <img style=', 'return <><img hidden src={resolved}/><img style=')
      .replace('alt="test"/>}', 'alt="test"/></>}')
  } else code = code.replace('<img v-for=', '<img style="width:120px;height:auto" v-for=')
  await f.put(file, code)
  return file
}
