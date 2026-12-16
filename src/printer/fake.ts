import { packet, parsePackets, type Packet } from './protocol'
import type { Transport } from './transport'

// Shared by the printer tests and the dev-only fake printer (`?fakePrinter=1`, src/main.tsx): no Web Serial needed.
export const h = (s: string) => Uint8Array.from(s.trim().split(/\s+/), x => parseInt(x, 16))
/** The owner's roll as the N1 reported it (facts §4): 032824183, 228 total, 15 used, type 5. */
export const RFID = h('00 11 22 33 44 55 66 77 09 30 33 32 38 32 34 31 38 33 10 54 45 53 54 30 30 30 30 30 30 30 30 30 30 30 30 00 e4 00 0f 05')

/**
 * A fake N1 that answers byte-for-byte like the device in n1-protocol-facts.md §4/§5 (D110 sequence).
 * A page counts as printed `printPolls` status polls after PageEnd (until then the poll shows it in progress).
 * `hook(p)` runs after each request is handled, to inject closes and 0xdb errors. `fx(p)` makes that packet's
 * write hang forever or reject; `status(n)` overrides the n-th status reply.
 */
export class FakeN1 implements Transport {
  kind = 'serial' as const
  log: Packet[] = []
  page = 0
  queued = 0
  /** Status polls that still show a page in progress after PageEnd (the real N1 takes ~1.1 s, facts §8). */
  printPolls = 1
  closed = false
  chunk = 0 // >0: deliver replies in pieces of this many bytes
  info: Record<number, string | null> = { 8: '0e 02', 9: '05 0b', 10: '04', 3: '05' }
  silent = new Set<number>() // commands left unanswered
  hook?: (p: Packet, f: FakeN1) => void
  fx?: (p: Packet) => 'hang' | 'fail' | undefined
  status?: (n: number) => number[]
  polls = 0
  private rx: Uint8Array = new Uint8Array(0)
  private data = new Set<(d: Uint8Array) => void>()
  private close_ = new Set<() => void>()

  async open() {}
  async close() { this.drop() }
  drop() { if (!this.closed) { this.closed = true; this.close_.forEach(cb => cb()) } }
  onData(cb: (d: Uint8Array) => void) { this.data.add(cb); return () => { this.data.delete(cb) } }
  onClose(cb: () => void) { this.close_.add(cb); return () => { this.close_.delete(cb) } }
  send(cmd: number, data: number[] | Uint8Array) {
    const b = packet(cmd, [...data])
    const parts = this.chunk ? Array.from({ length: Math.ceil(b.length / this.chunk) }, (_, i) => b.slice(i * this.chunk, (i + 1) * this.chunk)) : [b]
    queueMicrotask(() => { if (!this.closed) parts.forEach(p => this.data.forEach(cb => cb(p))) })
  }
  async write(d: Uint8Array) {
    if (this.closed) throw new Error('closed')
    const r = parsePackets(new Uint8Array([...this.rx, ...d]))
    this.rx = r.rest
    for (const p of r.packets) {
      this.log.push(p)
      if (!this.silent.has(p.cmd)) this.answer(p)
      this.hook?.(p, this)
      const fx = this.fx?.(p)
      if (fx === 'hang') return new Promise<void>(() => {})
      if (fx === 'fail') throw new Error('io error')
    }
  }
  private answer({ cmd, data }: Packet) {
    if (cmd === 0x40) {
      const v = this.info[data[0]]
      return v ? this.send(0x40 + data[0], h(v)) : this.send(0x00, [1])
    }
    if (cmd === 0xa3) {
      if (this.status) return this.send(0xb3, this.status(this.polls++))
      if (this.queued) {
        if (this.queued++ <= this.printPolls) return this.send(0xb3, [0, this.page, Math.min(99, this.queued * 20), 0])
        this.queued = 0
        this.page++
      }
      return this.send(0xb3, [0, this.page, 100, 100])
    }
    if (cmd === 0xe3) this.queued = 1
    if (cmd === 0x01) this.page = 0
    const reply: Record<number, [number, number[] | Uint8Array]> = {
      0xc1: [0xc2, [2]], 0x1a: [0x1b, RFID], 0x21: [0x31, [1]], 0x23: [0x33, [1]], 0x01: [0x02, [1]], 0x20: [0x30, [1]],
      0x03: [0x04, [1]], 0x13: [0x14, [1]], 0x15: [0x16, [1]], 0xe3: [0xe4, [1]], 0xf3: [0xf4, [1]],
    }
    if (reply[cmd]) this.send(...reply[cmd])
  }
  count(cmd: number) { return this.log.filter(p => p.cmd === cmd).length }
}
