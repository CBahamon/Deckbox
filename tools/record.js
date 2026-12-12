// Screenshot the Ulanzi again and again (about one per second) to catch something brief, plus Deckbox's log lines.
// Usage: node tools/record.js <outDir> [seconds=90]
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const [outDir = '.', seconds = '90'] = process.argv.slice(2)
const end = Date.now() + Number(seconds) * 1000
let n = 0
while (Date.now() < end) {
  const name = `rec-${String(n++).padStart(3, '0')}-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png`
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, 'screenshot.js'), join(outDir, name)], { stdio: 'ignore' })
  } catch {}
}
console.log(`${n} capturas`)
