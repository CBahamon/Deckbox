// Client for the local PhoneBox agent (http://127.0.0.1:8765). Calls from this PC need no key.
// PhoneBox does the Windows work (audio, media sessions, PC stats); Deckbox only asks for it.

const BASE = process.env.PHONEBOX_URL ?? 'http://127.0.0.1:8765'

async function call(method, path, params) {
  const url = new URL(path, BASE)
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) url.searchParams.set(k, String(v))
  const res = await fetch(url, { method, signal: AbortSignal.timeout(4000) })
  if (!res.ok) throw new Error(`PhoneBox ${method} ${path} -> ${res.status}`)
  const type = res.headers.get('content-type') ?? ''
  return type.includes('json') ? res.json() : res.arrayBuffer()
}

export const phonebox = {
  /** PC stats: cpu, ramUsedGb, ramTotalGb, gpu{util,temp...} */
  state: () => call('GET', '/api/state'),
  /** Audio devices with volume / mute. */
  controls: () => call('GET', '/api/controls/state'),
  /** Now playing: {media: null | {title, artist, app, playing, ...}} */
  media: () => call('GET', '/api/media'),
  art: async () => Buffer.from(await call('GET', '/api/art')),

  mediaAction: (action) => call('POST', `/api/media/${action}`), // playpause | next | prev
  /** Jump to a position in the song (milliseconds), like dragging PhoneBox's seek bar. */
  seek: (ms) => call('POST', '/api/media/seek', { ms: Math.max(0, Math.round(ms)) }),
  volume: (op) => call('POST', '/api/volume', { op }), // up | down | mute
  setDeviceMute: (id, muted) => call('POST', '/api/controls/command/device', { id, muted }),
  /** The whole PC's volume (default output), 0-100. */
  setVolume: (level) => call('POST', '/api/volume', { level }),
  /** One app's own volume in the mixer, e.g. id 'application:discord'. */
  setSessionVolume: (id, value) => call('POST', '/api/controls/command/session', { id, value }),
  setSessionMute: (id, muted) => call('POST', '/api/controls/command/session', { id, muted }),

  /** Discord (needs the Discord connection turned on in PhoneBox). snapshot: {connected, muted, deafened, channelName, members[]} */
  discord: () => call('GET', '/api/discord'),
  discordAction: (action, channel) => call('POST', `/api/discord/${action}`, { channel }), // mute | deafen | leave | join

  gotoPage: (page, countdown = 0) => call('POST', `/api/goto/${page}`, { countdown }), // id, number, next, prev
  /** A value shown by "Pushed value" widgets with that key: {value, level: ok|warn|error, ...} */
  push: (key, body) =>
    fetch(new URL(`/api/push/${encodeURIComponent(key)}`, BASE), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    }),
  notify: (body) =>
    fetch(new URL('/api/notify', BASE), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
}

export function defaultDevice(controls, direction) {
  return controls?.audio?.devices?.find((d) => d.direction === direction && d.default) ?? null
}
