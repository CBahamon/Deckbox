import JSZip from 'jszip'
import { randomBytes, randomUUID } from 'node:crypto'
import { SMALL_WINDOW, SmallWindowMode, isPayloadSafe } from './protocol.js'

// Layout mirrors what Ulanzi Studio sends: manifest.json + Images/<uuid>.png at the archive root.
// Ported from jcalado/companion-surface-d200 (MIT).

const DEFAULT_FONT = {
  Align: 'bottom',
  Color: 0xffffff,
  FontName: 'Source Han Sans SC',
  ShowTitle: true,
  Size: 10,
  Weight: 80,
}

/**
 * @param {{col:number,row:number,name?:string,iconPng?:Buffer}[]} buttons
 * @param {{smallWindowMode?: number|null, backgroundPng?: Buffer}} opts
 *   smallWindowMode -1 = the bottom-right slot is a normal (wide) button;
 *   null = leave the small window out (partial updates of keys only).
 */
export async function buildButtonZip(buttons, { smallWindowMode = -1, backgroundPng } = {}) {
  const manifest = {}
  const icons = new Map()

  const addIcon = (png) => {
    const id = randomUUID()
    icons.set(id, png)
    return `Images/${id}.png`
  }

  for (const b of buttons) {
    const view = { Font: DEFAULT_FONT }
    if (b.name) view.Text = b.name
    if (b.iconPng) view.Icon = addIcon(b.iconPng)
    manifest[`${b.col}_${b.row}`] = { State: 0, ViewParam: [view] }
  }

  // The 3_2 slot spans two cells; the firmware needs SmallViewMode on it or it may reject the update.
  const key = `${SMALL_WINDOW.col}_${SMALL_WINDOW.row}`
  const entry = manifest[key] ?? { State: 0, ViewParam: [{ Font: DEFAULT_FONT }] }
  if (smallWindowMode === null) {
    // keys-only partial update: don't touch the small window
  } else if (smallWindowMode === -1) {
    entry.SmallViewMode = SmallWindowMode.BACKGROUND
  } else if (smallWindowMode === SmallWindowMode.BACKGROUND && backgroundPng) {
    entry.SmallViewMode = SmallWindowMode.BACKGROUND
    entry.ViewParam = [{ Font: DEFAULT_FONT, Icon: addIcon(backgroundPng) }]
  } else {
    entry.SmallViewMode = smallWindowMode
  }
  if (smallWindowMode !== null) {
    entry.ViewParam[0].Text = ''
    manifest[key] = entry
  }

  // Retry with a growing random dummy file until no continuation chunk starts with a bad byte.
  for (let retry = 0; retry <= 64; retry++) {
    const payload = await compress(manifest, icons, retry ? randomBytes(8 * retry).toString('hex') : '')
    if (isPayloadSafe(payload)) return payload
  }
  throw new Error('could not build a D200-safe ZIP after 64 retries')
}

async function compress(manifest, icons, dummy) {
  const zip = new JSZip()
  zip.file('manifest.json', JSON.stringify(manifest))
  if (dummy) zip.file('dummy.txt', dummy)
  const dir = zip.folder('Images')
  for (const [id, png] of icons) dir.file(`${id}.png`, png)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } })
}
