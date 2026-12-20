// Disposable lab probe, used to compare SSR output with Vite's dynamic dependency lists.
import { writeFileSync } from 'node:fs'
export function probe() {
  let info = {},
    renders = [],
    hashes = []
  const dump = (label, bundle) => {
    const rows = Object.values(bundle).map((c) =>
      c.type === 'chunk'
        ? {
            file: c.fileName,
            pre: c.preliminaryFileName,
            id: c.facadeModuleId,
            modules: c.moduleIds.filter((m) => m.includes('.css')),
            entry: c.isEntry,
            dynamic: c.isDynamicEntry,
            imports: c.imports,
            dyn: c.dynamicImports,
            css: [...(c.viteMetadata?.importedCss ?? [])],
            marker: c.code.includes('__VITE_PRELOAD__'),
            deps: c.code.includes('__vite__mapDeps'),
          }
        : { file: c.fileName, origin: c.originalFileNames },
    )
    writeFileSync('probe-' + label + '.json', JSON.stringify({ info, renders, hashes, rows }))
  }
  return [
    {
      name: 'probe-early',
      enforce: 'pre',
      configResolved(c) {
        info = c.plugins
          .filter((p) => p.generateBundle || p.renderChunk)
          .map((p) => [
            p.name,
            p.generateBundle?.order || !!p.generateBundle,
            p.renderChunk?.order || !!p.renderChunk,
          ])
      },
      renderChunk: {
        order: 'post',
        handler(code, c) {
          if (c.viteMetadata?.importedCss?.size) renders.push([c.fileName, ...c.viteMetadata.importedCss])
        },
      },
      augmentChunkHash(c) {
        if (c.viteMetadata?.importedCss?.size) hashes.push([c.fileName, ...c.viteMetadata.importedCss])
      },
      generateBundle: {
        order: 'pre',
        handler(_, b) {
          dump('pre', b)
        },
      },
    },
    {
      name: 'probe-late',
      enforce: 'post',
      generateBundle(_, b) {
        dump('late', b)
      },
    },
    {
      name: 'probe-last',
      enforce: 'post',
      generateBundle: {
        order: 'post',
        handler(_, b) {
          dump('end', b)
        },
      },
    },
  ]
}
