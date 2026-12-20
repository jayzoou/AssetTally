import { readSmall as readFile } from './cache-files.js'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { stat } from 'node:fs/promises'
import { fingerprint } from './analysis-cache.js'

// Avoid loading a native codec just to read already verified cache entries.
// Recognize only known prebuilt Sharp 0.35 packages. Custom
// and unfamiliar installations use Sharp's actual version API every time.
export async function installationKey() {
  try {
    const entry = createRequire(import.meta.url).resolve('sharp')
    const dir = dirname(dirname(entry))
    const local = createRequire(entry)
    if (!['darwin', 'linux', 'win32'].includes(process.platform)) return
    // Use the resolver from Sharp itself. Both libc packages can be
    // installed at once in a cross-platform node_modules tree.
    const libc = process.platform === 'linux' ? local('detect-libc').familySync() : undefined
    if (process.platform === 'linux' && libc !== 'glibc' && libc !== 'musl') return
    const platform = process.platform + (libc === 'musl' ? 'musl' : '') + '-' + process.arch
    const pkg = join(dir, 'package.json')
    const { name, version } = JSON.parse(await readFile(pkg, 'utf8'))
    if (name !== 'sharp' || !/^0\.35\.\d+$/.test(version)) return
    try {
      await stat(join(dir, 'src/build/Release'))
      return
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return
    }
    const wrapper = local.resolve('@img/sharp-' + platform + '/sharp.node')
    const binding = join(dirname(wrapper), 'lib', 'sharp-' + platform + '-' + version + '.node')
    // Windows ships both libvips DLLs in the binding package itself.
    const windows = process.platform === 'win32'
    const lib = (windows ? '@img/sharp-' : '@img/sharp-libvips-') + platform
    const versions = local.resolve(lib + '/versions')
    const binaries = []
    if (windows) {
      const { vips } = JSON.parse(await readFile(versions, 'utf8'))
      if (typeof vips !== 'string' || !/^\d+\.\d+\.\d+$/.test(vips)) return
      binaries.push(
        join(dirname(binding), 'libvips-42.dll'),
        join(dirname(binding), 'libvips-cpp-' + vips + '.dll'),
      )
    } else binaries.push(local.resolve(lib + '/binary'))
    const files = [entry, pkg, wrapper, binding, ...binaries, versions]
    const stamps = await Promise.all(
      files.map(async (path) => {
        const info = await stat(path, { bigint: true })
        if (!info.isFile() || !info.size) throw Error('Invalid binary')
        return [path, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
      }),
    )
    return fingerprint(JSON.stringify(['codec-v1', platform, version, stamps]))
  } catch {
    return
  }
}
