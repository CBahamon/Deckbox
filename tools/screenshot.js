// Screenshot of the D200 screen via adb (the deck runs Linux with a 720x1280 32-bit framebuffer).
// Usage: node tools/screenshot.js out.png [adbSerial]
import { createCanvas } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [out = 'deck.png', serial = '90c66c90b3f319ab'] = process.argv.slice(2)

function findAdb() {
  const base = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages')
  const dir = readdirSync(base).find((d) => d.startsWith('Google.PlatformTools'))
  return dir ? join(base, dir, 'platform-tools', 'adb.exe') : 'adb'
}

const W = 720
const H = 1280
// The deck's old adbd has no exec-out: copy the frame to its RAM disk (/tmp) and pull it.
const adb = findAdb()
const dir = mkdtempSync(join(tmpdir(), 'deckshot-'))
const local = join(dir, 'fb.raw')
execFileSync(adb, ['-s', serial, 'shell', 'cat /dev/fb0 > /tmp/deckbox-fb.raw'])
execFileSync(adb, ['-s', serial, 'pull', '/tmp/deckbox-fb.raw', local], { stdio: 'ignore' })
execFileSync(adb, ['-s', serial, 'shell', 'rm -f /tmp/deckbox-fb.raw'])
const frame = readFileSync(local).subarray(0, W * H * 4)
rmSync(dir, { recursive: true, force: true })

// fb0 is BGRA; the panel is mounted rotated, so turn it to landscape (1280x720)
const canvas = createCanvas(H, W)
const ctx = canvas.getContext('2d')
const img = ctx.createImageData(H, W)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const s = (y * W + x) * 4
    // rotate 90° clockwise: (x, y) -> (H - 1 - y, x)
    const d = (x * H + (H - 1 - y)) * 4
    img.data[d] = frame[s + 2]
    img.data[d + 1] = frame[s + 1]
    img.data[d + 2] = frame[s]
    img.data[d + 3] = 255
  }
}
ctx.putImageData(img, 0, 0)
writeFileSync(out, canvas.toBuffer('image/png'))
console.log('wrote', out)
