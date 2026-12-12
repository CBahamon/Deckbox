// Relays the YouTube Music page's report to Deckbox (127.0.0.1 only) and hands back Deckbox's commands.
// The page itself can't call the PC directly (Chrome blocks web pages from reaching localhost); the extension can.
const DECKBOX = 'http://127.0.0.1:8791/ytm/state'

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'state') return false
  fetch(DECKBOX, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(msg.state),
  })
    .then((r) => (r.ok ? r.json() : { commands: [] }))
    .then((out) => reply({ commands: out?.commands ?? [] }))
    .catch(() => reply({ commands: [], offline: true })) // Deckbox not running: try again next time
  return true // the reply comes asynchronously
})
