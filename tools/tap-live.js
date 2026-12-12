// Press the small window of the running Deckbox from the Ulanzi's Linux side and take screenshots.
// Usage: node tools/tap-live.js <outDir> [taps=3] [holdSeconds=0.15]
import { execFileSync } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [outDir = '.', taps = '3', hold = '0.15'] = process.argv.slice(2)
const SERIAL = '90c66c90b3f319ab'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const base = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages')
const ADB = join(base, readdirSync(base).find((d) => d.startsWith('Google.PlatformTools')), 'platform-tools', 'adb.exe')
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a]).toString()
const shot = (name) => execFileSync(process.execPath, [join(import.meta.dirname, 'screenshot.js'), join(outDir, name)], { stdio: 'ignore' })

const SCRIPT = `#!/bin/sh
c=$(printf '\\\\x%02x' "$1")
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x01\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
sleep \${2:-0.15}
printf "\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01\\x00\${c}\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00" > /dev/input/event0
`
const local = join(tmpdir(), 'deckbox-press.sh')
writeFileSync(local, SCRIPT)
adb('push', local, '/tmp/press.sh')
shot('live-0.png')
for (let n = 1; n <= Number(taps); n++) {
  adb('shell', 'sh', '/tmp/press.sh', '30', hold)
  for (const [ms, tag] of [[300, 'a'], [1500, 'b'], [4000, 'c']]) {
    await wait(ms)
    shot(`live-${n}${tag}.png`)
  }
}
adb('shell', 'rm', '-f', '/tmp/press.sh')
