// Throwaway spike page (Task 1): connect over Web Serial or Web Bluetooth and run the READ-ONLY
// info queries from proto.ts. Never prints. Run: `npx vite spike`, open the printed localhost URL in Chrome/Edge.
import { QUERIES, packet, parsePackets, describeReply, hex, type Packet } from './proto.ts'

// Minimal Web Serial / Web Bluetooth typings (not in TS's DOM lib).
type SerialPort = {
  open(o: { baudRate: number }): Promise<void>
  close(): Promise<void>
  readable: ReadableStream<Uint8Array>
  writable: WritableStream<Uint8Array>
  getInfo(): { usbVendorId?: number; usbProductId?: number }
}
type BleChar = EventTarget & { value?: DataView; startNotifications(): Promise<unknown>; writeValueWithoutResponse(b: BufferSource): Promise<void> }
type BleDevice = { name?: string; gatt?: { connect(): Promise<{ getPrimaryService(s: string): Promise<{ getCharacteristic(c: string): Promise<BleChar> }> }> } }
const nav = navigator as Navigator & {
  serial?: { requestPort(o?: { filters: { usbVendorId: number }[] }): Promise<SerialPort> }
  bluetooth?: { requestDevice(o: { filters: ({ namePrefix: string } | { services: string[] })[]; optionalServices: string[] }): Promise<BleDevice> }
}

const N1_USB_VENDOR_ID = 0x3513 // NIIMBOT, seen on the owner's N1 (PID 0x0002)
const BLE_SERVICE = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2' // niimbluelib BleDefaultConfiguration
const BLE_CHAR = 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' // niimbot wiki "connecting"

const out = document.getElementById('out') as HTMLPreElement
const log = (s: string) => { out.textContent += s + '\n' }

// Incoming byte stream → packet queue.
let rx: Uint8Array = new Uint8Array(0)
let queue: Packet[] = []
let wake: (() => void) | undefined
function feed(chunk: Uint8Array) {
  const r = parsePackets(new Uint8Array([...rx, ...chunk]))
  rx = r.rest
  queue.push(...r.packets)
  wake?.()
}
async function nextPacket(ms: number): Promise<Packet | undefined> {
  const end = Date.now() + ms
  while (!queue.length && Date.now() < end) {
    await new Promise<void>((res) => { wake = res; setTimeout(res, end - Date.now()) })
  }
  return queue.shift()
}

async function runQueries(write: (b: Uint8Array) => Promise<void>) {
  for (const q of QUERIES) {
    queue = []
    const tx = packet(q.cmd, q.data)
    await write(tx)
    const ms = q.cmd === 0x1a || q.cmd === 0x1c ? 5500 : 1500
    const p = await nextPacket(ms)
    log(`\n## ${q.name}\nTX ${hex(tx)}`)
    log(p ? `RX cmd 0x${p.cmd.toString(16)} data [${hex(p.data)}] → ${describeReply(q, p)}` : `RX (nothing within ${ms} ms)`)
  }
  log('\n# done')
}

async function usb() {
  if (!nav.serial) return log('此浏览器不支持 Web Serial（请用桌面版 Chrome/Edge）')
  const port = await nav.serial.requestPort({ filters: [{ usbVendorId: N1_USB_VENDOR_ID }] })
  await port.open({ baudRate: 115200 })
  const info = port.getInfo()
  log(`# USB VID 0x${info.usbVendorId?.toString(16)} PID 0x${info.usbProductId?.toString(16)}`)
  const reader = port.readable.getReader()
  const writer = port.writable.getWriter()
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (value) feed(value)
      if (done) break
    }
  })().catch((e) => log(`read loop ended: ${e}`))
  try {
    await runQueries((b) => writer.write(b))
  } finally {
    reader.releaseLock()
    writer.releaseLock()
    await port.close().catch(() => {})
  }
}

async function ble() {
  if (!nav.bluetooth) return log('此浏览器不支持 Web Bluetooth')
  // BLE name of the N1 is unverified, so filter like niimbluelib: first letter of the model OR the service.
  const dev = await nav.bluetooth.requestDevice({ filters: [{ namePrefix: 'N' }, { services: [BLE_SERVICE] }], optionalServices: [BLE_SERVICE] })
  log(`# BLE ${dev.name}`)
  const server = await dev.gatt!.connect()
  const ch = await (await server.getPrimaryService(BLE_SERVICE)).getCharacteristic(BLE_CHAR)
  ch.addEventListener('characteristicvaluechanged', () => {
    const v = ch.value!
    feed(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
  })
  await ch.startNotifications()
  await runQueries((b) => ch.writeValueWithoutResponse(b as Uint8Array<ArrayBuffer>))
}

const guard = (f: () => Promise<void>) => () => { out.textContent = ''; f().catch((e) => log(`错误: ${e}`)) }
document.getElementById('usb')!.addEventListener('click', guard(usb))
document.getElementById('ble')!.addEventListener('click', guard(ble))
