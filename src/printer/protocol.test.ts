import { describe, expect, it } from 'vitest'
import { encodeRows, packet, parsePackets, parseRfid, replyCmd } from './protocol'

// Vectors are the device's own bytes from n1-protocol-facts.md §4 (probe of the owner's N1, 2026-12-13).
const h = (s: string) => Uint8Array.from(s.trim().split(/\s+/), x => parseInt(x, 16))
const hex = (b: ArrayLike<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ')

describe('packet (TX framing + checksum, device vectors)', () => {
  it.each([
    [0xc1, undefined, '03 55 55 c1 01 01 c1 aa aa'], // Connect gets the 03 prefix
    [0x40, [0x08], '55 55 40 01 08 49 aa aa'],
    [0x40, [0x0a], '55 55 40 01 0a 4b aa aa'],
    [0x40, [0x0c], '55 55 40 01 0c 4d aa aa'],
    [0x1a, undefined, '55 55 1a 01 01 1a aa aa'],
    [0xa3, undefined, '55 55 a3 01 01 a3 aa aa'],
    [0xdc, [0x01], '55 55 dc 01 01 dc aa aa'],
  ])('0x%s %j', (cmd, data, want) => {
    expect(hex(packet(cmd, data))).toBe(want)
  })
})

describe('parsePackets (RX stream)', () => {
  const model = '55 55 48 02 0e 02 46 aa aa'
  const status = '55 55 b3 04 00 01 64 64 b6 aa aa'
  it('decodes device replies', () => {
    const { packets, rest } = parsePackets(h(`${model} ${status}`))
    expect(packets.map(p => [p.cmd, hex(p.data)])).toEqual([[0x48, '0e 02'], [0xb3, '00 01 64 64']])
    expect(rest.length).toBe(0)
  })
  it('keeps a split packet as rest until the tail arrives; skips junk and bad checksums', () => {
    const a = parsePackets(h(`00 ff ${model} 55 55 b3 04`))
    expect(a.packets.map(p => p.cmd)).toEqual([0x48])
    expect(hex(a.rest)).toBe('55 55 b3 04')
    const b = parsePackets(new Uint8Array([...a.rest, ...h('00 01 64 64 b6 aa aa')]))
    expect(b.packets.map(p => p.cmd)).toEqual([0xb3])
    expect(parsePackets(h('55 55 48 02 0e 02 47 aa aa')).packets).toEqual([]) // checksum off by one
  })
  it('a stray 55 before a reply does not hold it back (LEN > 64 is junk)', () => {
    expect(parsePackets(h(`55 ${status}`)).packets.map(p => p.cmd)).toEqual([0xb3])
    expect(parsePackets(h(`55 55 00 ff ${model}`)).packets.map(p => p.cmd)).toEqual([0x48])
  })
  it('NotSupported and print-error replies parse like any other', () => {
    expect(parsePackets(h('55 55 00 01 01 00 aa aa')).packets[0]).toEqual({ cmd: 0, data: h('01') })
    expect(parsePackets(packet(0xdb, [0x01])).packets[0]).toEqual({ cmd: 0xdb, data: h('01') })
  })
})

describe('parseRfid', () => {
  it('decodes the owner roll (device bytes): 228 total, 15 used, type 5', () => {
    const rx = h('55 55 1b 28 00 11 22 33 44 55 66 77 09 30 33 32 38 32 34 31 38 33 10 54 45 53 54 30 30 30 30 30 30 30 30 30 30 30 30 00 e4 00 0f 05 e7 aa aa')
    const p = parsePackets(rx).packets[0]
    expect(p.cmd).toBe(0x1b)
    expect(parseRfid(p.data)).toEqual({ barCode: '032824183', total: 228, used: 15, type: 5 })
  })
  it('LEN 1 means no tag; truncated data never throws', () => {
    expect(parseRfid(h('00'))).toBeUndefined()
    expect(parseRfid(h('00 11 22 33 44 55 66 77 09 30'))).toBeUndefined()
  })
})

describe('replyCmd', () => {
  it('maps each request to the reply the facts table lists', () => {
    expect(replyCmd(0x40, [0x08])).toBe(0x48)
    expect(replyCmd(0x40, [0x0a])).toBe(0x4a)
    expect([0xc1, 0x1a, 0x21, 0x23, 0x01, 0x20, 0x03, 0x13, 0x15, 0xe3, 0xa3, 0xf3].map(c => replyCmd(c, [1])))
      .toEqual([0xc2, 0x1b, 0x31, 0x33, 0x02, 0x30, 0x04, 0x14, 0x16, 0xe4, 0xb3, 0xf4])
  })
})

describe('encodeRows', () => {
  const row = (...bytes: number[]) => Uint8Array.from({ length: 12 }, (_, i) => bytes[i] ?? 0)
  const cmds = (ps: Uint8Array[]) => ps.map(p => parsePackets(p).packets[0])

  it('a 0x85 bitmap row: row u16, black-dot counts per 4-byte third, repeat, 12 bytes', () => {
    const r = row(0x80, 0, 0, 0, 0, 0, 0, 0x01, 0xff)
    expect(hex(encodeRows([r])[0])).toBe('55 55 85 12 00 00 01 01 08 01 80 00 00 00 00 00 00 01 ff 00 00 00 e0 aa aa')
  })
  it('merges identical rows into one packet with repeat; blank runs use 0x84', () => {
    const ink = row(0xff)
    const ps = cmds(encodeRows([ink, ink, ink, row(), row(), ink]))
    expect(ps.map(p => [p.cmd, hex(p.data.slice(0, p.cmd === 0x84 ? 3 : 6))])).toEqual([
      [0x85, '00 00 08 00 00 03'],
      [0x84, '00 03 02'],
      [0x85, '00 05 08 00 00 01'],
    ])
  })
  it('caps repeat at 255 (one byte): a 600-row blank run is 255 + 255 + 90, row numbers advance', () => {
    const ps = cmds(encodeRows(Array.from({ length: 600 }, () => row())))
    expect(ps.map(p => [p.cmd, hex(p.data)])).toEqual([
      [0x84, '00 00 ff'], [0x84, '00 ff ff'], [0x84, '01 fe 5a'],
    ])
  })
  it('no rows → no packets', () => {
    expect(encodeRows([])).toEqual([])
  })
})
