// Deckbox: drives the Ulanzi D200 and works together with PhoneBox.
// Usage: node src/app.js
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { D200 } from './device.js'
import { iconImage } from './icons.js'
import { launch } from './launch.js'
import { defaultDevice, phonebox } from './phonebox.js'
import { COLS, SMALL_WINDOW, SmallWindowMode } from './protocol.js'
import { renderKey } from './render.js'
import { startControlServer } from './server.js'
import { VK, altTab, combo, focusApp, foregroundInfo, hasWindow, isInFront, minimizeWindow, tapKey } from './win.js'
import { coverFor, gameName } from './game.js'

const log = (...a) => console.log(new Date().toLocaleTimeString('es-CO'), ...a)
const HOLD_MS = 600
const VOLUME_TAPS = 2 // a Windows volume key step is 2%, so one deck press = 4%
const OVERLAY_MS = 2000
const SMALL_KEY = 13 // index the small window reports when tapped

// ---- actions -----------------------------------------------------------------------------------

/** Tap: in front -> minimize; open but behind -> bring to front; not running -> open. */
const app = (exe, open, title) => async () => {
  const front = isInFront(exe, title)
  if (front) return minimizeWindow(front)
  if (!focusApp(exe, title)) await open()
}

// YouTube Music in its own Chrome window (no tabs or address bar)
const youtubeMusic = app('chrome.exe', () => launch('chrome', ['--app=https://music.youtube.com']), /YouTube Music/i)

const volumeKey = (vk, delta) => async () => {
  tapKey(vk, delta === 0 ? 1 : VOLUME_TAPS) // Windows shows its own volume flyout too
  // Show the expected level right away; the next PhoneBox reading corrects it.
  const out = defaultDevice(live.controls, 'output')
  if (out) {
    if (delta === 0) out.muted = !out.muted
    else {
      out.volume = Math.max(0, Math.min(100, out.volume + delta))
      if (delta > 0) out.muted = false
    }
  }
  showOverlay('volume')
}

// Per-app volume (the app's own fader in the Windows mixer), e.g. Discord vs the game.
const SESSION_STEP = 10
// Steam's own client only when the name starts with it: games often carry it inside ("PathOfExileSteam").
const NOT_GAMES = /system sounds|discord|chrome|brave|edge|firefox|opera|spotify|youtube|explorer|^steam/i

function session(match) {
  return live.controls?.audio?.sessions?.find((s) => match(s)) ?? null
}
/**
 * Discord's audio. Windows drops Discord from the mixer while it plays nothing (e.g. alone in the voice channel),
 * so in a call we keep its last known fader (idle) and apply changes made meanwhile when it comes back.
 */
let lastDiscord = null
let discordPending = false
function discordSession() {
  const s = session((x) => /discord/i.test(x.name))
  if (s) {
    lastDiscord = { ...s }
    return s
  }
  if (!live.discord?.snapshot?.channelId) return null
  lastDiscord ??= { id: 'application:discord', name: 'Discord', volume: null, muted: false }
  lastDiscord.idle = true
  return lastDiscord
}
/** Discord is back in the mixer: give it what was set on the deck while it was silent. */
async function syncDiscord() {
  if (!discordPending || !lastDiscord) return
  const s = session((x) => /discord/i.test(x.name))
  if (!s) return
  discordPending = false
  const want = lastDiscord
  if (want.volume != null && want.volume !== s.volume) await phonebox.setSessionVolume(s.id, want.volume)
  if (want.muted !== s.muted) await phonebox.setSessionMute(s.id, want.muted)
}
/** The game's audio: the app in front if it plays sound, otherwise the first app that isn't a browser/chat/etc. */
function gameSession() {
  const fg = live.foreground
  const fgName = fg?.exe?.replace(/\.exe$/, '') ?? ''
  return (
    session((s) => !NOT_GAMES.test(s.name) && fgName && (s.name.toLowerCase().replace(/\s/g, '').includes(fgName) || (fg.title ?? '').toLowerCase() === s.name.toLowerCase())) ??
    session((s) => !NOT_GAMES.test(s.name))
  )
}

const sessionKey = (pick, delta) => async () => {
  const s = pick()
  if (!s) return
  s.volume = Math.max(0, Math.min(100, s.volume + delta)) // show it now
  requestRender()
  await phonebox.setSessionVolume(s.id, s.volume)
}

/** Discord voice actions through PhoneBox's Discord connection; no window change, so the game keeps focus. */
const discordKey = (action) => async () => {
  const dc = live.discord
  if (!dc?.snapshot?.connected) return log('  Discord no está conectado en PhoneBox (General › Discord)')
  if (action === 'mute') dc.snapshot.muted = !dc.snapshot.muted
  if (action === 'deafen') dc.snapshot.deafened = !dc.snapshot.deafened
  requestRender()
  await phonebox.discordAction(action)
}

const micKey = async () => {
  const mic = defaultDevice(live.controls, 'input')
  if (!mic) return
  mic.muted = !mic.muted // show it now; PhoneBox confirms on the next reading
  requestRender()
  await phonebox.setDeviceMute(mic.id, mic.muted)
}

const discordApp = app('discord.exe', () => launch(join(process.env.LOCALAPPDATA, 'Discord', 'Update.exe'), ['--processStart', 'Discord.exe']))

// ---- pages ---------------------------------------------------------------------------------------
// index = row * 5 + col; the small window (13) sits bottom right, two cells wide.
const PAGES = {}
let page = 'main'
let autoPage = null // the page Deckbox switched to by itself (a game in full screen), so it can switch back
let manualUntilWindowed = false // you left the game page by hand while still in the game: don't force it back

function goPage(name, { auto = false } = {}) {
  if (page === name) return
  page = name
  autoPage = auto ? name : null
  log('página ->', name, auto ? '(automática)' : '')
  syncPhone()
  requestRender()
}

// ---- moments: what you're doing right now ------------------------------------------------------------
const MUSIC_GRACE_MS = 8000 // a short pause or the gap between songs still counts as "music"
let lastPlayingAt = 0

/** The game being played (set by watchForeground, see game.js for the cover). */
let currentGame = null // { path, exe, name, since, cover, source }

function moments() {
  if (live.media?.playing) lastPlayingAt = Date.now()
  const dc = live.discord?.snapshot
  return {
    game: !!currentGame,
    music: Date.now() - lastPlayingAt < MUSIC_GRACE_MS,
    call: !!(dc?.connected && dc.channelId),
  }
}

// ---- the phone (PhoneBox) follows along ------------------------------------------------------------
// One page per moment, made by tools/setup-phonebox.js. The phone only changes when the moment changes, so you
// can still move around on it by hand in between.
let phoneWanted = null

function syncPhone() {
  const m = moments()
  // with music: the page with the queue panel, or its "-full" twin when you hid the panel (☰)
  const full = musicPanel ? '' : '-full'
  const want = m.game
    ? m.call
      ? m.music
        ? `juego-discord-musica${full}`
        : 'juego-discord' // in a call without music: just the call and the game
      : m.music
        ? `juego-musica${full}`
        : 'juego'
    : m.call
      ? m.music
        ? `llamada-musica${full}`
        : 'llamada' // a Discord call without a game
      : m.music
        ? `musica${full}`
        : 'home'
  if (want === phoneWanted) return
  if (phoneWanted !== null) log('celular ->', want)
  phoneWanted = want
  phonebox.gotoPage(want).catch((e) => log('  el celular no cambió de página:', e.message))
}

// ---- YouTube Music queue and playlists (from the Chrome extension, see extension/) -------------------
const YTM_DIAG = join(process.env.APPDATA ?? '.', 'Deckbox', 'ytm-diag.json')
const YTM_LISTS = join(process.env.APPDATA ?? '.', 'Deckbox', 'ytm-playlists.json')
const ytm = { queue: [], playlists: [], list: null, at: 0, commands: [], diagSaved: false, pushedSig: '' }
try {
  ytm.playlists = JSON.parse(readFileSync(YTM_LISTS, 'utf8'))
} catch {}

/** The extension's report every 1.5 s; the answer carries what to do in the page. */
function onYtmState(body) {
  if (!body) return { commands: [] }
  if (body.at && ytm.at === 0) log('extensión de YouTube Music conectada')
  ytm.queue = Array.isArray(body.queue) ? body.queue : []
  ytm.list = body.list?.tracks ? body.list : null // the playlist page open in YouTube Music, if any
  // The playlists come from the side menu, which YouTube Music hides on some screens (the full-screen player):
  // keep the last list seen (also across restarts) instead of showing none.
  if (Array.isArray(body.playlists) && body.playlists.length) {
    const changed = JSON.stringify(body.playlists) !== JSON.stringify(ytm.playlists)
    ytm.playlists = body.playlists
    if (changed) {
      try {
        writeFileSync(YTM_LISTS, JSON.stringify(ytm.playlists))
      } catch {}
    }
  }
  ytm.at = Date.now()
  if (body.diag && !ytm.diagSaved) {
    // what the page looks like, kept for fixing the extension when YouTube changes it
    try {
      writeFileSync(YTM_DIAG, JSON.stringify(body.diag, null, 2))
      ytm.diagSaved = true
      ytm.commands.push({ cmd: 'diag', on: false })
      log('diagnóstico de YouTube Music guardado')
    } catch {}
  }
  pushYtm()
  const commands = ytm.commands
  ytm.commands = []
  return { commands }
}

/** Queue and playlists for the phone's panel (phonebox/music-panel.html), only when they change. */
function pushYtm() {
  const queue = ytm.queue.slice(0, 60).map(({ t, a, img, cur }) => ({ t, a, img, cur: !!cur }))
  const playlists = ytm.playlists.slice(0, 60).map(({ id, n, img }) => ({ id, n, img }))
  // the open playlist's songs, to pick where to start (the push value is limited to 64 KB)
  const list = ytm.list ? { id: ytm.list.id, name: ytm.list.name, tracks: ytm.list.tracks.slice(0, 60).map(({ t, a, img }) => ({ t, a, img })) } : null
  const sig = JSON.stringify([queue, playlists, list])
  if (sig === ytm.pushedSig) return
  ytm.pushedSig = sig
  phonebox.push('deckbox-musica', { value: queue.find((q) => q.cur)?.t ?? '', queue, playlists, list }).catch(() => {})
}

/** The game card on the phone (pushed value read by phonebox/game-card.html). */
function pushGame() {
  const g = currentGame
  const body = g ? { value: g.name, name: g.name, since: g.since, cover: g.cover, source: g.source } : { value: '', name: null }
  phonebox.push('deckbox-juego', body).catch(() => {})
}

// "MIC SILENCIADO" on the phone while the PC mic or your Discord mic is off, plus a toast when it changes.
const ALERT_KEY = 'deckbox-alerta'
let micAlert = null

function syncMicAlert() {
  const pcMic = defaultDevice(live.controls, 'input')
  const dc = live.discord?.snapshot
  const pcOff = !!pcMic?.muted
  const dcOff = !!(dc?.connected && (dc.muted || dc.deafened))
  const off = pcOff || dcOff
  const text = !off ? '🎤 Mic activo' : pcOff ? '🔇 MIC SILENCIADO' : dc.deafened ? '🔇 DISCORD SORDO' : '🔇 DISCORD SILENCIADO'
  if (text === micAlert) return
  const first = micAlert === null
  micAlert = text
  phonebox.push(ALERT_KEY, { value: text, level: off ? 'error' : 'ok' }).catch(() => {})
  if (!first) phonebox.notify({ title: off ? 'Micrófono apagado' : 'Micrófono encendido', text, level: off ? 'error' : 'ok' }).catch(() => {})
}

// ---- the mixer (game page) -----------------------------------------------------------------------------
// One key per sound that is active right now. Tap one to choose it, then − / + change it; hold it to mute it.
const MIX_STEP = 5

/**
 * The music player's own audio, e.g. "Google Chrome" for YouTube Music in Chrome. Windows names the player by its
 * app id (Chrome, com.github.th-ch, Spotify.exe…), which doesn't always match the mixer's name: then fall back
 * to a mixer entry that looks like a music player.
 */
const MUSIC_APPS = /chrome|edge|brave|firefox|opera|spotify|youtube music|music|tidal|deezer|vlc|foobar|winamp|itunes/i
const musicSession = () => {
  const appName = (live.media?.app ?? '').toLowerCase().replace(/\.exe$/, '')
  if (!appName) return null
  return (
    session((s) => s.name.toLowerCase().includes(appName) || appName.includes(s.name.toLowerCase())) ??
    session((s) => MUSIC_APPS.test(s.name) && !/discord|system sounds/i.test(s.name))
  )
}

const CHANNELS = {
  pc: { name: 'PC', icon: 'ui:speaker', color: '#14b8a6', level: () => defaultDevice(live.controls, 'output') },
  game: { name: 'Juego', icon: 'ui:gamepad-2', color: '#22c55e', level: () => gameSession() },
  music: { name: 'Música', icon: 'ui:music', color: '#ff0033', level: () => musicSession() },
  discord: { name: 'Discord', icon: 'brand:discord', color: '#5865f2', level: () => discordSession() },
}
let mixSel = 'game'

function activeChannels() {
  const m = moments()
  const list = ['pc']
  if (CHANNELS.game.level()) list.push('game')
  if (m.music && CHANNELS.music.level()) list.push('music')
  if (m.call && CHANNELS.discord.level()) list.push('discord')
  return list
}

function selectedChannel() {
  const list = activeChannels()
  if (!list.includes(mixSel)) mixSel = list.includes('game') ? 'game' : list[0]
  return mixSel
}

async function setLevel(id, volume) {
  const lv = CHANNELS[id].level()
  if (!lv) return
  lv.volume = Math.max(0, Math.min(100, volume))
  if (lv.muted && volume > 0) lv.muted = false
  showOverlay('mix') // shows it now; the next PhoneBox reading confirms
  if (lv.idle) discordPending = true // Discord is silent: applied when it plays again
  else if (id === 'pc') await phonebox.setVolume(lv.volume)
  else await phonebox.setSessionVolume(lv.id, lv.volume)
}

async function toggleMute(id) {
  const lv = CHANNELS[id].level()
  if (!lv) return
  lv.muted = !lv.muted
  showOverlay('mix')
  if (lv.idle) discordPending = true
  else if (id === 'pc') await phonebox.volume('mute')
  else await phonebox.setSessionMute(lv.id, lv.muted)
}

const stepSelected = (delta) => async () => {
  const id = selectedChannel()
  await setLevel(id, (CHANNELS[id].level()?.volume ?? 100) + delta) // unknown (silent Discord): Windows' default, 100
}

const capture = () => combo(VK.LWIN, VK.ALT, VK.PRINT) // Xbox Game Bar: screenshot of the game

/** Hold ⏮ / ⏭: jump back / forward 10 s in the song. */
const seekBy = (deltaMs) => async () => {
  const p = mediaPosition()
  if (!p || !live.media?.canSeek) return
  const ms = Math.max(0, Math.min(p.dur - 1000, p.pos + deltaMs))
  live.media.posMs = ms // the Now Bar moves now; PhoneBox confirms on the next reading
  live.media.ageMs = 0
  live.mediaAt = Date.now()
  requestRender()
  await phonebox.seek(ms)
}

const goHome = () => {
  if (live.foreground?.fullscreen) manualUntilWindowed = true
  if (moments().call) manualUntilCallEnds = true // left the call's mixer page by hand: don't bring it back
  goPage('main')
}

/** The game page is built each time: its keys depend on the moment (a call, music) and the active sounds. */
PAGES.game = () => {
  const m = moments()
  const keys = {}
  // top row: the call when you're in one, the music otherwise
  if (m.call) {
    keys[0] = { label: 'Mic DC', icon: 'ui:mic', bg: '#5865f2', press: discordKey('mute'), kind: 'dc-mute' }
    keys[1] = { label: 'Sordo', icon: 'ui:headphones', bg: '#5865f2', press: discordKey('deafen'), kind: 'dc-deaf' }
    keys[2] = { label: 'Play', icon: 'ui:play', bg: '#64748b', press: () => phonebox.mediaAction('playpause'), kind: 'play' }
    keys[3] = { label: 'Siguiente', icon: 'ui:skip-forward', bg: '#64748b', press: () => phonebox.mediaAction('next'), hold: seekBy(10000) }
  } else {
    keys[0] = { label: 'Anterior', icon: 'ui:skip-back', bg: '#64748b', press: () => phonebox.mediaAction('prev'), hold: seekBy(-10000) }
    keys[1] = { label: 'Play', icon: 'ui:play', bg: '#64748b', press: () => phonebox.mediaAction('playpause'), kind: 'play' }
    keys[2] = { label: 'Siguiente', icon: 'ui:skip-forward', bg: '#64748b', press: () => phonebox.mediaAction('next'), hold: seekBy(10000) }
    keys[3] = { label: 'Captura', icon: 'ui:camera', bg: '#0ea5e9', press: capture }
  }
  keys[4] = { label: 'Volver', icon: 'ui:undo-2', bg: '#f59e0b', press: altTab }

  // middle row: the mixer, one key per active sound
  activeChannels().forEach((id, i) => {
    keys[5 + i] = {
      label: CHANNELS[id].name,
      icon: CHANNELS[id].icon,
      bg: CHANNELS[id].color,
      kind: 'channel',
      channel: id,
      press: () => {
        mixSel = id
        showOverlay('mix')
      },
      hold: () => toggleMute(id),
    }
  })
  keys[9] = { label: 'Inicio', icon: 'ui:house', bg: '#8b5cf6', press: goHome }

  // bottom row: − / + for the chosen sound, mute it
  keys[10] = { label: '−', icon: 'ui:minus', bg: '#334155', press: stepSelected(-MIX_STEP), kind: 'minus' }
  keys[11] = { label: '+', icon: 'ui:plus', bg: '#334155', press: stepSelected(MIX_STEP), kind: 'plus' }
  keys[12] = { label: 'Silenciar', icon: 'ui:volume-x', bg: '#475569', press: () => toggleMute(selectedChannel()), kind: 'mute' }
  return keys
}

PAGES.main = {
  // hold Discord: the game / Discord page
  0: { group: 'app', label: 'Discord', icon: 'brand:discord', bg: '#5865f2', press: discordApp, hold: () => goPage('game') },
  1: { group: 'app', label: 'Brave', icon: 'brand:brave', bg: '#fb542b', press: app('brave.exe', () => launch('brave')) },
  2: { group: 'app', label: 'Chrome', icon: 'brand:googlechrome', bg: '#1a73e8', press: app('chrome.exe', () => launch('chrome'), /^(?!.*YouTube Music)/) },
  3: { group: 'control', label: 'Volver', icon: 'ui:undo-2', bg: '#f59e0b', press: altTab },
  4: { group: 'app', label: 'YT Music', icon: 'brand:youtubemusic', bg: '#ff0033', press: youtubeMusic },

  5: { group: 'control', label: 'Anterior', icon: 'ui:skip-back', bg: '#64748b', press: () => phonebox.mediaAction('prev'), hold: seekBy(-10000) },
  6: { group: 'control', label: 'Play', icon: 'ui:play', bg: '#64748b', press: () => phonebox.mediaAction('playpause'), hold: youtubeMusic },
  7: { group: 'control', label: 'Siguiente', icon: 'ui:skip-forward', bg: '#64748b', press: () => phonebox.mediaAction('next'), hold: seekBy(10000) },
  8: { group: 'control', label: 'Vol −', icon: 'ui:volume-1', bg: '#14b8a6', press: volumeKey(VK.VOLUME_DOWN, -2 * VOLUME_TAPS) },
  9: { group: 'control', label: 'Vol +', icon: 'ui:volume-2', bg: '#14b8a6', press: volumeKey(VK.VOLUME_UP, 2 * VOLUME_TAPS) },

  10: { group: 'control', label: 'Mute', icon: 'ui:volume-2', bg: '#94a3b8', press: volumeKey(VK.VOLUME_MUTE, 0) },
  11: { group: 'app', label: 'Steam', icon: 'brand:steam', bg: '#1b2838', press: () => launch('steam://open/main') },
  12: { group: 'control', label: 'Captura', icon: 'ui:camera', bg: '#0ea5e9', press: capture },
}

const keysOf = () => (typeof PAGES[page] === 'function' ? PAGES[page]() : PAGES[page])

// Hold the small window to cycle through these (see render.js for what each looks like).
const THEMES = ['dark', 'neon', 'flat']
let theme = 'dark'

const pct = (s) => (s?.volume != null ? `${s.volume}%` : '—')

function look(index) {
  const k = keysOf()[index]
  const out = defaultDevice(live.controls, 'output')
  const mic = defaultDevice(live.controls, 'input')
  const dc = live.discord?.snapshot
  const dcOn = !!dc?.connected
  let v = k
  if (!k) return null
  if (page === 'main') {
    if (index === 10 && out?.muted) v = { ...k, bg: '#ef4444', icon: 'ui:volume-x', label: 'Silenciado' }
    else if (index === 10 && out) v = { ...k, label: `Vol ${out.volume}%` }
    else if (index === 6 && live.media?.playing) v = { ...k, icon: 'ui:pause', label: 'Pausa' }
  } else if (page === 'game') {
    const sel = selectedChannel()
    const selName = CHANNELS[sel].name
    if (k.kind === 'dc-mute') v = dc?.muted ? { ...k, bg: '#ef4444', icon: 'ui:mic-off', label: 'Muteado' } : k
    else if (k.kind === 'dc-deaf') v = dc?.deafened ? { ...k, bg: '#ef4444', icon: 'ui:headphone-off', label: 'Sordo' } : { ...k, label: 'Oír' }
    else if (k.kind === 'play' && live.media?.playing) v = { ...k, icon: 'ui:pause', label: 'Pausa' }
    else if (k.kind === 'channel') {
      const lv = CHANNELS[k.channel].level()
      const label = `${k.label} ${lv?.muted ? 'mute' : pct(lv)}`
      // the chosen sound stands out as a solid key; a muted one turns red
      v = { ...k, label, bg: lv?.muted ? '#ef4444' : k.bg, icon: lv?.muted ? 'ui:volume-x' : k.icon }
      if (k.channel === sel) return { ...v, style: 'flat-label' }
    } else if (k.kind === 'minus' || k.kind === 'plus') v = { ...k, label: `${k.label} ${selName}` }
    else if (k.kind === 'mute') v = { ...k, label: CHANNELS[sel].level()?.muted ? `Activar ${selName}` : `Mute ${selName}` }
  }
  return { ...v, style: theme }
}

const short = (text, n) => (text.length > n ? text.slice(0, n - 1) + '…' : text)

// ---- live state from PhoneBox --------------------------------------------------------------------
const live = { controls: null, state: null, media: null, art: null, artKey: '', discord: null, foreground: null }
// Tap the small window to switch. auto: the Now Bar while music plays, the clock otherwise. pc: CPU/GPU/RAM.
const SMALL_MODES = ['auto', 'pc']
let smallMode = 'auto'

let phoneboxOk = null
async function refresh() {
  try {
    const [controls, state, media, discord] = await Promise.all([
      phonebox.controls(),
      phonebox.state(),
      phonebox.media(),
      phonebox.discord().catch(() => null),
    ])
    live.controls = controls
    live.state = state
    live.media = media?.media ?? null
    live.mediaAt = Date.now()
    live.discord = discord
    syncDiscord().catch(() => {})
    // artId changes when PhoneBox has the new cover, which can come a moment after the new title
    const artKey = live.media ? `${live.media.title}|${live.media.artist}|${live.media.artId}` : ''
    if (artKey !== live.artKey) {
      live.artKey = artKey
      live.art = live.media ? await phonebox.art().catch(() => null) : null
    }
    if (phoneboxOk !== true) log('PhoneBox conectado')
    phoneboxOk = true
  } catch (e) {
    if (phoneboxOk !== false) log('PhoneBox no responde:', e.message)
    phoneboxOk = false
  }
}

// ---- small window --------------------------------------------------------------------------------

// A temporary view (the volume after a volume key), then back to smallMode.
let overlay = null
let overlayTimer
function showOverlay(kind) {
  overlay = kind
  clearTimeout(overlayTimer)
  overlayTimer = setTimeout(() => {
    overlay = null
    requestRender()
  }, OVERLAY_MS)
  requestRender()
}

/**
 * What the small window should show. Everything is drawn here as an image (not the deck's own clock/stats),
 * so it matches the key style and changes with a fast partial update. `sig` changes when it must be redrawn.
 */
function smallTarget() {
  // a volume change: the sound's big bar for a moment (the PC's on the main page, the chosen one in the mixer)
  if (overlay === 'volume' || overlay === 'mix') {
    const ch = overlay === 'mix' && page === 'game' ? selectedChannel() : 'pc'
    const lv = CHANNELS[ch].level()
    return { sig: `vol|${ch}|${lv?.volume}|${lv?.muted}|${theme}`, draw: () => drawVolume(ch) }
  }
  const m = moments()
  if (page === 'game' && m.call) {
    // in a call: who's there and who's talking
    const dc = live.discord?.snapshot
    const people = (dc?.members ?? []).map((p) => `${p.name}:${p.speaking ? 1 : 0}${p.muted ? 'm' : ''}${p.deafened ? 'd' : ''}`).join(',')
    return { sig: `call|${dc?.channelName}|${people}|${theme}`, draw: drawGame }
  }
  if (page === 'game' && !live.media?.playing && currentGame) {
    // just playing: the game itself (cover, name, time played)
    const min = Math.floor((Date.now() - currentGame.since) / 60000)
    return { sig: `gamecard|${currentGame.name}|${currentGame.cover?.length}|${min}|${theme}`, draw: drawGameCard }
  }
  if (page === 'game' || smallMode === 'music' || (smallMode === 'auto' && live.media?.playing)) {
    const m = live.media
    const sec = Math.floor((mediaPosition()?.pos ?? 0) / 1000)
    return { sig: `music|${m?.title}|${m?.artist}|${m?.playing}|${live.artKey}|${sec}|${theme}`, draw: drawMusic }
  }
  if (smallMode === 'pc') {
    const pc = live.state?.pc
    const r = (n) => Math.round(n ?? 0)
    return { sig: `pc|${r(pc?.cpu)}|${r(pc?.gpu?.util)}|${r(pc?.ramUsedGb * 10)}|${r(pc?.gpu?.temp)}|${theme}`, draw: drawPc }
  }
  const now = new Date()
  return { sig: `clock|${now.getHours()}:${now.getMinutes()}|${theme}`, draw: drawClock }
}

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

async function drawClock() {
  const accent = '#8b5cf6'
  const { canvas, ctx, width, height } = panel(accent)
  const now = new Date()
  const h = now.getHours()
  const time = `${h % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#ffffff'
  if (theme === 'neon') {
    ctx.shadowColor = accent
    ctx.shadowBlur = 18
  }
  ctx.font = 'bold 104px "Segoe UI", sans-serif'
  ctx.fillText(time, 34, height / 2 + 4)
  const tw = ctx.measureText(time).width
  ctx.shadowColor = 'transparent'
  ctx.fillStyle = theme === 'neon' ? accent : '#a1a1aa'
  ctx.font = '600 28px "Segoe UI", sans-serif'
  ctx.fillText(h < 12 ? 'a. m.' : 'p. m.', 34 + tw + 12, height / 2 + 26)

  ctx.textAlign = 'right'
  ctx.fillStyle = '#e4e4e7'
  ctx.font = '600 30px "Segoe UI", sans-serif'
  ctx.fillText(DAYS[now.getDay()], width - 34, height / 2 - 20)
  ctx.fillStyle = '#a1a1aa'
  ctx.font = '26px "Segoe UI", sans-serif'
  ctx.fillText(`${now.getDate()} ${MONTHS[now.getMonth()]}`, width - 34, height / 2 + 22)
  return canvas.toBuffer('image/png')
}

async function drawPc() {
  const pc = live.state?.pc
  const { canvas, ctx, width } = panel('#22c55e')
  const rows = [
    { name: 'CPU', pct: pc?.cpu ?? 0, extra: pc?.cpuTemp ? `${Math.round(pc.cpuTemp)}°` : '', color: '#38bdf8' },
    { name: 'GPU', pct: pc?.gpu?.util ?? 0, extra: pc?.gpu?.temp ? `${Math.round(pc.gpu.temp)}°` : '', color: '#22c55e' },
    { name: 'RAM', pct: pc?.ramTotalGb ? (100 * pc.ramUsedGb) / pc.ramTotalGb : 0, extra: pc?.ramUsedGb ? `${pc.ramUsedGb.toFixed(1)}G` : '', color: '#f59e0b' },
  ]
  const x0 = 30
  const barX = 108
  const barW = width - barX - 150
  rows.forEach((r, i) => {
    const y = 44 + i * 54
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = '#d4d4d8'
    ctx.font = '600 26px "Segoe UI", sans-serif'
    ctx.fillText(r.name, x0, y)
    ctx.fillStyle = '#1f2937'
    ctx.beginPath()
    ctx.roundRect(barX, y - 11, barW, 22, 11)
    ctx.fill()
    const w = Math.max(22, (barW * Math.min(100, r.pct)) / 100)
    if (theme === 'neon') {
      ctx.shadowColor = r.color
      ctx.shadowBlur = 10
    }
    ctx.fillStyle = r.color
    ctx.beginPath()
    ctx.roundRect(barX, y - 11, w, 22, 11)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.textAlign = 'right'
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 26px "Segoe UI", sans-serif'
    ctx.fillText(`${Math.round(r.pct)}%`, width - 72, y)
    ctx.fillStyle = '#a1a1aa'
    ctx.font = '22px "Segoe UI", sans-serif'
    ctx.fillText(r.extra, width - 22, y)
  })
  return canvas.toBuffer('image/png')
}

function panel(accent) {
  const { width, height } = SMALL_WINDOW
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#0d0f14'
  ctx.beginPath()
  ctx.roundRect(6, 6, width - 12, height - 12, 28)
  ctx.fill()
  if (theme === 'neon') {
    ctx.shadowColor = accent
    ctx.shadowBlur = 16
    ctx.strokeStyle = accent
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(10, 10, width - 20, height - 20, 24)
    ctx.stroke()
    ctx.shadowColor = 'transparent'
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(7, 7, width - 14, height - 14, 27)
    ctx.stroke()
  }
  return { canvas, ctx, width, height }
}

/** A sound's big volume bar: the PC ('pc') or one mixer channel (game, music, discord). */
async function drawVolume(ch = 'pc') {
  const c = CHANNELS[ch]
  const lv = c.level()
  const vol = lv?.volume ?? 0
  const muted = !!lv?.muted
  const accent = muted ? '#ef4444' : ch === 'pc' ? '#2dd4bf' : c.color
  const { canvas, ctx, width } = panel(accent)

  const iconRef = muted ? 'ui:volume-x' : ch === 'pc' ? (vol < 40 ? 'ui:volume-1' : 'ui:volume-2') : c.icon
  const icon = await iconImage(iconRef, accent, 64)
  ctx.drawImage(icon, 34, 26, 64, 64)
  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = '600 24px "Segoe UI", sans-serif'
  ctx.fillText(c.name, 34, 110)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 72px "Segoe UI", sans-serif'
  ctx.fillText(muted ? 'Silencio' : `${vol}%`, width - 36, 74)

  // continuous rounded bar with a gradient fill
  const x = 34
  const y = 136
  const w = width - 68
  const h = 22
  ctx.fillStyle = '#1e293b'
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, h / 2)
  ctx.fill()
  if (vol > 0) {
    const g = ctx.createLinearGradient(x, 0, x + w, 0)
    g.addColorStop(0, muted ? '#7f1d1d' : '#0d9488')
    g.addColorStop(1, accent)
    if (theme === 'neon') {
      ctx.shadowColor = accent
      ctx.shadowBlur = 10
    }
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.roundRect(x, y, Math.max(h, (w * vol) / 100), h, h / 2)
    ctx.fill()
    ctx.shadowColor = 'transparent'
  }
  return canvas.toBuffer('image/png')
}

/** Game page while just playing: the cover, the name and how long you've been playing. */
async function drawGameCard() {
  const g = currentGame
  const { width, height } = SMALL_WINDOW
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  let img = null
  try {
    if (g?.cover) img = await loadImage(Buffer.from(g.cover.split(',')[1], 'base64'))
  } catch {}

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(6, 6, width - 12, height - 12, 32)
  ctx.clip()
  // background: the cover stretched and darkened, so the card takes the game's colors
  if (img) {
    ctx.drawImage(img, 0, -height, width, width * (img.height / img.width))
    ctx.fillStyle = 'rgba(0,0,0,0.62)'
    ctx.fillRect(0, 0, width, height)
  } else {
    ctx.fillStyle = '#14141a'
    ctx.fillRect(0, 0, width, height)
  }
  ctx.restore()
  if (theme === 'neon') {
    ctx.shadowColor = '#22c55e'
    ctx.shadowBlur = 14
    ctx.strokeStyle = '#22c55e'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(9, 9, width - 18, height - 18, 29)
    ctx.stroke()
    ctx.shadowColor = 'transparent'
  }

  // the cover itself, portrait
  const ch = height - 36
  const cw = Math.round(ch * 0.75)
  if (img) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(22, 18, cw, ch, 14)
    ctx.clip()
    ctx.drawImage(img, 22, 18, cw, ch)
    ctx.restore()
  }
  const tx = img ? 22 + cw + 22 : 34
  const maxW = width - tx - 24
  const min = g ? Math.floor((Date.now() - g.since) / 60000) : 0
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#4ade80'
  ctx.font = 'bold 18px "Segoe UI", sans-serif'
  ctx.fillText('JUGANDO', tx, 52)
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 32px "Segoe UI", sans-serif'
  ctx.fillText(fit(ctx, g?.name ?? 'Juego', maxW), tx, 92)
  ctx.fillStyle = 'rgba(255,255,255,0.8)'
  ctx.font = '24px "Segoe UI", sans-serif'
  ctx.fillText(min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`, tx, 128)
  const pc = live.state?.pc
  if (pc) {
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.font = '600 20px "Segoe UI", sans-serif'
    ctx.fillText(`GPU ${Math.round(pc.gpu?.util ?? 0)}% · ${Math.round(pc.gpu?.temp ?? 0)}°  CPU ${Math.round(pc.cpu ?? 0)}%`, tx, 162)
  }
  return canvas.toBuffer('image/png')
}

/** Game page: the Discord voice channel (who's there, who's talking), or the two volumes when not connected. */
async function drawGame() {
  const accent = '#5865f2'
  const { canvas, ctx, width, height } = panel(accent)
  const dc = live.discord?.snapshot
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'

  if (dc?.connected && dc.channelName) {
    const logo = await iconImage('brand:discord', accent, 34)
    ctx.drawImage(logo, 28, 22, 34, 34)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 28px "Segoe UI", sans-serif'
    ctx.fillText(fit(ctx, dc.channelName, width - 100), 72, 40)
    const members = dc.members ?? []
    members.slice(0, 6).forEach((m, i) => {
      const col = i % 2
      const row = Math.floor(i / 2)
      const x = 30 + col * 210
      const y = 86 + row * 36
      ctx.fillStyle = m.speaking ? '#22c55e' : m.muted || m.deafened ? '#ef4444' : '#52525b'
      if (m.speaking && theme === 'neon') {
        ctx.shadowColor = '#22c55e'
        ctx.shadowBlur = 10
      }
      ctx.beginPath()
      ctx.arc(x + 8, y, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowColor = 'transparent'
      ctx.fillStyle = m.speaking ? '#ffffff' : '#a1a1aa'
      ctx.font = `${m.speaking ? 'bold ' : ''}24px "Segoe UI", sans-serif`
      ctx.fillText(fit(ctx, m.name, 170), x + 24, y)
    })
    if (members.length > 6) {
      ctx.fillStyle = '#71717a'
      ctx.font = '20px "Segoe UI", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(`+${members.length - 6}`, width - 26, 40)
    }
    return canvas.toBuffer('image/png')
  }

  // No voice channel (or no Discord connection): the two volumes side by side
  const bars = [
    { name: 'Discord', s: discordSession(), color: accent },
    { name: gameSession()?.name ?? 'Juego', s: gameSession(), color: '#22c55e' },
  ]
  bars.forEach((b, i) => {
    const y = 52 + i * 66
    ctx.fillStyle = '#e4e4e7'
    ctx.font = '600 26px "Segoe UI", sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(fit(ctx, b.name, 130), 30, y)
    const bx = 170
    const bw = width - bx - 110
    ctx.fillStyle = '#1f2937'
    ctx.beginPath()
    ctx.roundRect(bx, y - 11, bw, 22, 11)
    ctx.fill()
    if (b.s) {
      ctx.fillStyle = b.color
      ctx.beginPath()
      ctx.roundRect(bx, y - 11, Math.max(22, (bw * b.s.volume) / 100), 22, 11)
      ctx.fill()
    }
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 26px "Segoe UI", sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(pct(b.s), width - 28, y)
  })
  ctx.fillStyle = '#71717a'
  ctx.font = '19px "Segoe UI", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(live.discord?.enabled ? 'No estás en un canal de voz' : 'Conecta Discord en PhoneBox para ver tu canal', width / 2, height - 26)
  return canvas.toBuffer('image/png')
}

/** Where the song is now: PhoneBox's reading plus the time since it was taken (while playing). */
function mediaPosition() {
  const m = live.media
  if (!m?.durMs) return null
  let pos = m.posMs ?? 0
  if (m.playing) pos += ((m.ageMs ?? 0) + (Date.now() - live.mediaAt)) * (m.playbackRate || 1)
  return { pos: Math.max(0, Math.min(m.durMs, pos)), dur: m.durMs }
}

const mmss = (ms) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The cover's average color (cached per song), for the tinted background. */
let artTint = { key: '', color: null, img: null }
async function artInfo() {
  if (artTint.key === live.artKey) return artTint
  artTint = { key: live.artKey, color: null, img: null }
  if (!live.art) return artTint
  try {
    const img = await loadImage(live.art)
    const c = createCanvas(1, 1)
    const x = c.getContext('2d')
    x.drawImage(img, 0, 0, 1, 1)
    const [r, g, b] = x.getImageData(0, 0, 1, 1).data
    artTint = { key: live.artKey, img, color: `rgb(${r},${g},${b})` }
  } catch {}
  return artTint
}

/** "Now Bar": cover, title, artist, progress with times, on a background tinted by the cover. */
async function drawMusic() {
  const { width, height } = SMALL_WINDOW
  const m = live.media
  const { img, color } = await artInfo()
  const tint = color ?? '#3f3f46'

  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)

  // pill-shaped card, tinted by the cover and fading to near-black on the right
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(6, 6, width - 12, height - 12, 40)
  ctx.clip()
  const bg = ctx.createLinearGradient(0, 0, width, 0)
  bg.addColorStop(0, tint)
  bg.addColorStop(1, '#0b0b0f')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = 'rgba(0,0,0,0.45)' // keeps white text readable on light covers
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
  if (theme === 'neon') {
    ctx.shadowColor = tint
    ctx.shadowBlur = 16
    ctx.strokeStyle = tint
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(9, 9, width - 18, height - 18, 37)
    ctx.stroke()
    ctx.shadowColor = 'transparent'
  }

  // cover
  const s = 118
  const ax = 26
  const ay = 22
  if (img) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.5)'
    ctx.shadowBlur = 14
    ctx.beginPath()
    ctx.roundRect(ax, ay, s, s, 22)
    ctx.fillStyle = '#000'
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.clip()
    // covers are often wider than tall (YouTube thumbnails): crop the middle square
    const side = Math.min(img.width, img.height)
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, ax, ay, s, s)
    ctx.restore()
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.08)'
    ctx.beginPath()
    ctx.roundRect(ax, ay, s, s, 22)
    ctx.fill()
    const note = await iconImage('ui:music', '#a1a1aa', 56)
    ctx.drawImage(note, ax + (s - 56) / 2, ay + (s - 56) / 2, 56, 56)
  }

  // play / pause badge on the cover's corner
  if (m) {
    const bx = ax + s - 14
    const by = ay + s - 14
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(bx, by, 20, 0, Math.PI * 2)
    ctx.fill()
    const badge = await iconImage(m.playing ? 'ui:pause' : 'ui:play', '#111111', 22)
    ctx.drawImage(badge, bx - 11, by - 11, 22, 22)
  }

  // title + artist
  const tx = ax + s + 26
  const maxW = width - tx - 28
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 32px "Segoe UI", sans-serif'
  ctx.fillText(fit(ctx, m?.title || 'Nada sonando', maxW), tx, 64)
  ctx.fillStyle = 'rgba(255,255,255,0.72)'
  ctx.font = '25px "Segoe UI", sans-serif'
  ctx.fillText(fit(ctx, m?.artist || 'Toca YT Music para empezar', maxW), tx, 100)

  // progress bar + times
  const p = mediaPosition()
  const barX = tx
  const barW = width - tx - 30
  const barY = 128
  ctx.fillStyle = 'rgba(255,255,255,0.22)'
  ctx.beginPath()
  ctx.roundRect(barX, barY, barW, 8, 4)
  ctx.fill()
  if (p) {
    const fw = Math.max(8, (barW * p.pos) / p.dur)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.roundRect(barX, barY, fw, 8, 4)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(barX + fw, barY + 4, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.7)'
    ctx.font = '600 20px "Segoe UI", sans-serif'
    ctx.fillText(mmss(p.pos), barX, barY + 38)
    ctx.textAlign = 'right'
    ctx.fillText(mmss(p.dur), barX + barW, barY + 38)
  }
  return canvas.toBuffer('image/png')
}

function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text
  while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1)
  return text + '…'
}

// ---- rendering: send only what changed ----------------------------------------------------------
let deck
const shownKeys = new Map() // index -> signature on the deck
let shownSmall = null // signature of the small window on the deck
let rendering = false
let renderAgain = false
let forceFull = true

function requestRender(full = false) {
  if (full) forceFull = true
  if (rendering) {
    renderAgain = true
    return
  }
  rendering = true
  render()
    .catch((e) => log('no se pudo actualizar:', e.message))
    .finally(() => {
      rendering = false
      if (renderAgain) {
        renderAgain = false
        requestRender()
      }
    })
}

async function render() {
  // every key slot (0-12): a page may leave some empty (e.g. no music -> no music key), and those must be cleared
  const indexes = Array.from({ length: 13 }, (_, i) => i)
  const looks = new Map(indexes.map((i) => [i, look(i)]))
  const sig = (l) => (l ? JSON.stringify([l.label, l.icon, l.bg, l.style]) : 'empty')
  const target = smallTarget()

  const keyPng = async (i) => {
    const l = looks.get(i)
    const iconPng = l ? await renderKey({ bg: l.bg, icon: l.icon, small: l.label, style: l.style }) : await renderKey({ style: 'empty' })
    return { col: i % COLS, row: Math.floor(i / COLS), iconPng }
  }

  // A full page only when starting (or when asked).
  if (forceFull) {
    forceFull = false
    const buttons = await Promise.all(indexes.map(keyPng))
    // No small-window data messages (SET_SMALL_WINDOW) at all: the deck draws their clock/stats text over our
    // image, above all after a tap on the small window. Companion's D200 plugin doesn't send them either.
    await deck.setButtons(buttons, { smallWindowMode: SmallWindowMode.BACKGROUND, backgroundPng: await target.draw() })
    indexes.forEach((i) => shownKeys.set(i, sig(looks.get(i))))
    shownSmall = target.sig
    return
  }

  // Otherwise a partial update: just the keys that changed, plus the small window if it changed.
  const changed = indexes.filter((i) => shownKeys.get(i) !== sig(looks.get(i)))
  const smallChanged = target.sig !== shownSmall
  if (!changed.length && !smallChanged) return

  const buttons = await Promise.all(changed.map(keyPng))
  if (smallChanged) {
    await deck.setButtons(buttons, { partial: true, smallWindowMode: SmallWindowMode.BACKGROUND, backgroundPng: await target.draw() })
  } else {
    await deck.setButtons(buttons, { partial: true, smallWindowMode: null })
  }
  changed.forEach((i) => shownKeys.set(i, sig(looks.get(i))))
  shownSmall = target.sig
}

// ---- input ----------------------------------------------------------------------------------------
const downAt = new Map()

async function onInput(e) {
  if (e.type !== 'button') return
  if (e.action === 'press') {
    downAt.set(e.index, Date.now())
    return
  }
  const held = Date.now() - (downAt.get(e.index) ?? Date.now()) >= HOLD_MS
  downAt.delete(e.index)

  if (e.index === SMALL_KEY) {
    log(`pantallita tocada (modo propio del Ulanzi: ${e.state})`)
    // The firmware handles this tap itself too (SmallWindow::slotClick): it rotates its own view
    // stats -> analog clock -> image and draws its widgets over ours. Only a full SET_BUTTONS puts it back on
    // the image view (a partial update doesn't), so resend the whole page.
    forceFull = true
    if (held) {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
      log('estilo ->', theme)
    } else if (page === 'main') {
      overlay = null
      smallMode = SMALL_MODES[(SMALL_MODES.indexOf(smallMode) + 1) % SMALL_MODES.length]
      log('pantallita ->', smallMode)
    }
    savePrefs()
    requestRender()
    return
  }

  const key = keysOf()[e.index]
  if (!key) return
  const fn = held && key.hold ? key.hold : key.press
  log(`tecla ${e.index} (${key.label})${fn === key.hold ? ' [mantener]' : ''}`)
  try {
    await fn()
    // let Windows / PhoneBox settle, then show the real state
    setTimeout(() => refresh().then(() => requestRender()), 250)
  } catch (err) {
    log('  fallo:', err.message)
  }
}

// ---- automatic page: a game in full screen -> the game page ---------------------------------------
// Browsers and video players in full screen are videos, not games.
const NOT_GAME_EXES = /^(chrome|brave|msedge|firefox|opera|vlc|mpc-hc64|mpc-be64|potplayermini64|explorer|applicationframehost)\.exe$/i
let gameSeen = 0

function watchForeground() {
  let fg
  try {
    fg = foregroundInfo()
  } catch {
    return
  }
  live.foreground = fg
  const isGame = !!fg?.fullscreen && !!fg.exe && !NOT_GAME_EXES.test(fg.exe)
  gameSeen = isGame ? gameSeen + 1 : 0
  if (gameSeen >= 2) {
    // two checks in a row (~2 s): not a short full-screen flash
    if (!currentGame || currentGame.exe !== fg.exe) startGame(fg)
    if (page === 'main' && !manualUntilWindowed) goPage('game', { auto: true })
  } else if (!isGame) {
    manualUntilWindowed = false
    // out of the game: back to the main page, unless a Discord call keeps the mixer page (watchCall)
    if (autoPage === 'game' && page === 'game' && !moments().call) goPage('main')
  }
  // the game stays "on" while it's open (alt-tabbing to Discord doesn't end it); closed -> over
  if (currentGame && !isGame) {
    gameGone = hasWindow(currentGame.exe) ? 0 : gameGone + 1
    if (gameGone >= 3) endGame()
  }
}

let gameGone = 0

// A Discord call also brings the mixer page (Mic DC, deafen, Discord's volume), with or without a game; when the
// call ends it goes back to the main page, unless you're still in a full-screen game.
let inCall = false
let manualUntilCallEnds = false
function watchCall() {
  const call = moments().call
  if (call === inCall) return
  inCall = call
  if (call) {
    log('llamada de Discord')
    if (page === 'main' && !manualUntilCallEnds) goPage('game', { auto: true })
  } else {
    log('llamada terminada')
    manualUntilCallEnds = false
    if (autoPage === 'game' && page === 'game' && !live.foreground?.fullscreen) goPage('main')
  }
}

function startGame(fg) {
  const name = gameName(fg.title, fg.path ?? fg.exe)
  currentGame = { exe: fg.exe, path: fg.path, name, since: Date.now(), cover: null, source: null }
  gameGone = 0
  log(`juego: ${name}`)
  pushGame()
  syncPhone()
  if (!fg.path) return
  const game = currentGame
  coverFor(fg.path, name)
    .then(({ cover, source }) => {
      if (currentGame !== game) return
      game.cover = cover
      game.source = source
      log(`  portada: ${source}`)
      pushGame()
      requestRender()
    })
    .catch((e) => log('  sin portada:', e.message))
}

function endGame() {
  const mins = Math.round((Date.now() - currentGame.since) / 60000)
  log(`juego cerrado: ${currentGame.name} (${mins} min)`)
  currentGame = null
  pushGame()
  syncPhone()
  requestRender()
}

// ---- preferences (style, small window) ------------------------------------------------------------
const PREFS = join(process.env.APPDATA ?? '.', 'Deckbox', 'prefs.json')

const BRIGHTNESS_STEPS = [30, 60, 100]
let brightness = 100
let musicPanel = true // the phone's queue/playlists panel shown (☰ hides it)

function loadPrefs() {
  try {
    const p = JSON.parse(readFileSync(PREFS, 'utf8'))
    if (THEMES.includes(p.theme)) theme = p.theme
    if (SMALL_MODES.includes(p.smallMode)) smallMode = p.smallMode
    if (BRIGHTNESS_STEPS.includes(p.brightness)) brightness = p.brightness
    if (typeof p.musicPanel === 'boolean') musicPanel = p.musicPanel
  } catch {}
}

function savePrefs() {
  try {
    mkdirSync(dirname(PREFS), { recursive: true })
    writeFileSync(PREFS, JSON.stringify({ theme, smallMode, brightness, musicPanel }, null, 2))
  } catch (e) {
    log('no se pudieron guardar las preferencias:', e.message)
  }
}

// ---- main -------------------------------------------------------------------------------------------
async function main() {
  loadPrefs()

  // First: the phone's "Ulanzi" buttons (PhoneBox shortcuts -> tools/deckbox-cmd.vbs) land here. Its port is also the
  // single-instance lock, so a second Deckbox stops here before it touches the deck.
  await startControlServer(
    {
      page: (name) => {
        if (!PAGES[name]) throw new Error(`no page ${name}`)
        if (name === 'main' && live.foreground?.fullscreen) manualUntilWindowed = true
        goPage(name)
      },
      theme: () => {
        theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
        log('estilo ->', theme, '(desde el celular)')
        savePrefs()
        requestRender()
      },
      brightness: async () => {
        brightness = BRIGHTNESS_STEPS[(BRIGHTNESS_STEPS.indexOf(brightness) + 1) % BRIGHTNESS_STEPS.length] ?? 100
        log('brillo ->', brightness, '(desde el celular)')
        savePrefs()
        await deck?.setBrightness(brightness)
      },
      state: () => ({ page, theme, brightness, smallMode, ytm: { songs: ytm.queue.length, playlists: ytm.playlists.length, ageMs: ytm.at ? Date.now() - ytm.at : null } }),
      // YouTube Music extension
      ytm: (arg, body) => (arg === 'state' ? onYtmState(body) : null),
      // the phone's music panel: play song n of the queue / saved playlist n
      'ytm-queue': (n) => {
        const i = Number(n)
        if (!Number.isInteger(i) || i < 0 || i >= ytm.queue.length) throw new Error('no such song')
        log(`cola -> ${ytm.queue[i].t}`)
        ytm.commands.push({ cmd: 'queue', index: i })
      },
      // the phone's app buttons (Home page): open / bring to front / minimize, like the Ulanzi's app keys
      app: (name) => {
        const open = {
          discord: discordApp,
          ytmusic: youtubeMusic,
          chrome: PAGES.main[2].press,
          brave: PAGES.main[1].press,
          steam: () => launch('steam://open/main'),
        }[name]
        if (!open) throw new Error(`no app ${name}`)
        log(`app desde el celular -> ${name}`)
        return open()
      },
      // ☰ on the phone's music panel: 1 = show the queue and playlists, 0 = hide them (a bigger player)
      panel: (v) => {
        musicPanel = v !== '0'
        log('panel de música ->', musicPanel ? 'visible' : 'oculto')
        savePrefs()
        syncPhone()
      },
      // ask the extension for a fresh look at the page (saved to %APPDATA%\Deckbox\ytm-diag.json)
      'ytm-diag': () => {
        ytm.diagSaved = false
        ytm.commands.push({ cmd: 'diag', on: true })
      },
      // open saved playlist n in YouTube Music, without playing it: its songs come back to choose from
      'ytm-list': (n) => {
        const list = ytm.playlists[Number(n)]
        if (!list) throw new Error('no such playlist')
        log(`abrir lista -> ${list.n}`)
        ytm.commands.push({ cmd: 'open-playlist', id: list.id })
      },
      // play the open playlist from song n / all of it
      'ytm-track': (n) => {
        const i = Number(n)
        const song = ytm.list?.tracks?.[i]
        if (!song) throw new Error('no such song')
        log(`lista desde -> ${song.t}`)
        ytm.commands.push({ cmd: 'list-track', index: i })
      },
      'ytm-all': () => {
        if (!ytm.list) throw new Error('no playlist open')
        log(`reproducir lista -> ${ytm.list.name}`)
        ytm.commands.push({ cmd: 'list-play' })
      },
    },
    log,
  )

  deck = await D200.open()
  log('D200 conectado')
  deck.on('input', (e) => onInput(e).catch((err) => log('error en tecla:', err.message)))
  deck.on('error', (e) => log('error del D200:', e.message))
  deck.on('disconnect', () => {
    log('D200 desconectado, saliendo')
    process.exit(1)
  })

  await deck.setBrightness(brightness)
  await refresh()
  requestRender(true)
  syncPhone()
  syncMicAlert()

  setInterval(async () => {
    await refresh()
    watchCall()
    syncPhone()
    syncMicAlert()
    requestRender()
  }, 1000)

  // Keep-alive: without a small-window message every few seconds the firmware logs "Host information not
  // received, requesting reconnection" every 10 s and then blanks to the Ulanzi logo ("enter screen off").
  // Mode BACKGROUND keeps our image; the firmware only draws its own clock over it right after a tap.
  setInterval(() => {
    if (!rendering) deck.setSmallWindow({ mode: SmallWindowMode.BACKGROUND }).catch(() => {})
  }, 3000)
  setInterval(watchForeground, 1000)
  setInterval(() => requestRender(), 1000) // the Now Bar's progress and the clock move on their own

  const quit = async () => {
    await deck.close()
    process.exit(0)
  }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
}

// a failed PhoneBox call or a render error must not take the whole app down
process.on('unhandledRejection', (e) => log('error no controlado:', e?.message ?? e))

main().catch((e) => {
  log('No se pudo iniciar:', e.message)
  process.exit(1)
})
