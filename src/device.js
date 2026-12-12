import { EventEmitter } from 'node:events'
import HID from 'node-hid'
import {
  Command,
  INTERFACE_NUMBER,
  PACKET_SIZE,
  PRODUCT_ID,
  VENDOR_ID,
  buildChunkedPackets,
  buildSimplePacket,
  encodeBrightness,
  encodeLabelStyle,
  encodeSmallWindow,
  parseIncoming,
} from './protocol.js'
import { buildButtonZip } from './zip.js'

/** Find the D200's deck interface (interface 0; interface 1+ are keyboard/consumer HID). */
export function findD200() {
  return HID.devices().find(
    (d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID && d.interface === INTERFACE_NUMBER,
  )
}

/**
 * Events: 'input' ({index,state,type,action}), 'info' (string), 'error' (Error), 'disconnect'.
 */
export class D200 extends EventEmitter {
  #hid
  #queue = Promise.resolve()
  #closed = false

  static async open() {
    const info = findD200()
    if (!info) throw new Error('Ulanzi D200 not found (is it plugged in?)')
    const hid = await HID.HIDAsync.open(info.path)
    return new D200(hid)
  }

  constructor(hid) {
    super()
    this.#hid = hid
    hid.on('data', (data) => {
      const parsed = parseIncoming(data)
      if (!parsed || parsed.kind === 'ack') return
      if (parsed.kind === 'input') this.emit('input', parsed.event)
      else if (parsed.kind === 'info') this.emit('info', parsed.info)
    })
    hid.on('error', (e) => {
      if (this.#closed) return
      this.emit('error', e)
      this.emit('disconnect')
    })
  }

  setBrightness(percent) {
    return this.#write([buildSimplePacket(Command.SET_BRIGHTNESS, encodeBrightness(percent))])
  }

  setLabelStyle(style) {
    return this.#write([buildSimplePacket(Command.SET_LABEL_STYLE, encodeLabelStyle(style))])
  }

  /** Also works as the keep-alive: Ulanzi Studio resends it every few seconds. */
  setSmallWindow(data) {
    return this.#write([buildSimplePacket(Command.SET_SMALL_WINDOW, encodeSmallWindow(data))])
  }

  lockScreen() {
    return this.#write([buildSimplePacket(Command.LOCK_SCREEN)])
  }

  unlockScreen() {
    return this.#write([buildSimplePacket(Command.UNLOCK_SCREEN)])
  }

  /** @param {{col,row,name?,iconPng?}[]} buttons */
  async setButtons(buttons, { partial = false, smallWindowMode = -1, backgroundPng } = {}) {
    const zip = await buildButtonZip(buttons, { smallWindowMode, backgroundPng })
    const cmd = partial ? Command.PARTIAL_UPDATE_BUTTONS : Command.SET_BUTTONS
    return this.#write(buildChunkedPackets(cmd, zip))
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    await this.#queue.catch(() => {})
    try {
      await this.#hid.close()
    } catch {}
  }

  // Writes are serialized: a ZIP upload must not interleave with keep-alives.
  #write(packets) {
    const job = this.#queue.then(async () => {
      if (this.#closed) return
      for (const p of packets) {
        if (p.length !== PACKET_SIZE) throw new Error(`bad packet size ${p.length}`)
        const out = Buffer.alloc(PACKET_SIZE + 1) // report ID 0 prefix
        p.copy(out, 1)
        await this.#hid.write(out)
      }
    })
    this.#queue = job.catch(() => {})
    return job
  }
}
