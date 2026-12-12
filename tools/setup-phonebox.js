// Adds Deckbox's pages and shortcuts to PhoneBox (safe to run again: it updates them in place).
//   pages:     juego  (Discord + CPU/GPU + mic status + Ulanzi buttons), musica (now playing + synced lyrics)
//   shortcuts: deck-main, deck-game, deck-theme, deck-bright  (run tools/deckbox-cmd.vbs, no window)
// Usage: node tools/setup-phonebox.js
import { createCanvas } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { iconImage } from '../src/icons.js'

const BASE = process.env.PHONEBOX_URL ?? 'http://127.0.0.1:8765'
const VBS = resolve(join(dirname(fileURLToPath(import.meta.url)), 'deckbox-cmd.vbs'))
export const ALERT_KEY = 'deckbox-alerta'

const cmd = (id, label, icon, color, command) => ({
  id,
  label,
  icon,
  color,
  cmd: 'wscript.exe',
  args: `"${VBS}" ${command}`,
  toggle: false,
})

const SHORTCUTS = [
  cmd('deck-main', 'Ulanzi Inicio', '🏠', '#8b5cf6', 'page/main'),
  cmd('deck-game', 'Ulanzi Juego', '🎮', '#5865f2', 'page/game'),
  cmd('deck-theme', 'Ulanzi Estilo', '🎨', '#f59e0b', 'theme/next'),
  cmd('deck-bright', 'Ulanzi Brillo', '🔆', '#14b8a6', 'brightness/next'),
]
// Lucide icons uploaded for them; otherwise PhoneBox shows wscript.exe's own icon.
const ICONS = { 'deck-main': 'ui:house', 'deck-game': 'ui:gamepad-2', 'deck-theme': 'ui:palette', 'deck-bright': 'ui:sun' }

const alertWidget = (x, y, w) => ({
  id: 'alerta',
  type: 'push',
  x,
  y,
  w,
  h: 1,
  options: { key: ALERT_KEY, title: 'Micrófono', style: 'big', initialValue: '🎤 Mic activo' },
})

// The game card (cover, name, time played, GPU/CPU): a Custom HTML widget fed by Deckbox's "deckbox-juego" value.
const GAME_CARD = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'phonebox', 'game-card.html'), 'utf8')
const gameCard = (x, y, w, h) => ({ id: 'tarjeta', type: 'html', x, y, w, h, options: { html: GAME_CARD, transparent: true } })

// One page per moment; Deckbox shows the right one (src/app.js, PHONE_PAGES). idleSec 0: stay, don't go home.
const PAGES = [
  {
    // playing, nothing else going on: the game big, the PC's load around it
    id: 'juego',
    title: 'Juego',
    icon: '🎮',
    enabled: true,
    idleSec: 0,
    widgets: [
      gameCard(0, 0, 7, 6),
      { id: 'gpu', type: 'stat', x: 7, y: 0, w: 5, h: 2, options: { metric: 'gpu' } },
      { id: 'gputemp', type: 'stat', x: 7, y: 2, w: 5, h: 2, options: { metric: 'gputemp' } },
      { id: 'chart', type: 'chart', x: 7, y: 4, w: 5, h: 2, options: { metrics: ['cpu', 'gpu'] } },
    ],
  },
  {
    // playing with music
    id: 'juego-musica',
    title: 'Juego + Música',
    icon: '🎮',
    enabled: true,
    idleSec: 0,
    widgets: [
      gameCard(0, 0, 4, 6),
      // 4 rows: below ~150 px of height PhoneBox hides the seek bar (style.css @container max-height: 150px)
      { id: 'media', type: 'media', x: 4, y: 0, w: 8, h: 4, options: { volume: true } },
      { id: 'lyrics', type: 'lyrics', x: 4, y: 4, w: 8, h: 2, options: { lookup: true } },
    ],
  },
  {
    // playing in a Discord call: who's talking first, the game and the music beside it
    id: 'juego-discord',
    title: 'Juego + Discord',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 6, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      gameCard(6, 0, 6, 2),
      // tall enough to keep the seek bar; your Discord mute shows on the Discord widget's own mic button
      { id: 'media', type: 'media', x: 6, y: 2, w: 6, h: 4 },
    ],
  },
  {
    id: 'musica',
    title: 'Música',
    icon: '🎶',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'media', type: 'media', x: 0, y: 0, w: 7, h: 6, options: { volume: true } },
      { id: 'lyrics', type: 'lyrics', x: 7, y: 0, w: 5, h: 6, options: { lookup: true } },
    ],
  },
]

function upsert(list, items) {
  const out = [...(list ?? [])]
  for (const item of items) {
    const i = out.findIndex((x) => x.id === item.id)
    if (i >= 0) out[i] = item
    else out.push(item)
  }
  return out
}

const res = await fetch(`${BASE}/api/settings`)
if (!res.ok) throw new Error(`PhoneBox GET /api/settings -> ${res.status}`)
const version = res.headers.get('x-config-version')
const settings = await res.json()

settings.shortcuts = upsert(settings.shortcuts, SHORTCUTS)
settings.pages = upsert(settings.pages, PAGES)

const put = await fetch(`${BASE}/api/settings`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', ...(version ? { 'X-Config-Version': version } : {}) },
  body: JSON.stringify(settings),
})
if (!put.ok) throw new Error(`PhoneBox PUT /api/settings -> ${put.status} ${await put.text()}`)
console.log('PhoneBox actualizado: páginas', PAGES.map((p) => p.id).join(', '), '| atajos', SHORTCUTS.map((s) => s.id).join(', '))

// Upload the icons (white Lucide glyph, transparent background)
for (const [id, ref] of Object.entries(ICONS)) {
  const canvas = createCanvas(256, 256)
  canvas.getContext('2d').drawImage(await iconImage(ref, '#ffffff', 256), 0, 0, 256, 256)
  const v = (await fetch(`${BASE}/api/settings`)).headers.get('x-config-version')
  const up = await fetch(`${BASE}/api/settings/shortcut-icon?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', ...(v ? { 'X-Config-Version': v } : {}) },
    body: canvas.toBuffer('image/png'),
  })
  console.log(`ícono ${id}:`, up.ok ? 'ok' : `${up.status} ${await up.text()}`)
}
