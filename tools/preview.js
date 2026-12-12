// Render the page in every key style to one PNG, without the device.
// Usage: node tools/preview.js out.png [style ...]
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { writeFileSync } from 'node:fs'
import { STYLES, renderKey } from '../src/render.js'

const S = 196
const keys = [
  { small: 'Discord', icon: 'brand:discord', bg: '#5865f2' },
  { small: 'Brave', icon: 'brand:brave', bg: '#fb542b' },
  { small: 'Chrome', icon: 'brand:googlechrome', bg: '#1a73e8' },
  { small: 'Steam', icon: 'brand:steam', bg: '#1b2838' },
  { small: 'YT Music', icon: 'brand:youtubemusic', bg: '#ff0033' },
  { small: 'Anterior', icon: 'ui:skip-back', bg: '#334155' },
  { small: 'Pausa', icon: 'ui:pause', bg: '#334155' },
  { small: 'Siguiente', icon: 'ui:skip-forward', bg: '#334155' },
  { small: 'Vol −', icon: 'ui:volume-1', bg: '#0d9488' },
  { small: 'Vol +', icon: 'ui:volume-2', bg: '#0d9488' },
  { small: 'Vol 77%', icon: 'ui:volume-2', bg: '#475569' },
  { small: 'Mic OFF', icon: 'ui:mic-off', bg: '#dc2626' },
  { small: 'Celular', icon: 'ui:smartphone', bg: '#7c3aed' },
]

const [out = 'preview.png', ...wanted] = process.argv.slice(2)
const styles = wanted.length ? wanted : STYLES
const TITLE = 70
const GAP = 40
const pageH = S * 3
const c = createCanvas(S * 5, styles.length * (TITLE + pageH + GAP))
const ctx = c.getContext('2d')
ctx.fillStyle = '#0b0b0f'
ctx.fillRect(0, 0, c.width, c.height)

for (let s = 0; s < styles.length; s++) {
  const y0 = s * (TITLE + pageH + GAP)
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 44px "Segoe UI"'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(`Opción ${s + 1}: ${styles[s]}`, 12, y0 + TITLE / 2)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, y0 + TITLE, S * 5, pageH)
  for (let i = 0; i < keys.length; i++) {
    const img = await loadImage(await renderKey({ ...keys[i], style: styles[s] }))
    ctx.drawImage(img, (i % 5) * S, y0 + TITLE + Math.floor(i / 5) * S)
  }
  ctx.fillStyle = '#6b7280'
  ctx.font = '36px "Segoe UI"'
  ctx.textAlign = 'center'
  ctx.fillText('[ reloj ]', S * 4, y0 + TITLE + S * 2.5)
}
writeFileSync(out, c.toBuffer('image/png'))
console.log('wrote', out)
