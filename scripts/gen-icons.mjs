// Generates the PWA icons as PNGs with zero dependencies (hand-rolled PNG
// encoder over node:zlib). Four Ludo tokens on a dark rounded tile.
// Run: npm run icons

import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons')

// ---------------------------------------------------------------- png encode
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------------------------------------------------------------- drawing
const TOKENS = [
  [0xef, 0x44, 0x44],
  [0x22, 0xc5, 0x5e],
  [0xf2, 0xc1, 0x1f],
  [0x3b, 0x82, 0xf6],
]
const BG = [0x13, 0x1c, 0x38]

/** coverage-sampled icon: dark rounded tile + 4 token circles (2x2). */
function draw(size, { spread, radius, cornerFrac, fullBleed }) {
  const rgba = Buffer.alloc(size * size * 4)
  const S = 3 // supersampling
  const corner = size * cornerFrac
  const centers = [
    [size / 2 - spread, size / 2 - spread],
    [size / 2 + spread, size / 2 - spread],
    [size / 2 - spread, size / 2 + spread],
    [size / 2 + spread, size / 2 + spread],
  ]
  const inTile = (x, y) => {
    if (fullBleed) return true
    const cx = Math.max(corner - x, x - (size - corner), 0)
    const cy = Math.max(corner - y, y - (size - corner), 0)
    return cx * cx + cy * cy <= corner * corner
  }
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = px + (sx + 0.5) / S
          const y = py + (sy + 0.5) / S
          if (!inTile(x, y)) continue
          let col = BG
          for (let i = 0; i < 4; i++) {
            const dx = x - centers[i][0]
            const dy = y - centers[i][1]
            const d = Math.sqrt(dx * dx + dy * dy)
            if (d <= radius) {
              const rim = d > radius * 0.86
              const gloss = dx < -radius * 0.15 && dy < -radius * 0.15 && d < radius * 0.62
              col = TOKENS[i].map((c) => (rim ? c * 0.72 : gloss ? Math.min(255, c * 1.25 + 25) : c))
              break
            }
          }
          r += col[0]
          g += col[1]
          b += col[2]
          a += 255
        }
      }
      const n = S * S
      const o = (py * size + px) * 4
      rgba[o] = r / n
      rgba[o + 1] = g / n
      rgba[o + 2] = b / n
      rgba[o + 3] = a / n
    }
  }
  return encodePng(size, rgba)
}

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'icon-512.png'), draw(512, { spread: 118, radius: 88, cornerFrac: 0.22 }))
writeFileSync(join(OUT, 'icon-192.png'), draw(192, { spread: 44, radius: 33, cornerFrac: 0.22 }))
writeFileSync(
  join(OUT, 'maskable-512.png'),
  draw(512, { spread: 92, radius: 66, cornerFrac: 0, fullBleed: true }),
)
writeFileSync(
  join(OUT, 'apple-touch-icon.png'),
  draw(180, { spread: 41, radius: 31, cornerFrac: 0, fullBleed: true }),
)
console.log('icons written to', OUT)
