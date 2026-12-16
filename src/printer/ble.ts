import { N1 } from './protocol'
import { Listeners, type Transport } from './transport'

// UNVERIFIED on the owner's N1: the service/characteristic ids come from niimbluelib + the niimbot wiki (facts §1
// "BLE", FROM-SOURCE) and the N1's advertised name is unknown (facts §7 item 5). They live in N1.ble only.
// Packets are written whole (≤ 25 bytes each), one writeValueWithoutResponse per packet, as niimbluelib's
// NiimbotBluetoothClient (0.50.0) does: it never splits packets (Task 13 review). Fallback if a BLE print
// garbles: chunk writes to 20 B (manual-checklist B).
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

export class BleTransport implements Transport {
  readonly kind = 'ble'
  readonly device: BleDeviceLike
  private l = new Listeners()
  private ch?: Char
  private queue: Promise<void> = Promise.resolve()
  onData = this.l.onData
  onClose = this.l.onClose

  constructor(device: BleDeviceLike) {
    this.device = device
  }

  async open() {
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
    const w = this.queue.then(() => ch.writeValueWithoutResponse(d as Uint8Array<ArrayBuffer>))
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
