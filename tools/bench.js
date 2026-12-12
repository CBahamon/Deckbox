// Measure how long the D200 takes for full vs partial updates. Usage: node tools/bench.js
import { D200 } from '../src/device.js'
import { SmallWindowMode } from '../src/protocol.js'
import { renderKey } from '../src/render.js'
import { buildButtonZip } from '../src/zip.js'

const deck = await D200.open()
const keys = []
for (let i = 0; i < 13; i++) keys.push({ col: i % 5, row: Math.floor(i / 5), iconPng: await renderKey({ icon: 'ui:play', small: `K${i}`, bg: '#334155' }) })

const time = async (label, fn) => {
  const t = performance.now()
  await fn()
  console.log(label.padEnd(44), `${Math.round(performance.now() - t)} ms`)
}

const fullZip = await buildButtonZip(keys, { smallWindowMode: SmallWindowMode.DIGITAL_TIME })
console.log('full zip size', fullZip.length, 'bytes =', Math.ceil(fullZip.length / 1024), 'packets')

await time('full page (13 keys)', () => deck.setButtons(keys, { smallWindowMode: SmallWindowMode.DIGITAL_TIME }))
await new Promise((r) => setTimeout(r, 800))
await time('full page again', () => deck.setButtons(keys, { smallWindowMode: SmallWindowMode.DIGITAL_TIME }))
await new Promise((r) => setTimeout(r, 800))

const one = [{ col: 0, row: 0, iconPng: await renderKey({ icon: 'ui:volume-2', small: 'PARCIAL', bg: '#dc2626' }) }]
await time('partial: 1 key', () => deck.setButtons(one, { partial: true, smallWindowMode: SmallWindowMode.DIGITAL_TIME }))
await new Promise((r) => setTimeout(r, 1500))
await time('small window text only (keep-alive)', () => deck.setSmallWindow({ mode: SmallWindowMode.STATS, cpu: 50, mem: 50, gpu: 50 }))
await new Promise((r) => setTimeout(r, 1500))
await deck.close()
process.exit(0)
