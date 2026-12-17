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
// The music panel's taps: a shortcut that takes the row number (PhoneBox "value" shortcuts start the program
// directly, so wscript.exe by its full path and no quotes; {value} is its own argument).
const valueCmd = (id, label, command) => ({
  id,
  label,
  icon: '🎵',
  color: '#ff0033',
  cmd: join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'wscript.exe'),
  args: `${VBS} ${command} {value}`,
  toggle: false,
  value: { min: 0, max: 199, step: 1 },
})
SHORTCUTS.push(
  valueCmd('ytm-cola', 'Canción de la cola', 'ytm-queue'),
  valueCmd('ytm-lista', 'Abrir lista', 'ytm-list'),
  valueCmd('ytm-pista', 'Lista desde canción', 'ytm-track'),
  { ...valueCmd('ytm-todo', 'Reproducir lista', 'ytm-all'), value: { min: 0, max: 1, step: 1 } },
  { ...valueCmd('deck-panel', 'Mostrar cola', 'panel'), value: { min: 0, max: 1, step: 1 } }, // ☰ on the panel
)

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

// The music panel (clock + your YouTube Music queue and playlists), fed by "deckbox-musica" from the extension.
const MUSIC_PANEL = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'phonebox', 'music-panel.html'), 'utf8')
const musicPanel = (x, y, w, h) => ({ id: 'cola', type: 'html', x, y, w, h, options: { html: MUSIC_PANEL, transparent: true } })
// The same panel hidden: a narrow strip with the time, the next song and "☰ Cola" to bring it back.
const musicStrip = (x, y, w, h) => ({
  id: 'cola',
  type: 'html',
  x,
  y,
  w,
  h,
  options: { html: MUSIC_PANEL.replace("var MODE = 'panel'", "var MODE = 'strip'"), transparent: true },
})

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
      // full height: below ~150 px PhoneBox hides the seek bar (style.css @container max-height: 150px)
      { id: 'media', type: 'media', x: 4, y: 0, w: 4, h: 6 },
      musicPanel(8, 0, 4, 6),
    ],
  },
  {
    // the same with the queue panel hidden (☰): a bigger player
    id: 'juego-musica-full',
    title: 'Juego + Música',
    icon: '🎮',
    enabled: true,
    idleSec: 0,
    widgets: [gameCard(0, 0, 4, 6), { id: 'media', type: 'media', x: 4, y: 0, w: 6, h: 6, options: { volume: true } }, musicStrip(10, 0, 2, 6)],
  },
  {
    // playing in a Discord call, no music: just the call and the game, both big
    id: 'juego-discord',
    title: 'Juego + Discord',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 7, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      gameCard(7, 0, 5, 6),
    ],
  },
  {
    // playing in a Discord call with music: who's talking first, the player and the queue beside it
    id: 'juego-discord-musica',
    title: 'Juego + Discord + Música',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 5, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      // full height keeps the seek bar; your Discord mute shows on the Discord widget's own mic button
      { id: 'media', type: 'media', x: 5, y: 0, w: 4, h: 6 },
      musicPanel(9, 0, 3, 6),
    ],
  },
  {
    // the call with music, the queue panel hidden (☰): the game card comes back
    id: 'juego-discord-musica-full',
    title: 'Juego + Discord + Música',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 5, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      gameCard(5, 0, 5, 2),
      { id: 'media', type: 'media', x: 5, y: 2, w: 5, h: 4 },
      musicStrip(10, 0, 2, 6),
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
      musicPanel(7, 0, 5, 6),
    ],
  },
  {
    // in a Discord call without a game: the call big, the time and your mic beside it
    id: 'llamada',
    title: 'Llamada',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 8, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      { id: 'hora', type: 'clock', x: 8, y: 0, w: 4, h: 4, options: { status: false, weather: true, date: true } },
      alertWidget(8, 4, 4),
    ],
  },
  {
    // in a call with music
    id: 'llamada-musica',
    title: 'Llamada + Música',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 5, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      { id: 'media', type: 'media', x: 5, y: 0, w: 4, h: 6 },
      musicPanel(9, 0, 3, 6),
    ],
  },
  {
    id: 'llamada-musica-full',
    title: 'Llamada + Música',
    icon: '🎧',
    enabled: true,
    idleSec: 0,
    widgets: [
      { id: 'discord', type: 'discord', x: 0, y: 0, w: 5, h: 6, options: { layout: 'focus', control: true, channels: true, notifications: true } },
      { id: 'media', type: 'media', x: 5, y: 0, w: 5, h: 6, options: { volume: true } },
      musicStrip(10, 0, 2, 6),
    ],
  },
  {
    id: 'musica-full',
    title: 'Música',
    icon: '🎶',
    enabled: true,
    idleSec: 0,
    widgets: [{ id: 'media', type: 'media', x: 0, y: 0, w: 9, h: 6, options: { volume: true } }, musicStrip(9, 0, 3, 6)],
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
// pages this script made in earlier versions and no longer uses
const RETIRED = ['juego-discord-full']
settings.pages = upsert(
  settings.pages.filter((p) => !RETIRED.includes(p.id)),
  PAGES,
)

// The AI page (PhoneBox's own): the quotas one row shorter, a clock strip below, so every page shows the time.
const ai = settings.pages.find((p) => p.id === 'ai')
if (ai) {
  const quotas = ai.widgets?.find((w) => w.type === 'quotas')
  if (quotas) Object.assign(quotas, { x: 0, y: 0, w: 12, h: 5 })
  ai.widgets = [
    ...(ai.widgets ?? []).filter((w) => w.id !== 'hora'),
    { id: 'hora', type: 'clock', x: 0, y: 5, w: 12, h: 1, options: { status: false, weather: false, date: true } },
  ]
}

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
