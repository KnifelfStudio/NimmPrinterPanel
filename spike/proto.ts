// Throwaway spike (Task 1): minimal NIIMBOT packet codec + READ-ONLY info queries.
// Shared by spike.ts (browser, Web Serial) and probe.ts (Node, raw tty).
// Mirrors @mmote/niimbluelib 0.50.0 (MIT) packet.js / packet_parser.js.
// Nothing here starts a print: no 0x01 PrintStart, 0x03 PageStart, 0x13 SetPageSize, 0x8x rows, 0x2x setters.

export type Packet = { cmd: number; data: Uint8Array }

/** 55 55 CMD LEN DATA.. XOR(CMD,LEN,DATA..) AA AA; Connect (0xC1) gets a 0x03 prefix. */
export function packet(cmd: number, data: number[] = [1]): Uint8Array {
  const cs = data.reduce((a, b) => a ^ b, cmd ^ data.length)
  const p = [0x55, 0x55, cmd, data.length, ...data, cs, 0xaa, 0xaa]
  return new Uint8Array(cmd === 0xc1 ? [0x03, ...p] : p)
}

/** Pull complete packets out of a stream buffer. Garbage before a 55 55 head is skipped. */
export function parsePackets(buf: Uint8Array): { packets: Packet[]; rest: Uint8Array; skipped: number } {
  const packets: Packet[] = []
  let i = 0
  let skipped = 0
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0x55 || buf[i + 1] !== 0x55) { i++; skipped++; continue }
    const len = buf[i + 3]
    const end = i + 4 + len + 3
    if (end > buf.length) break
    const data = buf.slice(i + 4, i + 4 + len)
    const cs = data.reduce((a, b) => a ^ b, buf[i + 2] ^ len)
    if (cs !== buf[i + 4 + len] || buf[end - 2] !== 0xaa || buf[end - 1] !== 0xaa) { i++; skipped++; continue }
    packets.push({ cmd: buf[i + 2], data })
    i = end
  }
  return { packets, rest: buf.slice(i), skipped }
}

export const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ')

const u16 = (d: Uint8Array, o: number) => (d[o] << 8) | d[o + 1]
const ascii = (d: Uint8Array) => String.fromCharCode(...d)
const ver = (d: Uint8Array) => (d.length === 2 ? `${d[0]}.${String(d[1]).padStart(2, '0')} (alt ${(u16(d, 0) / 100).toFixed(2)})` : hex(d))
const battery = (v: number) => (v <= 4 ? `${v * 25}% (level ${v}/4)` : `${v}%`)
const LABEL_TYPES: Record<number, string> = { 0: 'Invalid', 1: 'WithGaps', 2: 'Black', 3: 'Continuous', 4: 'Perforated', 5: 'Transparent', 6: 'PvcTag', 10: 'BlackMarkGap', 11: 'HeatShrinkTube' }
const CONNECT: Record<number, string> = { 0: 'Disconnect', 1: 'Connected(v0)', 2: 'ConnectedNew(v1)', 3: 'ConnectedV3(see statusData)', 90: 'FirmwareErrors' }

function rfid(d: Uint8Array) {
  if (d.length === 1) return { tagPresent: false }
  let o = 8
  const vstr = () => { const n = d[o]; const s = ascii(d.slice(o + 1, o + 1 + n)); o += 1 + n; return s }
  const uuid = hex(d.slice(0, 8)).replace(/ /g, '')
  const barCode = vstr()
  const serial = vstr()
  const allPaper = u16(d, o); const usedPaper = u16(d, o + 2); const type = d[o + 4]; o += 5
  const capacity = o + 2 <= d.length ? u16(d, o) : undefined
  return { tagPresent: true, uuid, barCode, serial, allPaper, usedPaper, remaining: allPaper - usedPaper, consumablesType: `${type} ${LABEL_TYPES[type] ?? '?'}`, capacity }
}

function heartbeatAdvanced1(d: Uint8Array) {
  // niimbluelib parseHeartbeatAdvanced1Response, layout chosen by length
  const at: Record<number, number> = { 10: 8, 13: 9, 19: 15 }
  if (d.length === 20) return { paperInserted: d[18] === 0, paperRfidSuccess: d[19] !== 0 }
  const o = at[d.length]
  if (o === undefined) return { unknownLength: d.length }
  return { lidClosedRaw: d[o] === 0, battery: battery(d[o + 1]), ...(d.length > 10 ? { paperInserted: d[o + 2] === 0, paperRfidSuccess: d[o + 3] !== 0 } : {}) }
}

export type Query = { name: string; cmd: number; data?: number[]; decode?: (d: Uint8Array) => unknown }

const info = (name: string, type: number, decode?: (d: Uint8Array) => unknown): Query => ({ name: `PrinterInfo/${name}`, cmd: 0x40, data: [type], decode })

/** Read-only queries, in the order niimbluelib's connect sequence uses them, plus extra info reads. */
export const QUERIES: Query[] = [
  { name: 'Connect', cmd: 0xc1, decode: (d) => `${d[0]} ${CONNECT[d[0]] ?? '?'}` },
  { name: 'PrinterStatusData', cmd: 0xa5, decode: (d) => d.length >= 13 ? { supportColor: d[10] > 0, protoNum: d[11] * 100 + d[12] } : { short: d.length } },
  info('ModelId', 8, (d) => (d.length === 1 ? d[0] << 8 : u16(d, 0))),
  info('SoftwareVersion', 9, ver),
  info('HardwareVersion', 12, ver),
  info('SerialNumber', 11, (d) => (d.length >= 8 ? ascii(d) : hex(d))),
  info('BluetoothAddress', 13, (d) => hex([...d].reverse()).replace(/ /g, ':')),
  info('BatteryChargeLevel', 10, (d) => battery(d[0])),
  info('Density', 1, (d) => d[0]),
  info('Speed', 2, (d) => d[0]),
  info('LabelType', 3, (d) => `${d[0]} ${LABEL_TYPES[d[0]] ?? '?'}`),
  info('PrintheadWidth(type4)', 4, (d) => (d.length === 2 ? u16(d, 0) : hex(d))),
  info('Language', 6, (d) => d[0]),
  info('AutoShutdownTime', 7, (d) => d[0]),
  info('PrintMode', 14, (d) => d[0]),
  info('Area', 15),
  {
    name: 'Heartbeat/PrinterInfo(3)', cmd: 0xdc, data: [3],
    decode: (d) => d.length === 10 ? { hw: ver(d.slice(0, 2)), fw: ver(d.slice(2, 4)), printheadWidth: u16(d, 4), resolutionClass: d[6], printheadAlignment: d[7], supportsRFID: !!d[8], supportsWriteRFID: !!d[9] } : { len: d.length },
  },
  { name: 'Heartbeat/Advanced1(1)', cmd: 0xdc, data: [1], decode: heartbeatAdvanced1 },
  { name: 'Heartbeat/Basic(2)', cmd: 0xdc, data: [2] },
  { name: 'Heartbeat/Advanced2(4)', cmd: 0xdc, data: [4] },
  { name: 'RfidInfo (label roll)', cmd: 0x1a, decode: rfid },
  { name: 'RfidInfo2 (ribbon)', cmd: 0x1c, decode: rfid },
  { name: 'GetPaperInfo', cmd: 0x59 },
  { name: 'GetPrinterCapabilities', cmd: 0xaf },
  { name: 'PrintStatus', cmd: 0xa3, decode: (d) => d.length >= 4 ? { page: u16(d, 0), printPct: d[2], feedPct: d[3], error: d.length === 10 ? d[8] : 0 } : { len: d.length } },
]

/** In_PrintError (0xDB) / In_NotSupported (0x00) replies. */
export function describeReply(q: Query, p: Packet): string {
  if (p.cmd === 0x00) return 'NotSupported'
  if (p.cmd === 0xdb) return `PrintError ${p.data[0]}`
  try {
    return q.decode ? JSON.stringify(q.decode(p.data)) : '(no decoder)'
  } catch (e) {
    return `decode failed: ${e}`
  }
}
