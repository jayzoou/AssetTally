import { install, worker } from './css-replay-worker.mjs'
import { rulesBridge } from './css-replay-rules.mjs'
// Narrow experiment for the local fixture. Don't change the app or perform late JS rewrites.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const digest = (body) => createHash('sha256').update(body).digest('hex')
const tag = (name) => '<link rel="stylesheet" href="/' + name + '">'
export function replay(group) {
  const report = JSON.parse(readFileSync('../a/.assettally/build.json'))
  const composites = report.staticPages.cssMapping.composites
  assert.equal(composites.length, 1)
  const { file, parts, pages } = composites[0]
  const names = parts.map((p) => p.file)
  const original = (f) => readFileSync('../a/dist/' + f, 'utf8')
  for (const name of [file, ...names]) {
    assert.match(name, /^assets\/[\w-]+\.css$/)
    assert.doesNotMatch(
      original(name),
      /@(?:import|layer|namespace|charset|font-face)|url\(|<\/style|sourceMappingURL/i,
    )
  }
  assert.equal(original(file).trim(), names.map((k) => original(k).trim()).join(''))
  const plugins = []
  if (group === 'j') plugins.push(rulesBridge(file, JSON.parse(readFileSync('ranges.json'))))
  plugins.push({
    name: 'css-replay-lab',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (this.environment.name !== 'client') return
        const read = (k) => Buffer.from(bundle[k].source).toString()
        for (const k of [file, ...names]) assert.equal(read(k), original(k))
        const emit = (ext, source) => {
          const name = 'assets/replay-' + digest(source).slice(0, 16) + '.' + ext
          this.emitFile({ type: 'asset', fileName: name, source })
          return name
        }
        let html
        if (group === 'c')
          html = names.map((n) => tag(n + '#ssg').replace('<link ', '<link crossorigin ')).join('')
        if (group === 'f') html = names.map((n) => tag(n + '#ssg')).join('')
        if (group === 'i' || group === 'p') {
          const wrapper = emit('css', names.map((n) => '@import "/' + n + '";').join(''))
          html =
            (group === 'p'
              ? names.map((n) => '<link rel="preload" as="style" href="/' + n + '">').join('')
              : '') + tag(wrapper)
        }
        if (group === 'j') html = tag(file)
        if (group === 'w') {
          const source = Buffer.from(original(file))
          const plan = { url: '/' + file, digest: digest(source), parts: {} }
          for (const n of names) {
            const text = original(n),
              body = Buffer.from(text.trimEnd()),
              start = source.indexOf(body)
            assert.ok(start >= 0)
            const end = start + body.length,
              suffix = text.slice(text.trimEnd().length)
            assert.equal(source.subarray(start, end).toString() + suffix, text)
            plan.parts['/' + n] = [start, end, suffix]
          }
          const sw = '(' + worker.toString() + ')(' + JSON.stringify(plan) + ')'
          const name = 'replay-' + digest(sw).slice(0, 16) + '.js'
          this.emitFile({ type: 'asset', fileName: name, source: sw })
          const reg = emit('js', '(' + install.toString() + ')("/' + name + '")')
          html = tag(file) + '<script defer src="/' + reg + '"></script>'
        }
        assert.ok(html)
        const changed = []
        for (const [route, path] of Object.entries(JSON.parse(read('sidepages.json')).pages)) {
          const doc = read(path)
          if (!doc.includes(tag(file))) continue
          assert.ok(names.every((k) => !doc.includes(tag(k))))
          bundle[path].source = doc.replace(tag(file), html)
          changed.push(route)
        }
        assert.equal(changed.length, pages)
        writeFileSync('replay.json', JSON.stringify({ group, file, names, html, changed }, null, 2))
      },
    },
  })
  return plugins
}
