// The game being played: its name, since when, and a cover found "wherever it is".
//
// Cover search, first hit wins (the result is cached in %APPDATA%\Deckbox\covers):
//   1. your own picture: %APPDATA%\Deckbox\covers\<exe name>.jpg|png  (drop one there to override anything)
//   2. Steam's local library cache, for Steam games (no internet needed)
//   3. the game's own folder: an image named like a cover (cover, boxart, poster, banner, logo...), shallow search
//   4. the Steam store, searched by the game's name (works for games played through other launchers too)
//   5. the program's own icon at 256 px (games downloaded from elsewhere usually have one)
//   6. nothing: the card draws initials on a gradient
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const COVERS = join(process.env.APPDATA ?? '.', 'Deckbox', 'covers')
const EXE_ICON_PS1 = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'exe-icon.ps1')
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const COVER_WORDS = /(cover|boxart|box_art|poster|capsule|library|keyart|key_art|banner|header|hero|splash|logo|icon)/i
const COVER_RANK = [/cover|boxart|box_art|poster|capsule|library|keyart|key_art/i, /banner|header|hero|splash/i, /logo|icon/i]

const slug = (exe) => basename(exe, extname(exe)).toLowerCase().replace(/[^a-z0-9]+/g, '-')

/** Clean a window title into a game name ("Rainbow Six" stays, "Game - DirectX 12" -> "Game"). */
export function gameName(title, exe) {
  const t = (title ?? '').replace(/\s+[-–|]\s+(directx|dx1\d|vulkan|opengl|d3d|build|v\d).*$/i, '').trim()
  return t || basename(exe ?? 'Juego', extname(exe ?? '')).replace(/[_-]+/g, ' ')
}

// ---- sources ----------------------------------------------------------------------------------------

function own(exe) {
  for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
    const p = join(COVERS, `${slug(exe)}${ext}`)
    if (existsSync(p)) return { file: p, source: 'tu carpeta' }
  }
  return null
}

/** steamapps\common\<Game>\...\game.exe -> appid from steamapps\appmanifest_<id>.acf, then the library cache. */
function steamLocal(path) {
  const m = path.match(/^(.*\\steamapps)\\common\\([^\\]+)/i)
  if (!m) return null
  const [, steamapps, installdir] = m
  try {
    for (const f of readdirSync(steamapps)) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue
      const acf = readFileSync(join(steamapps, f), 'utf8')
      if (!new RegExp(`"installdir"\\s+"${installdir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'i').test(acf)) continue
      const appid = acf.match(/"appid"\s+"(\d+)"/)?.[1]
      const cache = join(steamapps, '..', 'appcache', 'librarycache')
      for (const name of [`${appid}_library_600x900.jpg`, `${appid}/library_600x900.jpg`, `${appid}_header.jpg`, `${appid}/header.jpg`]) {
        if (existsSync(join(cache, name))) return { file: join(cache, name), source: 'Steam (local)', appid }
      }
      return { appid } // a Steam game without a cached picture: the store can still give one
    }
  } catch {}
  return null
}

/** Images named like covers in the game folder and its parent (2 levels), never deep: game folders hold thousands of textures. */
function folder(path) {
  const roots = [dirname(path), dirname(dirname(path))]
  const found = []
  const scan = (dir, depth) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isFile() && IMAGE_EXT.has(extname(e.name).toLowerCase()) && COVER_WORDS.test(e.name)) {
        try {
          const size = statSync(p).size
          if (size > 8 * 1024) found.push({ p, name: e.name, size })
        } catch {}
      } else if (e.isDirectory() && depth > 0 && /^(images?|img|art|artwork|media|resources?|assets?|launcher|data)$/i.test(e.name)) {
        scan(p, depth - 1)
      }
    }
  }
  for (const r of roots) scan(r, 1)
  if (!found.length) return null
  const rank = (f) => {
    const i = COVER_RANK.findIndex((re) => re.test(f.name))
    return i < 0 ? COVER_RANK.length : i
  }
  found.sort((a, b) => rank(a) - rank(b) || b.size - a.size)
  return { file: found[0].p, source: 'carpeta del juego' }
}

const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1)

/** Steam store search by name; only accepted when the names really match (not "eFootball" for "Football Life"). */
async function steamStore(name, appid) {
  try {
    let id = appid
    if (!id) {
      const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&cc=co&l=spanish`, {
        signal: AbortSignal.timeout(6000),
      })
      const items = (await r.json())?.items ?? []
      const want = words(name)
      const hit = items.find((it) => {
        const have = new Set(words(it.name))
        return want.length && want.every((w) => have.has(w))
      })
      id = hit?.id
    }
    if (!id) return null
    for (const url of [
      `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`,
    ]) {
      const img = await fetch(url, { signal: AbortSignal.timeout(8000) })
      if (img.ok) return { buffer: Buffer.from(await img.arrayBuffer()), source: 'tienda de Steam' }
    }
  } catch {}
  return null
}

function exeIcon(path) {
  const out = join(COVERS, `${slug(path)}.icon.png`)
  if (existsSync(out)) return Promise.resolve({ file: out, source: 'ícono del juego', icon: true })
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', EXE_ICON_PS1, path, out, '256'], { windowsHide: true, timeout: 15000 }, (err) =>
      resolve(!err && existsSync(out) ? { file: out, source: 'ícono del juego', icon: true } : null),
    )
  })
}

// ---- the cover, as a small JPEG data URL for the phone --------------------------------------------

/** Portrait 360x480 card picture. Icons are centered on a blurred-looking tint of their own color. */
async function toCard(src) {
  const img = await loadImage(src.buffer ?? readFileSync(src.file))
  const W = 360
  const H = 480
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  if (src.icon) {
    const t = createCanvas(1, 1).getContext('2d')
    t.drawImage(img, 0, 0, 1, 1)
    const [r, g, b] = t.getImageData(0, 0, 1, 1).data
    const grad = ctx.createLinearGradient(0, 0, 0, H)
    grad.addColorStop(0, `rgb(${r},${g},${b})`)
    grad.addColorStop(1, '#0b0b0f')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, W, H)
    const s = 220
    ctx.shadowColor = 'rgba(0,0,0,0.5)'
    ctx.shadowBlur = 30
    ctx.drawImage(img, (W - s) / 2, (H - s) / 2 - 20, s, s)
  } else {
    // cover-fit
    const scale = Math.max(W / img.width, H / img.height)
    const w = img.width * scale
    const h = img.height * scale
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
  }
  return `data:image/jpeg;base64,${c.toBuffer('image/jpeg', 78).toString('base64')}`
}

const memo = new Map() // exe path -> { cover, source } (or a pending promise)

/** Find (once per game) and return { cover: dataURL|null, source }. */
export function coverFor(path, name) {
  if (memo.has(path)) return memo.get(path)
  const job = (async () => {
    mkdirSync(COVERS, { recursive: true })
    const cached = join(COVERS, `${slug(path)}.card.jpg`)
    const local = own(path) ?? null
    if (!local && existsSync(cached)) {
      return { cover: `data:image/jpeg;base64,${readFileSync(cached).toString('base64')}`, source: 'caché' }
    }
    const steam = steamLocal(path)
    const src = local ?? (steam?.file ? steam : null) ?? folder(path) ?? (await steamStore(name, steam?.appid)) ?? (await exeIcon(path))
    if (!src) return { cover: null, source: 'ninguna' }
    try {
      const cover = await toCard(src)
      if (!local) writeFileSync(cached, Buffer.from(cover.split(',')[1], 'base64'))
      return { cover, source: src.source }
    } catch {
      return { cover: null, source: 'ninguna' }
    }
  })()
  memo.set(path, job)
  return job
}

/** Forget a cached cover (e.g. after dropping your own picture in the covers folder). */
export function forgetCover(path) {
  memo.delete(path)
}

export const COVERS_DIR = COVERS
