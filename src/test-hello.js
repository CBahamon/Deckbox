// Step 1 smoke test: paint all keys, show the clock, log presses and knob turns.
// Usage: node src/test-hello.js [seconds]
import { D200 } from './device.js'
import { COLS, ROWS, SmallWindowMode } from './protocol.js'
import { renderKey } from './render.js'

const seconds = Number(process.argv[2] ?? 120)
const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#64748b', '#0ea5e9', '#84cc16', '#f43f5e']

const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a)

const deck = await D200.open()
log('D200 abierto')
deck.on('info', (i) => log('info del dispositivo:', i))
deck.on('error', (e) => log('ERROR:', e.message))
deck.on('disconnect', () => log('desconectado'))

const pressed = new Set()
const buttons = []
let n = 0
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    if (row === 2 && col === 4) continue // covered by the 2-cell small window (3_2)
    if (row === 2 && col === 3) continue // the small window itself
    const idx = row * COLS + col
    buttons.push({ col, row, idx, iconPng: await renderKey({ bg: COLORS[n % COLORS.length], big: String(n + 1), small: `${col},${row}` }) })
    n++
  }
}

await deck.setBrightness(80)
await deck.setButtons(buttons, { smallWindowMode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
await deck.setSmallWindow({ mode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY })
log(`enviadas ${buttons.length} teclas + reloj. Presiona teclas y gira la perilla...`)

deck.on('input', async (e) => {
  log(`ENTRADA tipo=${e.type} index=${e.index} accion=${e.action} state=${e.state}`)
  if (e.type === 'button' && e.action === 'press') pressed.add(e.index)
})

const keepAlive = setInterval(() => {
  deck.setSmallWindow({ mode: SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY }).catch((e) => log('keepalive fallo', e.message))
}, 5000)

setTimeout(async () => {
  clearInterval(keepAlive)
  log(`FIN. teclas distintas presionadas: ${[...pressed].sort((a, b) => a - b).join(', ') || 'ninguna'}`)
  await deck.close()
  process.exit(0)
}, seconds * 1000)
