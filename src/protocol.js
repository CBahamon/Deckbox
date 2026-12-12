/**
 * Ulanzi D200 wire protocol.
 *
 * Ported from jcalado/companion-surface-d200 (MIT), itself based on
 * redphx/strmdck (MIT). See THIRD-PARTY-NOTICES.md.
 *
 * Packet: [0x7c 0x7c][cmd:2 BE][length:4 LE][data padded to 1016]  (1024 bytes)
 * Larger payloads (button ZIPs) continue in raw 1024-byte chunks.
 */

export const VENDOR_ID = 0x2207
export const PRODUCT_ID = 0x0019
export const INTERFACE_NUMBER = 0

export const PACKET_SIZE = 1024
export const HEADER_SIZE = 8
export const FIRST_CHUNK_DATA = PACKET_SIZE - HEADER_SIZE // 1016

export const BUTTON_COUNT = 13
export const COLS = 5
export const ROWS = 3
export const ICON_SIZE = 196
export const SMALL_WINDOW = { col: 3, row: 2, width: 458, height: 196 }

export const Command = Object.freeze({
  SET_BUTTONS: 0x0001,
  SET_SMALL_WINDOW: 0x0006,
  SET_BRIGHTNESS: 0x000a,
  SET_LABEL_STYLE: 0x000b,
  PARTIAL_UPDATE_BUTTONS: 0x000d,
  LOCK_SCREEN: 0x000f,
  UNLOCK_SCREEN: 0x0010,
  IN_BUTTON: 0x0101,
  IN_ACK: 0x010b,
  IN_DEVICE_INFO: 0x0303,
})

/** Small window (bottom-right, 2 cells wide) display modes. */
export const SmallWindowMode = Object.freeze({
  STATS: 0, // CPU / RAM / GPU
  DIAL: 1, // analog clock
  BACKGROUND: 2, // custom 458x196 image
  DIGITAL_DATE_TIME_WEEKDAY: 200,
  DIGITAL_TIME_WEEKDAY: 201,
  DIGITAL_TIME_DATE: 202,
  DIGITAL_TIME: 203,
})

export function buildFramedPacket(command, length, data) {
  if (data.length > FIRST_CHUNK_DATA) throw new Error(`framed data too large: ${data.length}`)
  const buf = Buffer.alloc(PACKET_SIZE)
  buf[0] = 0x7c
  buf[1] = 0x7c
  buf.writeUInt16BE(command, 2)
  buf.writeUInt32LE(length, 4)
  data.copy(buf, HEADER_SIZE)
  return buf
}

export function buildSimplePacket(command, payload = Buffer.alloc(0)) {
  return buildFramedPacket(command, payload.length, payload)
}

export function buildChunkedPackets(command, payload) {
  const packets = [buildFramedPacket(command, payload.length, payload.subarray(0, FIRST_CHUNK_DATA))]
  for (let off = FIRST_CHUNK_DATA; off < payload.length; off += PACKET_SIZE) {
    const chunk = Buffer.alloc(PACKET_SIZE)
    payload.copy(chunk, 0, off, off + PACKET_SIZE)
    packets.push(chunk)
  }
  return packets
}

/** Firmware bug: the first byte of every raw continuation chunk must not be 0x00 or 0x7c. */
export function isPayloadSafe(payload) {
  for (let i = FIRST_CHUNK_DATA; i < payload.length; i += PACKET_SIZE) {
    if (payload[i] === 0x00 || payload[i] === 0x7c) return false
  }
  return true
}

/**
 * Parse an incoming HID report.
 * @returns {{kind:'input', event:{index:number,state:number,type:'button'|'encoder',action:'press'|'release'|'left'|'right'}} | {kind:'info', info:string} | {kind:'ack'} | null}
 */
export function parseIncoming(report) {
  if (report.length < HEADER_SIZE || report[0] !== 0x7c || report[1] !== 0x7c) return null
  const command = report.readUInt16BE(2)
  const length = report.readUInt32LE(4)
  const data = report.subarray(HEADER_SIZE, HEADER_SIZE + length)
  if (command === Command.IN_ACK) return { kind: 'ack' }
  if (command === Command.IN_BUTTON && data.length >= 4) {
    const type = data[2] === 0x02 ? 'encoder' : 'button'
    const action = { 0x01: 'press', 0x02: 'left', 0x03: 'right' }[data[3]] ?? 'release'
    return { kind: 'input', event: { state: data[0], index: data[1], type, action } }
  }
  if (command === Command.IN_DEVICE_INFO) {
    const nul = data.indexOf(0)
    return { kind: 'info', info: data.subarray(0, nul >= 0 ? nul : data.length).toString('ascii') }
  }
  return null
}

export const encodeBrightness = (percent) =>
  Buffer.from(String(Math.max(0, Math.min(100, Math.round(percent)))), 'utf8')

export function encodeLabelStyle(style = {}) {
  return Buffer.from(
    JSON.stringify({
      Align: style.align ?? 'bottom',
      Color: parseInt(style.color ?? 'FFFFFF', 16),
      FontName: style.fontName ?? 'Roboto',
      ShowTitle: style.showTitle ?? true,
      Size: style.size ?? 10,
      Weight: style.weight ?? 80,
    }),
    'utf8',
  )
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const pad2 = (n) => String(n).padStart(2, '0')

export function encodeSmallWindow({ mode = SmallWindowMode.DIAL, cpu = 0, mem = 0, gpu = 0, twelveHour = false } = {}) {
  const d = new Date()
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  const date = `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`
  const weekday = WEEKDAYS[d.getDay()]
  const suffix =
    {
      [SmallWindowMode.DIGITAL_DATE_TIME_WEEKDAY]: `${date} ${weekday}`,
      [SmallWindowMode.DIGITAL_TIME_WEEKDAY]: weekday,
      [SmallWindowMode.DIGITAL_TIME_DATE]: date,
    }[mode] ?? ''
  return Buffer.from(`${mode}|${cpu}|${mem}|${time}|${gpu}|${twelveHour ? '12H' : '24H'}|${suffix}`, 'utf8')
}
