// Can a partial update switch the small window from an image back to a native mode (clock)?
// Usage: node tools/test-native-partial.js <outDir>
import { createCanvas } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { D200 } from '../src/device.js'
import { SMALL_WINDOW, SmallWindowMode } from '../src/protocol.js'
import { renderKey } from '../src/render.js'

const outDir = process.argv[2] ?? '.'
const shot = (name) => execFileSync(process.execPath, [join(import.meta.dirname, 'screenshot.js'), join(outDir, name)], { stdio: 'ignore' })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const img = createCanvas(SMALL_WINDOW.width, SMALL_WINDOW.height)
const x = img.getContext('2d')
x.fillStyle = '#047857'
x.fillRect(0, 0, img.width, img.height)
x.fillStyle = '#fff'
x.font = 'bold 70px "Segoe UI"'
x.fillText('IMAGEN', 80, 120)

const deck = await D200.open()
const keys = []
for (let i = 0; i < 13; i++) keys.push({ col: i % 5, row: Math.floor(i / 5), iconPng: await renderKey({ icon: 'ui:play', small: `K${i}`, style: 'dark', bg: '#64748b' }) })

await deck.setButtons(keys, { smallWindowMode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
await deck.setSmallWindow({ mode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
await wait(1000)
shot('n1-clock.png')

await deck.setButtons([], { partial: true, smallWindowMode: SmallWindowMode.BACKGROUND, backgroundPng: img.toBuffer('image/png') })
await deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND })
await wait(500)
shot('n2-image.png')

await deck.setButtons([], { partial: true, smallWindowMode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
await deck.setSmallWindow({ mode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
await wait(500)
shot('n3-back-to-clock.png')
console.log('done')
await deck.close()
process.exit(0)
