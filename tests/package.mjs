import { mkdtemp, mkdir, rename, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { screenshot } from './p15.fixture.mjs'
import { responsiveFixture } from './p12.fixture.mjs'
import { styleSample } from './p20.fixture.mjs'
import { direct, catalog, slides } from './compatibility.fixture.mjs'
import { startup } from './p18.fixture.mjs'
import { setupCanvas, setupSections } from './p17.fixture.mjs'
import { setupLoader, setupPortraits, overlay } from './p16.fixture.mjs'
import { collectionFixture } from './collections.fixture.mjs'
import {
  fixture,
  componentFixture,
  layoutFixture,
  responsiveComponent,
  containerFixture,
  dataFixture,
  smallFixture,
  backgroundFixture,
  entryFixture,
} from './fixtures.mjs'

const dir = await mkdtemp(join(tmpdir(), 'assettally package-'))
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const run = (command, args, cwd) =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 150000,
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32',
  })
try {
  const [packed] = JSON.parse(
    run(npm, ['pack', '--json', '--ignore-scripts', '--pack-destination', dir], process.cwd()),
  )
  for (const file of ['dist/cli.js', 'dist/visitors.js', 'dist/visitors.LICENSE.md'])
    assert.ok(
      packed.files.some((x) => x.path === file),
      file,
    )
  const paths = new Set(packed.files.map((x) => x.path))
  // npm selects a README from the project root before it applies the package file list.
  const rootReadmes = (files) => files.filter((file) => /^readme(?:\.|$)/i.test(file))
  assert.deepEqual(rootReadmes(await readdir('.')), ['README.md'])
  assert.deepEqual(rootReadmes([...paths]), ['README.md'])
  for (const file of ['docs/zh-CN/README.md', 'CHANGELOG.md', 'LICENSE', 'package.json'])
    assert.ok(paths.has(file), file)
  for (const file of paths)
    assert.match(
      file,
      /^(?:dist\/(?:[\w-]+(?:\.d\.ts|\.js)|visitors\.LICENSE\.md)|(?:docs\/zh-CN\/)?README\.md|CHANGELOG\.md|LICENSE|package\.json)$/,
    )
  const seven = process.env.ASSETTALLY_VITE === '7'
  const deps = seven
    ? { vite: '^7.3.0', '@vitejs/plugin-react': '^5.1.0', react: '^18.3.1', 'react-dom': '^18.3.1' }
    : { vite: '^8.0.0', '@vitejs/plugin-react': '^6.0.0', react: '^19.0.0', 'react-dom': '^19.0.0' }
  const packageJSON = {
    type: 'module',
    private: true,
    devDependencies: {
      assettally: 'file:./' + packed.filename,
      ...deps,
      '@vitejs/plugin-vue': '^6.0.0',
      vue: '^3.5.0',
      typescript: '~5.9.3',
      '@types/node': '^22.0.0',
    },
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify(packageJSON))
  run(npm, ['install', '--prefer-offline', '--no-fund', '--no-audit', '--ignore-scripts'], dir)
  const installed = join(dir, 'node_modules', 'assettally')
  const pkg = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'assettally')
  assert.equal(pkg.version, packed.version)
  for (const target of [
    pkg.types,
    pkg.main,
    ...Object.values(pkg.bin),
    ...Object.values(pkg.exports).flatMap(Object.values),
  ])
    assert.ok(paths.has(target.replace(/^\.\//, '')), target)
  run(
    'node',
    [
      '--input-type=module',
      '-e',
      "import plugin, {assetTally} from 'assettally'; import sub from 'assettally/vite'; if (plugin !== assetTally || sub !== plugin || plugin().name !== 'assettally') throw Error('plugin exports')",
    ],
    dir,
  )
  run(
    'node',
    [
      '--input-type=commonjs',
      '-e',
      "if (require('assettally').default !== require('assettally/vite').assetTally) throw Error('require exports')",
    ],
    dir,
  )
  const vite = join(dir, 'node_modules', 'vite', 'bin', 'vite.js')
  console.log(run('node', [vite, '--version'], dir).trim(), packed.size, 'bytes packed')
  // Vite may bundle vite.config.ts as CommonJS if type is omitted.
  const legacy = join(dir, 'no-module-type')
  await mkdir(legacy)
  await writeFile(join(legacy, 'package.json'), '{"private":true}')
  await writeFile(join(legacy, 'index.html'), '<main>hello</main>')
  for (const specifier of ['assettally', 'assettally/vite']) {
    await writeFile(
      join(legacy, 'vite.config.ts'),
      "import assetTally from '" + specifier + "';export default {plugins:[assetTally({report:'detailed'})]}",
    )
    run('node', [vite, 'build'], legacy)
    assert.equal(
      JSON.parse(await readFile(join(legacy, '.assettally/build.json'), 'utf8')).buildTier,
      'direct',
    )
  }
  for (const kind of ['react', 'vue', 'html', 'css']) {
    const folder = resolve(dir, 'manifest-' + kind)
    const f = await fixture(kind === 'css' ? 'html' : kind, folder)
    await direct(f, kind)
    const framework = kind === 'react' || kind === 'vue'
    const config = `import assetTally from 'assettally/vite'
${framework ? "import framework from '@vitejs/plugin-" + kind + "'" : ''}
export default {plugins:[${framework ? 'framework(),' : ''}assetTally({images:{prune:false},report:'detailed'})]}`
    await f.put('vite.config.ts', config)
    run('node', [vite, 'build', '--manifest'], folder)
    const file = JSON.parse(await f.read('dist/.vite/manifest.json'))['source.png']?.file
    assert.ok(file, kind)
    assert.deepEqual(await readFile(join(folder, 'dist', file)), await readFile(join(folder, 'source.png')))
    assert.equal(JSON.parse(await f.read('.assettally/build.json')).counts.optimized, 1)
    if (kind === 'html') {
      await catalog(f)
      run('node', [vite, 'build'], folder)
      assert.match(await f.read('dist/index.html'), /<img id="product"[^>]*data-assettally-swap[^>]*srcset=/)
      assert.equal(JSON.parse(await f.read('.assettally/build.json')).changes.responsiveSwaps, 1)
      await slides(f)
      run('node', [vite, 'build', '--base', '/shop/'], folder)
      assert.equal(JSON.parse(await f.read('.assettally/build.json')).changes.swapSources, 2)
      const entry = (await f.read('dist/index.html')).match(/src="\/shop\/(assets\/[^"]+\.js)"/)[1]
      const output = await f.read('dist/' + entry)
      assert.match(output, /\/shop\/item-2\.png/)
      assert.doesNotMatch(output, /\.assettally\/cache/)
    }
  }
  for (const kind of ['react', 'vue', 'html']) {
    const folder = resolve(dir, kind)
    const f = await fixture(kind, folder)
    const entry = kind === 'html' ? 'index.html' : kind === 'vue' ? 'App.vue' : 'main.tsx'
    // Test an unmodified consumer app with no AssetTally-specific markup.
    const original = (await f.read(entry)).replaceAll(/ no-assetta(?:ii|ll)y(?:="responsive")?/g, '')
    await f.put(entry, original)
    const framework = kind !== 'html'
    const config = `import assetTally from 'assettally/vite'
import {defineConfig} from 'vite'
${framework ? "import framework from '@vitejs/plugin-" + kind + "'" : ''}
export default defineConfig({ plugins: [${framework ? 'framework(),' : ''}assetTally()] })`
    await f.put('vite.config.ts', config)
    run(
      'node',
      [
        join(dir, 'node_modules/typescript/bin/tsc'),
        '--module',
        'nodenext',
        '--target',
        'es2022',
        '--noEmit',
        'vite.config.ts',
      ],
      folder,
    )
    const result = run('node', [vite, 'build', '--manifest'], folder)
    assert.equal(await f.read(entry), original)
    assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|node_modules/)
    assert.match(result, /AssetTally/)
    const assets = await readdir(join(folder, 'dist', 'assets'))
    assert.ok(
      assets.some((x) => x.endsWith('.webp')),
      kind + ' did not generate WebP',
    )
    assert.ok(!(await f.read('dist/index.html')).includes('no-assettally'))
    console.log(
      kind,
      assets.length,
      'files',
      result.split('\n').find((l) => l.includes('[AssetTally]')),
    )
    const dynamicEntry = await responsiveFixture(f, kind)
    const dynamicSource = await f.read(dynamicEntry)
    const dynamicBuild = run('node', [vite, 'build', '--manifest'], folder)
    assert.match(dynamicBuild, /\b[1-9]\d* widths\b/)
    assert.equal(await f.read(dynamicEntry), dynamicSource)
    assert.equal(await f.read('dist/data/list.json'), await f.read('public/data/list.json'))
    assert.ok(
      (await readdir(join(folder, 'dist/assets'))).some((asset) => asset.endsWith('.webp')),
      kind + ' runtime JSON',
    )
    await smallFixture(f, kind)
    const smallSource = await f.read(entry)
    const smallResult = run('node', [vite, 'build', '--manifest'], folder)
    assert.match(smallResult, /\b1 widths\b/)
    assert.equal(await f.read(entry), smallSource)
    assert.equal(await f.read('vite.config.ts'), config)
    const files = await readdir(join(folder, 'dist/assets'))
    const markup = framework
      ? (
          await Promise.all(
            files.filter((name) => name.endsWith('.js')).map((name) => f.read('dist/assets/' + name)),
          )
        ).join('')
      : await f.read('dist/index.html')
    assert.match(markup, /\b96w\b/)
    assert.match(markup, /\b192w\b/)
    assert.doesNotMatch(markup, /\b48w\b/)
    if (!framework) assert.doesNotMatch(markup, /<script/)
    await backgroundFixture(f, kind)
    const bgEntry = await f.read(entry)
    run('node', [vite, 'build', '--manifest'], folder)
    assert.equal(await f.read(entry), bgEntry)
    const sheets = (await f.files()).filter((name) => name.endsWith('.css'))
    const mobile = (await Promise.all(sheets.map((name) => f.read('dist/' + name)))).join('')
    assert.match(mobile, /480px/)
    assert.match(mobile, /2(?:dppx|x)/)
    if (!framework) assert.match(await f.read('dist/index.html'), /media="not all and/)
    await backgroundFixture(
      f,
      kind,
      '.hero{max-height:220px;background:linear-gradient(#fff4,#0007),url("./source.png") no-repeat center center;background-size:cover}',
    )
    if (!framework)
      await f.put(
        entry,
        (await f.read(entry)).replace(
          '</body>',
          `<section style="background-image:url('/hero.png')"></section></body>`,
        ),
      )
    const layeredSource = await f.read(entry)
    run('node', [vite, 'build', '--manifest'], folder)
    assert.equal(await f.read(entry), layeredSource)
    const layered = (
      await Promise.all((await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)))
    ).join('')
    assert.equal((layered.match(/linear-gradient\(/g) ?? []).length, 2)
    assert.match(layered, /480px/)
    if (!framework) {
      const page = await f.read('dist/index.html')
      assert.match(page, /style="background-image:\s*url\([^)]*\.webp/)
      assert.doesNotMatch(page, /no-inline|\.vite\/|<script/)
    }
    await layoutFixture(f, kind)
    const before = await f.read(entry)
    run('node', [vite, 'build', '--manifest'], folder)
    const chunks = await readdir(join(folder, 'dist', 'assets'))
    const generatedText = framework
      ? (
          await Promise.all(chunks.filter((x) => x.endsWith('.js')).map((x) => f.read('dist/assets/' + x)))
        ).join('')
      : await f.read('dist/index.html')
    assert.match(await f.read('dist/index.html'), /imagesrcset=[^>]*800w/)
    assert.match(generatedText, /800w/)
    assert.match(generatedText, /50vw, 100vw/)
    assert.equal(await f.read(entry), before)
    assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|node_modules/)
    await entryFixture(f, kind)
    const source = await f.read(entry)
    run('node', [vite, 'build', '--manifest'], folder)
    const page = await f.read('dist/index.html')
    assert.match(page, /as="font" type="font\/woff2" crossorigin href="\/assets\/reading-/)
    if (framework) assert.match(page, /<script fetchpriority="high"/)
    else assert.doesNotMatch(page, /<script/)
    assert.equal(await f.read(entry), source)
    assert.equal(await f.read('vite.config.ts'), config)
    // Change just the Vite config for a host that keys responses by Origin.
    await f.put('vite.config.ts', config.replace('assetTally()', 'assetTally({fonts:{varyOrigin:true}})'))
    run('node', [vite, 'build', '--manifest'], folder)
    const guarded = await f.read('dist/index.html')
    assert.doesNotMatch(guarded, /as="font"/)
    if (framework) assert.match(guarded, /<script fetchpriority="high"/)
    else assert.doesNotMatch(guarded, /<script/)
    assert.equal(await f.read(entry), source)
    await f.put('vite.config.ts', config)
    await containerFixture(f, kind, 'grid')
    const gridSource = await f.read(entry)
    run('node', [vite, 'build', '--manifest'], folder)
    const output = framework
      ? (
          await Promise.all(
            (await readdir(join(folder, 'dist/assets')))
              .filter((x) => x.endsWith('.js'))
              .map((x) => f.read('dist/assets/' + x)),
          )
        ).join('')
      : await f.read('dist/index.html')
    assert.match(output, /384w/)
    assert.match(output, /calc\(50vw - 22px\)/)
    assert.equal(await f.read(entry), gridSource)
    if (framework) {
      await dataFixture(f, kind, 'spread')
      const cards = await f.read('cards.ts')
      run('node', [vite, 'build', '--manifest'], folder)
      const files = await readdir(join(folder, 'dist/assets'))
      const compiled = (
        await Promise.all(files.filter((x) => x.endsWith('.js')).map((x) => f.read('dist/assets/' + x)))
      ).join('')
      assert.match(compiled, /360w/)
      assert.match(compiled, /180px/)
      assert.equal(await f.read('cards.ts'), cards)
      assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|node_modules/)
      await responsiveComponent(f, kind)
      const consumer = await f.read(entry)
      run('node', [vite, 'build', '--manifest'], folder)
      const scripts = (await readdir(join(folder, 'dist', 'assets'))).filter((name) => name.endsWith('.js'))
      const bundle = (await Promise.all(scripts.map((s) => f.read('dist/assets/' + s)))).join('')
      assert.match(bundle, /800w/)
      assert.match(bundle, /100vw/)
      assert.equal(await f.read(entry), consumer)
      assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /\.assettally|node_modules/)
      await componentFixture(f, kind)
      await f.put('barrel.ts', "import photo from './source.png';export {photo};export const label='loaded'")
      await f.put(
        entry,
        (await f.read(entry)).replace(
          "import photo from './source.png'",
          "import {photo,label} from './barrel';console.log(label)",
        ),
      )
      const forwarded = run('node', [vite, 'build', '--manifest'], folder)
      const generated = await readdir(join(folder, 'dist', 'assets'))
      assert.equal(generated.filter((x) => x.endsWith('.webp')).length, 2)
      assert.ok(!generated.some((name) => /source-.*png$/.test(name)), generated.join(', '))
      assert.doesNotMatch(await f.read('dist/.vite/manifest.json'), /source\.png|\.assettally|node_modules/)
      console.log(
        kind,
        'component + barrel',
        forwarded.split('\n').find((l) => l.includes('[AssetTally]')),
      )
      await collectionFixture(f, kind)
      const originalData = await f.read('items.ts')
      run('node', [vite, 'build', '--manifest'], folder)
      const grid = (
        await Promise.all(
          (await readdir(join(folder, 'dist/assets')))
            .filter((p) => p.endsWith('.js'))
            .map((p) => f.read('dist/assets/' + p)),
        )
      ).join('')
      assert.match(grid, /180w/)
      assert.match(grid, /180px/)
      assert.equal(await f.read('items.ts'), originalData)
      assert.equal(await f.read('vite.config.ts'), config)
    }
    // Exercise the optional style transform and critical scheduling via the
    // installed Vite entry point, with the same zero-option consumer config.
    if (kind === 'html') await setupPortraits(f)
    else if (kind === 'vue') await setupLoader(f)
    else {
      await f.put('overlay.css', overlay)
      await f.put(entry, "import './overlay.css'\n" + (await f.read(entry)))
    }
    const consumerSource = await f.read(entry)
    run('node', [vite, 'build'], folder)
    const scheduledHtml = await f.read('dist/index.html')
    if (framework) {
      const css = (
        await Promise.all((await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)))
      ).join('')
      assert.match(css, /translateY|translate\(/)
      assert.doesNotMatch(scheduledHtml, /as="image"[^>]*logo\.png/)
    } else {
      assert.equal((scheduledHtml.match(/loading="lazy"/g) ?? []).length, 2)
      assert.equal((scheduledHtml.match(/as="image"/g) ?? []).length, 1)
      assert.doesNotMatch(scheduledHtml, /<script/)
    }
    assert.equal(await f.read('vite.config.ts'), config)
    assert.equal(await f.read(entry), consumerSource)
    await setupCanvas(f, kind)
    run('node', [vite, 'build'], folder)
    const layer = [
      await f.read('dist/index.html'),
      ...(await Promise.all(
        (await f.files()).filter((x) => x.endsWith('.css')).map((x) => f.read('dist/' + x)),
      )),
    ].join('')
    assert.match(layer, /:only-child/)
    await setupSections(f, kind)
    run('node', [vite, 'build'], folder)
    const sectionOutput = framework
      ? (
          await Promise.all(
            (await f.files()).filter((x) => x.endsWith('.js')).map((x) => f.read('dist/' + x)),
          )
        ).join('')
      : await f.read('dist/index.html')
    // Vite 8 may emit template literals for static props.
    const lazy = sectionOutput.match(/\bloading["'`]?\s*[:=]\s*["'`]lazy["'`]/g) ?? []
    assert.equal(
      lazy.length,
      framework ? 1 : 2,
      sectionOutput.match(/.{0,35}mockup\.svg.{0,85}/g)?.join('\n'),
    )
    assert.equal(await f.read('vite.config.ts'), config)
    const boot = await startup(f, kind)
    const originalBoot = await f.read(boot)
    await f.put('delay.css', styleSample())
    const startupBuild = run('node', [vite, 'build'], folder)
    assert.match(startupBuild, /1 parallel JSON groups/)
    const code = (
      await Promise.all((await f.files()).filter((x) => x.endsWith('.js')).map((x) => f.read('dist/' + x)))
    ).join('')
    assert.ok(
      /\[fetch\([^)]*a\.json[^)]*\),\s*fetch\([^)]*b\.json[^)]*\)\]\.map\(/.test(code),
      kind + ' missing parallel JSON reads',
    )
    const styled = await f.read('dist/index.html')
    assert.match(styled, /<style>[^<]*#app/)
    assert.doesNotMatch(styled, /rel="stylesheet"/)
    assert.equal(await f.read(boot), originalBoot)
    assert.equal(await f.read('vite.config.ts'), config)
    // Exercise the copied URL through the installed plugin with no configuration.
    const png = await screenshot(240, 240, 0.2)
    await f.put('public/card.png', png)
    await f.put('index.html', '<!doctype html><img src="/card.png">')
    run('node', [vite, 'build', '--manifest'], folder)
    assert.ok((await readFile(join(folder, 'dist/card.png'))).length < png.length)
    assert.deepEqual(await readFile(join(folder, 'public/card.png')), png)
    console.log(kind, 'critical resources, layout stability and public copy passed')
  }
  // Simulate a consumer missing the optional native dependency. Only the
  // private installation created by this test is modified.
  const fallback = await fixture('html', join(dir, 'without-sharp'))
  await fallback.put('index.html', '<!doctype html><img src="/hero.png">')
  await fallback.put(
    'vite.config.ts',
    "import assetTally from 'assettally';export default {plugins:[assetTally({report:'detailed'})]}",
  )
  const sharpDir = join(dir, 'node_modules', 'sharp')
  const hidden = join(dir, 'hidden-sharp')
  await rename(sharpDir, hidden)
  try {
    run('node', [vite, 'build'], fallback.root)
    assert.equal(JSON.parse(await fallback.read('.assettally/build.json')).counts.failed, 1)
    assert.match(await fallback.read('dist/index.html'), /src="\/hero\.png"/)
    assert.deepEqual(
      await readFile(join(fallback.root, 'dist/hero.png')),
      await readFile(join(fallback.root, 'public/hero.png')),
    )
  } finally {
    await rename(hidden, sharpDir)
  }
  run('node', [vite, 'build'], fallback.root)
  assert.equal(JSON.parse(await fallback.read('.assettally/build.json')).counts.optimized, 1)
  console.log('Optional Sharp fallback and recovery passed')
  // The verification subpath is usable independently of the optional Vite peer.
  const viteDir = join(dir, 'node_modules', 'vite')
  const inactive = join(dir, 'inactive-vite')
  await writeFile(join(dir, 'standalone.ts'), "import { verify } from 'assettally/verify'; void verify")
  await rename(viteDir, inactive)
  try {
    run(
      'node',
      [
        join(dir, 'node_modules/typescript/bin/tsc'),
        '--module',
        'nodenext',
        '--target',
        'es2022',
        '--noEmit',
        'standalone.ts',
      ],
      dir,
    )
    await writeFile(
      join(dir, 'standalone.mjs'),
      "import {verify} from 'assettally/verify';if(typeof verify!=='function')throw Error('verify')",
    )
    run('node', ['standalone.mjs'], dir)
  } finally {
    await rename(inactive, viteDir)
  }
  console.log('Standalone verification types passed')
  const cli = join('node_modules', '.bin', process.platform === 'win32' ? 'assettally.cmd' : 'assettally')
  assert.match(run(cli, ['--help'], dir), /assettally verify/)
} finally {
  await rm(dir, { recursive: true, force: true })
}
