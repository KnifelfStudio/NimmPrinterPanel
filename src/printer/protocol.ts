// NIIMBOT packet protocol, the N1 subset (docs/superpowers/specs/n1-protocol-facts.md §5).
// Framing mirrors @mmote/niimbluelib 0.50.0 (MIT), the reference; device bytes in facts §4 are the test vectors.

export type Packet = { cmd: number; data: Uint8Array }

/** N1 constants (facts §1, §5). One model, so a plain object. */
export const N1 = {
  modelId: 3586,
  labelType: { gap: 1, transparent: 5 },
  usb: { usbVendorId: 0x3513, usbProductId: 0x0002 },
  baudRate: 115200, // USB CDC ignores it; niimbluelib opens at 115200
  // FROM-SOURCE (niimbluelib + wiki), not yet tried on the owner's N1 (facts §7 item 5).
  ble: { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', characteristic: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
} as const

export const CMD = {
  notSupported: 0x00, connect: 0xc1, info: 0x40, rfid: 0x1a, printError: 0xdb,
  density: 0x21, labelType: 0x23, printStart: 0x01, printClear: 0x20, pageStart: 0x03, pageSize: 0x13,
  quantity: 0x15, blankRows: 0x84, bitmapRow: 0x85, pageEnd: 0xe3, status: 0xa3, printEnd: 0xf3,
} as const

/** PrinterInfo (0x40) keys we read. The reply command is 0x40 + key. */
export const INFO = { labelType: 3, modelId: 8, firmware: 9, battery: 10 } as const

// Request → reply command (facts §5 table). PrinterInfo replies with 0x40 + key.
const REPLY: Record<number, number> = {
  0xc1: 0xc2, 0x1a: 0x1b, 0x21: 0x31, 0x23: 0x33, 0x01: 0x02, 0x20: 0x30, 0x03: 0x04,
  0x13: 0x14, 0x15: 0x16, 0xe3: 0xe4, 0xa3: 0xb3, 0xf3: 0xf4,
}
export const replyCmd = (cmd: number, data: ArrayLike<number>) => (cmd === CMD.info ? 0x40 + data[0] : REPLY[cmd])

export const u16 = (v: number) => [(v >> 8) & 0xff, v & 0xff]

/** 55 55 CMD LEN DATA.. XOR(CMD,LEN,DATA..) AA AA; Connect (0xC1) gets a 0x03 prefix. */
export function packet(cmd: number, data: ArrayLike<number> = [1]): Uint8Array {
  const d = Array.from(data)
  const cs = d.reduce((a, b) => a ^ b, cmd ^ d.length)
  const p = [0x55, 0x55, cmd, d.length, ...d, cs, 0xaa, 0xaa]
  return new Uint8Array(cmd === CMD.connect ? [0x03, ...p] : p)
}

/** Pulls complete packets out of a stream buffer; replies can be split or merged. Junk before 55 55 is skipped. */
export function parsePackets(buf: Uint8Array): { packets: Packet[]; rest: Uint8Array } {
  const packets: Packet[] = []
  let i = 0
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0x55 || buf[i + 1] !== 0x55) { i++; continue }
    const len = buf[i + 3]
    if (len > 64) { i++; continue } // no N1 reply is that long (RFID: 44): a stray 55 must not hold back the stream
    const end = i + 4 + len + 3
    if (end > buf.length) break
    const data = buf.slice(i + 4, i + 4 + len)
    const cs = data.reduce((a, b) => a ^ b, buf[i + 2] ^ len)
    if (cs !== buf[i + 4 + len] || buf[end - 2] !== 0xaa || buf[end - 1] !== 0xaa) { i++; continue }
    packets.push({ cmd: buf[i + 2], data })
    i = end
  }
  return { packets, rest: buf.slice(i) }
}

/** RfidInfo (0x1B) payload: uuid[8], barCode (u8 len + ascii), serial (u8 len + ascii), total u16, used u16, type u8. */
export function parseRfid(d: Uint8Array): { barCode: string; total: number; used: number; type: number } | undefined {
  let o = 8
  const str = () => { const n = d[o] ?? 0; const s = String.fromCharCode(...d.slice(o + 1, o + 1 + n)); o += 1 + n; return s }
  if (d.length <= o) return undefined
  const barCode = str()
  str() // roll serial: per physical roll, not used
  if (o + 5 > d.length) return undefined
  return { barCode, total: (d[o] << 8) | d[o + 1], used: (d[o + 2] << 8) | d[o + 3], type: d[o + 4] }
}

const bits = (v: number) => { let n = 0; for (; v; v &= v - 1) n++; return n }

/**
 * Packed print rows (toPacked) → one-way row packets. Identical consecutive rows merge into one packet with a
 * repeat count capped at 255 (one byte). Blank runs: 0x84 [row u16, repeat]. Others: 0x85 [row u16, c1, c2, c3,
 * repeat, bytes], cN = black dots in each third of the row ("split" counts, facts §5).
 * ponytail: no 0x83 sparse rows; 0x85 carries any row, 0x83 only saves bytes on near-empty rows.
 */
export function encodeRows(rows: Uint8Array[]): Uint8Array[] {
  const out: Uint8Array[] = []
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
  for (let y = 0; y < rows.length;) {
    const r = rows[y]
    let n = 1
    while (n < 255 && y + n < rows.length && same(rows[y + n], r)) n++
    if (r.every(v => v === 0)) out.push(packet(CMD.blankRows, [...u16(y), n]))
    else {
      const third = Math.max(1, Math.floor(r.length / 3))
      const c = [0, 0, 0]
      r.forEach((v, i) => { c[Math.min(2, Math.floor(i / third))] += bits(v) })
      out.push(packet(CMD.bitmapRow, [...u16(y), ...c, n, ...r]))
    }
    y += n
  }
  return out
}
