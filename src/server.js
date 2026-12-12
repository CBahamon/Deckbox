// Tiny local control API, so other apps (PhoneBox shortcuts on the phone, the YouTube Music extension) can drive
// the deck. Listens on 127.0.0.1 only: nothing outside this PC can reach it.
//   POST /page/<name>        main | game
//   POST /theme/next         cycle Dark / Neon / Flat
//   POST /brightness/next    cycle 30 / 60 / 100 %
//   POST /ytm/state          the extension's report (JSON body); answers with commands for it
//   POST /ytm-queue/<n>      play song n of the queue      (phone)
//   POST /ytm-list/<n>       play saved playlist n          (phone)
//   GET  /state              current page, theme, brightness
import { createServer } from 'node:http'

export const CONTROL_PORT = Number(process.env.DECKBOX_PORT ?? 8791)
const MAX_BODY = 512 * 1024

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      try {
        resolve(text ? JSON.parse(text) : null)
      } catch {
        resolve(null)
      }
    })
    req.on('error', reject)
  })
}

/**
 * Start listening; resolves once the port is ours. The port doubles as a single-instance lock, so call this
 * before touching the deck: a second Deckbox exits (code 3) without disturbing the first one.
 * @param {Record<string, (arg?: string, body?: any) => any>} handlers  keys like 'page', 'theme', 'ytm', 'state'
 */
export function startControlServer(handlers, log) {
  let resolveReady
  const ready = new Promise((r) => (resolveReady = r))
  const server = createServer(async (req, res) => {
    const [, action, arg] = new URL(req.url, 'http://x').pathname.split('/')
    const handler = handlers[action]
    const allowed = req.method === 'POST' || (req.method === 'GET' && action === 'state')
    if (!handler || !allowed) {
      res.writeHead(404).end()
      return
    }
    try {
      const body = req.method === 'POST' ? await readBody(req) : null
      const out = await handler(arg ? decodeURIComponent(arg) : undefined, body)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out ?? { ok: true }))
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }))
    }
  })
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      // the port doubles as a single-instance lock: another Deckbox already drives the deck
      log(`otro Deckbox ya está corriendo (puerto ${CONTROL_PORT} ocupado); saliendo`)
      process.exit(3)
    }
    log(`servidor de control no disponible (${e.code ?? e.message})`)
    resolveReady(server) // Deckbox still works without it, only the phone's Ulanzi buttons don't
  })
  server.listen(CONTROL_PORT, '127.0.0.1', () => {
    log(`control local en http://127.0.0.1:${CONTROL_PORT}`)
    resolveReady(server)
  })
  return ready
}
