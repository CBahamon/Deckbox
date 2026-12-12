// Try Deckbox's launcher:
//   node tools/try-launch.js <target> [args...]     open a program / URL / protocol
//   node tools/try-launch.js --focus discord.exe    bring a running program to the front
import { launch } from '../src/launch.js'
import { focusApp, windowsOf } from '../src/win.js'

const [first, ...rest] = process.argv.slice(2)
if (first === '--focus') {
  console.log('windows:', windowsOf(rest[0]).length, '| focused:', focusApp(rest[0]))
} else {
  await launch(first, rest)
  console.log('started:', first, rest.join(' '))
}
