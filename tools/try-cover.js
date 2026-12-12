// Find a game's cover like Deckbox does: node tools/try-cover.js "<exe path>" "<name>" [out.jpg]
import { writeFileSync } from 'node:fs'
import { coverFor, gameName } from '../src/game.js'

const [path, title, out] = process.argv.slice(2)
const name = gameName(title, path)
const t = performance.now()
const { cover, source } = await coverFor(path, name)
console.log(`${name}: portada de "${source}" en ${Math.round(performance.now() - t)} ms, ${cover ? Math.round(cover.length / 1024) : 0} KB`)
if (cover && out) writeFileSync(out, Buffer.from(cover.split(',')[1], 'base64'))
