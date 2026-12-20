import test from 'node:test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium, firefox, webkit } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { screenshot } from './p15.fixture.mjs'
import sharp from 'sharp'

if (process.platform === 'darwin') process.env.TMPDIR = '/private/tmp'
const selected = process.env.ASSETTALLY_BROWSER ?? 'chromium'
for (const engine of [chromium, webkit, firefox]) {
  if (selected !== 'all' && selected !== engine.name()) continue
  test(
    engine.name() + ' loads only the intended thumbnail for a 2x square, with a high-resolution fallback',
    async (t) => {
      const f = await fixture('vue')
      t.after(f.clean)
      await f.put('bg.css', '')
      await f.put(
        'public/hero.png',
        await sharp(await screenshot(256, 256, 0.32))
          .withIccProfile('srgb')
          .png({ compressionLevel: 0 })
          .toBuffer(),
      )
      await f.put(
        'App.vue',
        `<script setup>import Card from './Card.vue'
 import Row from './Row.vue'</script><template><Row><Card card-image="/hero.png"/></Row></template>`,
      )
      await f.put(
        'Row.vue',
        `<template><section><slot/></section></template><style>:root{--size:158px}@media (max-width: 600px){:root{--size:98px}}</style>`,
      )
      await f.put(
        'Card.vue',
        `<script setup>import Picture from './Picture.vue'
 defineProps({cardImage:String})</script><template><div class="circle"><Picture :src="cardImage"/></div></template>
 <style scoped>.circle{width:var(--size);height:var(--size)}.circle .frame{width:100%;height:100%}</style>`,
      )
      await f.put(
        'Picture.vue',
        `<script setup>defineProps({src:String})</script><template><div class="frame"><img :src="src"/></div></template><style scoped>img{width:100%;height:100%}</style>`,
      )
      const result = await f.run({ images: {} })
      const row = result.references.find((x) => x.asset === 'public/hero.png')
      assert.deepEqual(row.widths, [196])
      assert.ok(row.replacementBytes && row.variantsBytes + row.replacementBytes <= row.publicBudget)
      const server = await preview({
        root: f.root,
        configFile: false,
        preview: { host: '127.0.0.1', port: 0 },
      })
      t.after(() => server.close())
      const browser = await engine.launch(engine === chromium ? { chromiumSandbox: true } : {})
      t.after(() => browser.close())
      for (const dpr of [2, 3]) {
        const page = await browser.newPage({ viewport: { width: 390, height: 823 }, deviceScaleFactor: dpr })
        try {
          const urls = []
          page.on('request', (r) => {
            if (r.resourceType() === 'image') urls.push(r.url())
          })
          await page.goto(server.resolvedUrls.local[0])
          const current = await page.locator('img').evaluate(async (el) => {
            await el.decode()
            return el.currentSrc
          })
          const bytes = dpr === 2 ? row.variantsBytes : row.replacementBytes
          assert.ok(current.endsWith('/' + result.optimizedFiles.find((x) => x.bytes === bytes).path))
          assert.deepEqual(urls, [current])
        } finally {
          await page.close()
        }
      }
      const tight = await f.run({ images: { maxPublicBytes: row.replacementBytes + 100 } })
      const fallback = tight.references.find((x) => x.asset === 'public/hero.png')
      assert.equal(fallback.replacementBytes, row.replacementBytes)
      assert.equal(fallback.widths?.length ?? 0, 0)
      assert.equal(tight.encoded, 0)
      assert.ok(tight.publicBudgetSkips >= 1)
    },
  )
}
