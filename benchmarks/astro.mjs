// Run with a separate directory containing astro@7.3.3 and the packed plugin.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const dir = resolve(process.argv[2])
for (const path of ['src', 'dist', 'astro.config.mjs', 'final.json'])
  assert.ok(!existsSync(join(dir, path)), 'Use a new dedicated fixture directory')
mkdirSync(join(dir, 'src/pages'), { recursive: true })
writeFileSync(
  join(dir, 'src/pages/index.astro'),
  `<!doctype html><html><head><meta charset="utf-8"/></head><body><main>Static</main></body></html><style>main{color:red}</style>`,
)
writeFileSync(
  join(dir, 'astro.config.mjs'),
  `import {defineConfig} from 'astro/config'
import {fileURLToPath} from 'node:url'
import {writeFileSync} from 'node:fs'
import assetTally, {optimizeStaticPages} from 'assettally'
export default defineConfig({build:{inlineStylesheets:'never'},vite:{plugins:[assetTally({report:'detailed'})]},integrations:[{
name:'inspect-final-pages',hooks:{'astro:build:done':async({dir})=>{
const report=await optimizeStaticPages(fileURLToPath(dir))
writeFileSync('final.json',JSON.stringify(report))
}}}]})`,
)
execFileSync(join(dir, 'node_modules/.bin/astro'), ['build'], {
  cwd: dir,
  env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
  stdio: 'inherit',
})
const read = (file) => readFileSync(join(dir, file), 'utf8')
const final = JSON.parse(read('final.json'))
console.log(final)
assert.equal(final.generator, 'astro')
assert.equal(final.applied, 1)
assert.match(read('dist/index.html'), /<style data-assettally>/)
assert.doesNotMatch(read('dist/index.html'), /<script/)
