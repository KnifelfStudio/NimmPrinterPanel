import { N1 } from './protocol'
import { Listeners, type Transport } from './transport'

// UNVERIFIED on the owner's N1: the service/characteristic ids come from niimbluelib + the niimbot wiki (facts §1
// "BLE", FROM-SOURCE) and the N1's advertised name is unknown (facts §7 item 5). They live in N1.ble only.
// Packets are written whole (≤ 25 bytes each), one writeValueWithoutResponse per packet, as niimbluelib's
// NiimbotBluetoothClient (0.50.0) does: it never splits packets (Task 13 review). A 25-byte write needs an MTU
// above the default 23 (20 B of payload): when a write longer than 20 B fails, this one and every later one go
// in 20-byte chunks (UNVERIFIED on the N1 that it reassembles them, manual-checklist B).
// Single-use: after close() create a new BleTransport (requestBle) for the next connect.

// Minimal Web Bluetooth typings (not in TS's DOM lib).
type Char = EventTarget & {
  value?: DataView
  startNotifications(): Promise<unknown>
  writeValueWithoutResponse(b: BufferSource): Promise<void>
}
export type BleDeviceLike = EventTarget & {
  name?: string
  gatt?: { connected: boolean; connect(): Promise<{ getPrimaryService(s: string): Promise<{ getCharacteristic(c: string): Promise<Char> }> }>; disconnect(): void }
}
type Bluetooth = {
  requestDevice(o: { filters: ({ namePrefix: string } | { services: string[] })[]; optionalServices: string[] }): Promise<BleDeviceLike>
}
const bluetooth = () => (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth

/** Default ATT payload: MTU 23 − 3. */
const CHUNK = 20
/** gatt.connect() can hang with the printer off or out of range; the connect dialog would show 连接中 forever. */
const OPEN_MS = 15_000

export class BleTransport implements Transport {
  readonly kind = 'ble'
  readonly device: BleDeviceLike
  private l = new Listeners()
  private ch?: Char
  private queue: Promise<void> = Promise.resolve()
  /** Set once a whole-packet write failed: from then on packets go in CHUNK-byte writes. */
  private split = false
  onData = this.l.onData
  onClose = this.l.onClose

  constructor(device: BleDeviceLike) {
    this.device = device
  }

  async open() {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      // NetworkError: the connect dialog shows it as 蓝牙连接失败 with its checklist.
      timer = setTimeout(() => reject(Object.assign(new Error('蓝牙连接超时'), { name: 'NetworkError' })), OPEN_MS)
    })
    try {
      await Promise.race([this.connect(), late])
    } catch (e) {
      this.device.gatt?.disconnect()
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  private async connect() {
    const server = await this.device.gatt!.connect()
    this.device.addEventListener('gattserverdisconnected', this.l.end)
    const ch = await (await server.getPrimaryService(N1.ble.service)).getCharacteristic(N1.ble.characteristic)
    ch.addEventListener('characteristicvaluechanged', () => {
      const v = ch.value
      if (v) this.l.emit(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)))
    })
    await ch.startNotifications()
    this.ch = ch
  }

  // GATT allows one operation at a time, so writes go through a queue. A failed write rejects only itself.
  write(d: Uint8Array) {
    const ch = this.ch
    if (!ch) return Promise.reject(new Error('not open'))
    const send = (b: Uint8Array) => ch.writeValueWithoutResponse(b as Uint8Array<ArrayBuffer>)
    const w = this.queue.then(async () => {
      if (!this.split || d.length <= CHUNK) {
        try {
          return await send(d)
        } catch (e) {
          if (d.length <= CHUNK) throw e // nothing smaller to try: the link itself failed
          this.split = true
        }
      }
      for (let i = 0; i < d.length; i += CHUNK) await send(d.subarray(i, i + CHUNK))
    })
    this.queue = w.catch(() => {})
    return w
  }

  async close() {
    this.device.gatt?.disconnect()
    this.l.end()
  }
}

/** Opens the browser's Bluetooth chooser. Name filter like niimbluelib (first letter) or the NIIMBOT service. */
export async function requestBle(): Promise<BleTransport> {
  const bt = bluetooth()
  if (!bt) throw new Error('此浏览器不支持 Web Bluetooth')
  const dev = await bt.requestDevice({ filters: [{ namePrefix: 'N' }, { services: [N1.ble.service] }], optionalServices: [N1.ble.service] })
  return new BleTransport(dev)
}
