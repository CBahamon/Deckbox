import { createCanvas } from '@napi-rs/canvas'
import { iconImage } from './icons.js'
import { ICON_SIZE } from './protocol.js'

/**
 * Key styles:
 *  gradient – color gradient with gloss, white icon (default)
 *  dark     – dark key, icon in the key's color, colored underline
 *  neon     – black key, glowing colored outline and icon
 *  flat     – solid color, big white icon, no label
 *  glass    – frosted dark glass over a soft color glow, white icon
 */
export const STYLES = ['gradient', 'dark', 'neon', 'flat', 'glass']

/**
 * icon: 'brand:<slug>' | 'ui:<name>' (see icons.js); or `big` for emoji/text.
 * @returns {Promise<Buffer>} PNG
 */
export async function renderKey({ bg = '#1f2937', fg = '#ffffff', icon, big = '', small = '', style = 'gradient', width = ICON_SIZE } = {}) {
  const h = ICON_SIZE
  const canvas = createCanvas(width, h)
  const ctx = canvas.getContext('2d')
  const pad = 6
  const r = 30
  const body = () => {
    ctx.beginPath()
    ctx.roundRect(pad, pad, width - pad * 2, h - pad * 2, r)
  }

  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, h)

  let iconColor = fg
  let labelColor = fg
  let showLabel = !!small

  if (style === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, width, h)
    grad.addColorStop(0, shade(bg, 0.18))
    grad.addColorStop(1, shade(bg, -0.35))
    ctx.fillStyle = grad
    body()
    ctx.fill()
    const gloss = ctx.createLinearGradient(0, pad, 0, h * 0.55)
    gloss.addColorStop(0, 'rgba(255,255,255,0.22)')
    gloss.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gloss
    ctx.beginPath()
    ctx.roundRect(pad, pad, width - pad * 2, h * 0.55, [r, r, 0, 0])
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(pad + 1, pad + 1, width - pad * 2 - 2, h - pad * 2 - 2, r - 1)
    ctx.stroke()
  } else if (style === 'dark') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#1e1e24')
    grad.addColorStop(1, '#121216')
    ctx.fillStyle = grad
    body()
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 2
    body()
    ctx.stroke()
    // colored underline
    ctx.fillStyle = vivid(bg)
    ctx.beginPath()
    ctx.roundRect(width / 2 - 26, h - 22, 52, 6, 3)
    ctx.fill()
    iconColor = vivid(bg)
    labelColor = '#d4d4d8'
  } else if (style === 'neon') {
    const c = vivid(bg)
    ctx.fillStyle = '#05050a'
    body()
    ctx.fill()
    ctx.shadowColor = c
    ctx.shadowBlur = 18
    ctx.strokeStyle = c
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.roundRect(pad + 4, pad + 4, width - pad * 2 - 8, h - pad * 2 - 8, r - 4)
    ctx.stroke()
    ctx.shadowColor = 'transparent'
    iconColor = c
    labelColor = shade(c, 0.45)
  } else if (style === 'flat') {
    ctx.fillStyle = bg
    body()
    ctx.fill()
    showLabel = false
  } else if (style === 'flat-label') {
    // a "selected" key: solid color, white ring, label kept
    ctx.fillStyle = bg
    body()
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.roundRect(pad + 3, pad + 3, width - pad * 2 - 6, h - pad * 2 - 6, r - 3)
    ctx.stroke()
  } else if (style === 'empty') {
    // an unused slot: nothing but a faint outline
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'
    ctx.lineWidth = 2
    body()
    ctx.stroke()
    return canvas.toBuffer('image/png')
  } else if (style === 'glass') {
    const glow = ctx.createRadialGradient(width / 2, h * 0.35, 10, width / 2, h * 0.35, width * 0.75)
    glow.addColorStop(0, shade(vivid(bg), 0.05))
    glow.addColorStop(1, shade(bg, -0.75))
    ctx.fillStyle = glow
    body()
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.07)'
    ctx.beginPath()
    ctx.roundRect(pad + 10, h * 0.58, width - pad * 2 - 20, h * 0.3, 18)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.lineWidth = 2
    body()
    ctx.stroke()
  }

  const cy = showLabel ? h / 2 - 16 : h / 2
  const size = showLabel ? 92 : 120
  if (icon) {
    const img = await iconImage(icon, iconColor, size)
    if (style === 'neon') {
      ctx.shadowColor = iconColor
      ctx.shadowBlur = 16
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.35)'
      ctx.shadowBlur = 10
      ctx.shadowOffsetY = 3
    }
    ctx.drawImage(img, width / 2 - size / 2, cy - size / 2, size, size)
    ctx.shadowColor = 'transparent'
    ctx.shadowOffsetY = 0
  } else if (big) {
    ctx.fillStyle = iconColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `bold ${showLabel ? 78 : 96}px "Segoe UI Emoji", "Segoe UI", sans-serif`
    ctx.fillText(big, width / 2, cy)
  }

  if (showLabel) {
    ctx.fillStyle = labelColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '600 27px "Segoe UI", sans-serif'
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = 6
    ctx.fillText(small, width / 2, style === 'dark' ? h - 46 : h - 34)
    ctx.shadowColor = 'transparent'
  }
  return canvas.toBuffer('image/png')
}

/** Lighten (amount > 0) or darken (amount < 0) a #rrggbb color. */
export function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount)),
  )
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/** Very dark colors (Steam navy, slate) are invisible on black: lift them until they read as a color. */
function vivid(hex) {
  // judge by the brightest channel, so saturated reds/blues stay as they are and only navy/charcoal get lifted
  const n = parseInt(hex.slice(1), 16)
  const max = Math.max((n >> 16) & 255, (n >> 8) & 255, n & 255)
  return max < 110 ? shade(hex, 0.55) : hex
}
