// Map the Ulanzi's keypad codes (Linux side) to the key index the PC receives (stop Deckbox first).
// Presses each keypad code by writing input events into /dev/input/event0 over adb, and records what arrives.
// Usage: node tools/key-map.js
import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { D200 } from '../src/device.js'
import { SmallWindowMode } from '../src/protocol.js'

const SERIAL = '90c66c90b3f319ab'
const CODES = [7, 8, 9, 10, 11, 12, 13, 14, 15, 29, 30, 31, 33, 34] // from evtest
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function adb(...args) {
  const base = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages')
  const dir = readdirSync(base).find((d) => d.startsWith('Google.PlatformTools'))
  return execFileSync(join(base, dir, 'platform-tools', 'adb.exe'), ['-s', SERIAL, ...args]).toString()
}

// One key press + release as raw 32-bit input_event structs (timeval 8 bytes, type, code, value), with SYN reports.
const SCRIPT = `#!/bin/sh
c=$(printf '\\\\x%02x' "$1")
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x01\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
sleep 0.15
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
`
const local = join(tmpdir(), 'deckbox-press.sh')
writeFileSync(local, SCRIPT)
adb('push', local, '/tmp/press.sh')

const deck = await D200.open()
let got = []
deck.on('input', (e) => got.push(e))
const keepAlive = setInterval(() => deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND }).catch(() => {}), 3000)

const map = {}
for (const code of CODES) {
  got = []
  adb('shell', 'sh', '/tmp/press.sh', String(code))
  await wait(900)
  const press = got.find((e) => e.action === 'press')
  map[code] = press ? press.index : null
  console.log(`código ${code} -> tecla ${press ? press.index : '(nada)'}${press ? ` (state ${press.state})` : ''}`)
}
clearInterval(keepAlive)
adb('shell', 'rm', '-f', '/tmp/press.sh')
await deck.close()
console.log(JSON.stringify(map))
process.exit(0)
