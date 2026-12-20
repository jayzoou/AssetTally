import sharp from 'sharp'

// A dense texture next to a flat area makes both the pixel cost and
// incremental savings stable without shipping any site assets.
export async function screenshot(width = 2400, height = 1200, fraction = 0.24, compressionLevel = 0) {
  const data = Buffer.alloc(width * height * 3, 220)
  let seed = 123
  for (let i = 0; i < data.length * fraction; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = seed >>> 24
  }
  return sharp(data, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel })
    .toBuffer()
}
export const cover = {
  source: 'tailwind',
  basis: 'viewport-bound',
  sizes: 'max(1px, calc(102vw - 5.1rem))',
  coverScale: 1.02,
  coverGutter: 5,
  cappedCover: true,
  reserve: true,
}
