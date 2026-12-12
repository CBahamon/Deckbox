// What happens on the small window when it's tapped? (stop Deckbox first)
// Puts an image there, presses the small window from the Linux side (keypad code 30), takes screenshots.
// Usage: node tools/test-tap.js <outDir> [variant]
//   variant: none | full (resend the whole page after the tap) | mode (send SET_SMALL_WINDOW mode 2 after the tap)
import { createCanvas } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { D200 } from '../src/device.js'
import { SMALL_WINDOW, SmallWindowMode } from '../src/protocol.js'
import { renderKey } from '../src/render.js'

const [outDir = '.', variant = 'none', hold = '0.15'] = process.argv.slice(2)
const SERIAL = '90c66c90b3f319ab'
const SMALL_CODE = 30
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function adbPath() {
  const base = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages')
  return join(base, readdirSync(base).find((d) => d.startsWith('Google.PlatformTools')), 'platform-tools', 'adb.exe')
}
const adb = (...a) => execFileSync(adbPath(), ['-s', SERIAL, ...a]).toString()
const shot = (name) =>
  execFileSync(process.execPath, [join(import.meta.dirname, 'screenshot.js'), join(outDir, name)], { stdio: 'ignore' })

const SCRIPT = `#!/bin/sh
c=$(printf '\\\\x%02x' "$1")
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x01\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
sleep \${2:-0.15}
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
`
const local = join(tmpdir(), 'deckbox-press.sh')
writeFileSync(local, SCRIPT)
adb('push', local, '/tmp/press.sh')

const img = createCanvas(SMALL_WINDOW.width, SMALL_WINDOW.height)
const x = img.getContext('2d')
x.fillStyle = '#7c3aed'
x.fillRect(0, 0, img.width, img.height)
x.fillStyle = '#fff'
x.font = 'bold 60px "Segoe UI"'
x.fillText('NUESTRA', 60, 120)
const background = img.toBuffer('image/png')

const deck = await D200.open()
const keys = []
for (let i = 0; i < 13; i++) keys.push({ col: i % 5, row: Math.floor(i / 5), iconPng: await renderKey({ icon: 'ui:play', small: `K${i}`, style: 'dark', bg: '#64748b' }) })
const page = () => deck.setButtons(keys, { smallWindowMode: SmallWindowMode.BACKGROUND, backgroundPng: background })
const keepAlive = setInterval(() => deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND }).catch(() => {}), 3000)

deck.on('input', async (e) => {
  if (e.index !== 13 || e.action !== 'press') return
  console.log(`toque recibido, state=${e.state}`)
  if (variant === 'full') await page()
  if (variant === 'mode') await deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND })
})

await page()
await deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND })
await wait(1500)
shot(`tap-${variant}-0-antes.png`)
for (let n = 1; n <= 3; n++) {
  adb('shell', 'sh', '/tmp/press.sh', String(SMALL_CODE), hold)
  await wait(700)
  shot(`tap-${variant}-${n}a.png`)
  await wait(3500)
  shot(`tap-${variant}-${n}b.png`)
}
clearInterval(keepAlive)
adb('shell', 'rm', '-f', '/tmp/press.sh')
await deck.close()
process.exit(0)
