import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'

/**
 * Open something like Win+R would:
 *  - an absolute path to a program -> started directly (no shell quoting involved)
 *  - anything else (chrome, brave, steam://…, https://…) -> `cmd /c start`, which resolves App Paths and protocols
 * @returns {Promise<void>} rejects if the process could not be started
 */
export function launch(target, args = []) {
  return new Promise((resolve, reject) => {
    let child
    if (isAbsolute(target) && existsSync(target)) {
      child = spawn(target, args, { detached: true, stdio: 'ignore' })
    } else {
      // start's first quoted argument is the window title, hence the empty "".
      const quote = (s) => (/[\s&^|<>()]/.test(s) ? `"${s.replace(/"/g, '')}"` : s)
      const line = ['start', '""', quote(target), ...args.map(quote)].join(' ')
      child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      })
    }
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
