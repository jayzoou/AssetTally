// Bundle the public Babel visitor APIs once at package build time.
// Keep the parser and framework compilers lazy. Preserve bundled licenses.
import { build } from 'vite'

await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: 'src/visitors.ts',
    target: 'node22',
    emptyOutDir: false,
    minify: true,
    license: { fileName: 'visitors.LICENSE.md' },
    rolldownOptions: { output: { entryFileNames: 'visitors.js' } },
  },
})
