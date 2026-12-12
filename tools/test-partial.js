// Does a partial update change only the keys sent, and can it change the small window alone?
// Usage: node tools/test-partial.js <outDir>
import { createCanvas } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { D200 } from '../src/device.js'
import { SMALL_WINDOW, SmallWindowMode } from '../src/protocol.js'
import { renderKey } from '../src/render.js'

const outDir = process.argv[2] ?? '.'
const shot = (name) => execFileSync(process.execPath, [join(import.meta.dirname, 'screenshot.js'), join(outDir, name)], { stdio: 'inherit' })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function bar(text, color) {
  const c = createCanvas(SMALL_WINDOW.width, SMALL_WINDOW.height)
  const x = c.getContext('2d')
  x.fillStyle = color
  x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = '#fff'
  x.font = 'bold 70px "Segoe UI"'
  x.textAlign = 'center'
  x.textBaseline = 'middle'
  x.fillText(text, c.width / 2, c.height / 2)
  return c.toBuffer('image/png')
}

const deck = await D200.open()
const keys = []
for (let i = 0; i < 13; i++) keys.push({ col: i % 5, row: Math.floor(i / 5), iconPng: await renderKey({ icon: 'ui:play', small: `K${i}`, bg: '#334155' }) })

await deck.setButtons(keys, { smallWindowMode: SmallWindowMode.BACKGROUND, backgroundPng: bar('FULL', '#1d4ed8') })
await wait(1500)
shot('p1-full.png')

const t = performance.now()
await deck.setButtons([{ col: 0, row: 0, iconPng: await renderKey({ icon: 'ui:volume-2', small: 'PARCIAL', bg: '#dc2626' }) }], {
  partial: true,
  smallWindowMode: SmallWindowMode.BACKGROUND,
  backgroundPng: bar('PARCIAL 64%', '#047857'),
})
console.log('partial sent in', Math.round(performance.now() - t), 'ms')
await wait(300)
shot('p2-partial-300ms.png')
await wait(1200)
shot('p3-partial-1500ms.png')

// keys only: the small window must stay as it is
await deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND })
await deck.setButtons([{ col: 4, row: 0, iconPng: await renderKey({ icon: 'ui:mic', small: 'SOLO TECLA', bg: '#7c3aed' }) }], {
  partial: true,
  smallWindowMode: null,
})
await wait(600)
shot('p4-keys-only.png')
await deck.close()
process.exit(0)
