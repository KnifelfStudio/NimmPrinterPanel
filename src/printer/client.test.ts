import { describe, expect, it } from 'vitest'
import type { Bitmap1 } from '../core/bitmap'
import { PrinterClient, type PrintOptions, type PrinterState } from './client'
import { FakeN1 } from './fake'
import { packet } from './protocol'

const hex = (b: ArrayLike<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ')

const FAST = { gapMs: 0, pollMs: 1, replyMs: 50, rfidMs: 50, stallMs: 40, labelMs: 1000 }
const opts: PrintOptions = { density: 2, labelType: 'transparent', orientation: 'h', headDots: 96, offsetXDots: 0, offsetYDots: 0 }
// 240 × 112 displayed landscape label with one vertical line at displayed x 100 → print row 100, all 96 dots.
const label = (): Bitmap1 => {
  const b: Bitmap1 = { w: 240, h: 112, data: new Uint8Array(240 * 112) }
  for (let y = 0; y < 112; y++) b.data[y * 240 + 100] = 1
  return b
}
const labels = (n: number) => Array.from({ length: n }, label)

async function ready(f = new FakeN1()) {
  const c = new PrinterClient(FAST)
  await c.connect(f)
  return { c, f }
}

describe('PrinterClient.connect', () => {
  it('handshakes and reads model, battery, firmware, label type and the RFID roll', async () => {
    const f = new FakeN1()
    const c = new PrinterClient(FAST)
    const states: PrinterState[] = []
    c.onState = s => states.push(s)
    expect(c.state).toBe('idle')
    const info = await c.connect(f)
    expect(info).toEqual({
      model: 'N1', modelId: 3586, headDots: 96, battery: 4, firmware: '5.11', labelType: 5,
      labelsLeft: 213, roll: { barCode: '032824183', total: 228, used: 15, type: 5 },
    })
    expect(states).toEqual(['connecting', 'ready'])
    expect(hex(packet(f.log[0].cmd, [...f.log[0].data]))).toBe('03 55 55 c1 01 01 c1 aa aa')
    expect(f.log.some(p => p.cmd === 0xdc)).toBe(false) // no heartbeat: lid polarity unverified (facts §1)
  })
  it('works when replies arrive one byte at a time', async () => {
    const f = new FakeN1()
    f.chunk = 1
    const { c } = await ready(f)
    expect(c.info?.labelsLeft).toBe(213)
  })
  it('NotSupported or silent optional queries leave fields undefined; unknown model id is kept', async () => {
    const f = new FakeN1()
    f.info = { 8: '0e 01' }
    f.silent.add(0x1a)
    const { c } = await ready(f)
    expect(c.info).toEqual({ model: '未知型号（ID 3585）', modelId: 3585, headDots: 96 })
  })
  it('a model read that goes unanswered once is retried; never answered → taken as N1', async () => {
    const f = new FakeN1()
    const send = f.send.bind(f)
    let dropped = 0
    f.send = (cmd, data) => { if (cmd === 0x48 && dropped++ === 0) return; send(cmd, data) } // first model reply lost
    const { c } = await ready(f)
    expect(c.info).toMatchObject({ model: 'N1', modelId: 3586 })
    expect(f.log.filter(p => p.cmd === 0x40 && p.data[0] === 8)).toHaveLength(2)
    const g = new FakeN1()
    g.silent.add(0x40)
    const { c: d } = await ready(g)
    expect(d.info).toMatchObject({ model: 'N1', modelId: undefined })
  })
  it('no handshake reply → rejects with the §9.4 message and state error', async () => {
    const f = new FakeN1()
    f.silent.add(0xc1)
    const c = new PrinterClient(FAST)
    await expect(c.connect(f)).rejects.toThrow('打印机没有响应，请确认已开机后重试')
    expect(c.state).toBe('error')
    expect(f.closed).toBe(true)
  })
  it('a transport that closes later → state error; disconnect() → idle', async () => {
    const { c, f } = await ready()
    f.drop()
    expect(c.state).toBe('error')
    const g = await ready()
    await g.c.disconnect()
    expect(g.c.state).toBe('idle')
    expect(g.f.closed).toBe(true)
  })
})

describe('PrinterClient.print', () => {
  it('3 labels: printed 3, progress 1,2,3, the D110 sequence on the wire', async () => {
    const { c, f } = await ready()
    f.log = []
    const progress: number[] = []
    const states: PrinterState[] = []
    c.onState = s => states.push(s)
    expect(await c.print(labels(3), opts, n => progress.push(n))).toEqual({ printed: 3 })
    expect(progress).toEqual([1, 2, 3])
    expect(states).toEqual(['printing', 'ready'])
    // Sequence without rows and status polls.
    const seq = f.log.filter(p => p.cmd < 0x80 || p.cmd === 0xe3 || p.cmd === 0xf3).map(p => `${p.cmd.toString(16)}:${hex(p.data)}`)
    const page = ['20:01', '3:01', '13:00 f0 00 60', '15:00 01', 'e3:01']
    expect(seq).toEqual(['21:02', '23:05', '1:01', ...page, ...page, ...page, 'f3:01'])
    // Rows: 240 feed rows → blank 0–99, the full ink row 100 (32 dots per third), blank 101–239.
    const firstPage = f.log.slice(f.log.findIndex(p => p.cmd === 0x13), f.log.findIndex(p => p.cmd === 0xe3))
    expect(firstPage.filter(p => p.cmd >= 0x80).map(p => `${p.cmd.toString(16)}:${hex(p.data.slice(0, 6))}`))
      .toEqual(['84:00 00 64', '85:00 64 20 20 20 01', '84:00 65 8b'])
  })
  it('labelType gap and density are sent; density is clamped to 1–3', async () => {
    const { c, f } = await ready()
    f.log = []
    await c.print(labels(1), { ...opts, labelType: 'gap', density: 9 }, () => {})
    expect(f.log.slice(0, 2).map(p => `${p.cmd.toString(16)}:${hex(p.data)}`)).toEqual(['21:03', '23:01'])
  })
  it('accepts an async iterable (just-in-time rendering)', async () => {
    const { c } = await ready()
    async function* gen() { for (let i = 0; i < 2; i++) yield label() }
    expect(await c.print(gen(), opts, () => {})).toEqual({ printed: 2 })
  })
  it('transport closes after label 2 is confirmed → printed 2 + disconnected, never 3', async () => {
    const { c, f } = await ready()
    let starts = 0
    f.hook = (p, f) => { if (p.cmd === 0x03 && ++starts === 3) f.drop() }
    const progress: number[] = []
    const r = await c.print(labels(3), opts, n => progress.push(n))
    expect(r).toEqual({ printed: 2, error: { code: 'disconnected', message: '连接已断开' } })
    expect(progress).toEqual([1, 2])
    expect(c.state).toBe('error')
  })
  it('closes after label 2 was sent but before the printer confirmed it → printed 1 (never over-claims)', async () => {
    const { c, f } = await ready()
    let ends = 0
    f.hook = (p, f) => { if (p.cmd === 0xe3 && ++ends === 2) f.drop() }
    expect(await c.print(labels(3), opts, () => {})).toMatchObject({ printed: 1, error: { code: 'disconnected' } })
  })
  it('abort stops after the current label and still ends the job', async () => {
    const { c, f } = await ready()
    const ac = new AbortController()
    f.log = []
    const r = await c.print(labels(3), { ...opts, signal: ac.signal }, n => { if (n === 1) ac.abort() })
    expect(r).toEqual({ printed: 1, error: { code: 'aborted', message: '已停止打印' } })
    expect(f.count(0x03)).toBe(1)
    expect(f.count(0xf3)).toBe(1)
    expect(c.state).toBe('ready')
    expect(await c.print(labels(1), { ...opts, signal: ac.signal }, () => {})).toMatchObject({ printed: 0, error: { code: 'aborted' } })
  })
  it.each([
    [1, 'cover-open', '打印机盖未合上'],
    [2, 'no-labels', '未检测到标签，请检查标签卷'],
    [3, 'other', '电量过低，请充电后继续'],
    [7, 'other', '打印头过热，请稍候再试'],
    [0x63, 'other', '打印机无响应（错误码 0x63）'],
  ])('printer error 0xdb [%i] during label 2 → printed 1, %s', async (code, kind, message) => {
    const { c, f } = await ready()
    let starts = 0
    f.hook = (p, f) => { if (p.cmd === 0x03 && ++starts === 2) f.send(0xdb, [code]) }
    f.log = []
    expect(await c.print(labels(3), opts, () => {})).toEqual({ printed: 1, error: { code: kind, message } })
    expect(f.count(0xe3)).toBeLessThanOrEqual(2)
    expect(f.count(0xf3)).toBe(1) // PrintEnd, best effort
    expect(c.state).toBe('ready')
  })
  it('an error during the one-way rows stops the remaining rows at once', async () => {
    const { c, f } = await ready()
    f.hook = (p, f) => { if (p.cmd === 0x84 && p.data[1] === 0) f.send(0xdb, [1]) } // first row packet of the page
    f.log = []
    expect(await c.print(labels(1), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'cover-open' } })
    expect(f.log.filter(p => p.cmd === 0x84 || p.cmd === 0x85).length).toBe(1)
    expect(f.count(0xe3)).toBe(0)
  })
  it('an error arriving while polling status also stops the job', async () => {
    const { c, f } = await ready()
    f.silent.add(0xa3)
    f.hook = (p, f) => { if (p.cmd === 0xa3) f.send(0xdb, [2]) }
    expect(await c.print(labels(2), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'no-labels' } })
  })
  it('a row write that never settles + a printer error → ends with that error, not stuck in printing', async () => {
    const { c, f } = await ready()
    f.fx = p => (p.cmd === 0x84 ? 'hang' : undefined)
    f.hook = (p, f) => { if (p.cmd === 0x84) f.send(0xdb, [1]) }
    expect(await c.print(labels(2), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'cover-open' } })
    expect(c.state).toBe('ready')
  })
  it('a row write that never settles → bounded by replyMs, link closed: disconnected + state error', async () => {
    const { c, f } = await ready()
    const ac = new AbortController()
    f.fx = p => (p.cmd === 0x84 ? 'hang' : undefined)
    f.hook = p => { if (p.cmd === 0x84) ac.abort() } // abort can't interrupt a write; the bound does
    const r = await c.print(labels(2), { ...opts, signal: ac.signal }, () => {})
    expect(r).toEqual({ printed: 0, error: { code: 'disconnected', message: '连接已断开' } })
    expect(c.state).toBe('error')
    expect(f.closed).toBe(true)
  })
  it('a write that rejects ends the link: disconnected, transport closed, state error', async () => {
    const { c, f } = await ready()
    let starts = 0
    f.fx = p => (p.cmd === 0x03 && ++starts === 2 ? 'fail' : undefined)
    expect(await c.print(labels(3), opts, () => {})).toMatchObject({ printed: 1, error: { code: 'disconnected' } })
    expect(f.closed).toBe(true)
    expect(c.state).toBe('error')
  })
  it('the transport drops during the status poll after the PageEnd reply → printed counts only confirmed labels', async () => {
    const { c, f } = await ready()
    let ends = 0
    f.hook = (p, f) => {
      if (p.cmd === 0xe3) ends++
      if (p.cmd === 0xa3 && ends === 2) f.drop()
    }
    expect(await c.print(labels(3), opts, () => {})).toMatchObject({ printed: 1, error: { code: 'disconnected' } })
  })
  it('unsolicited 0xD3 (In_PrinterCheckLine) between rows and polls is ignored', async () => {
    const { c, f } = await ready()
    f.hook = (p, f) => { if (p.cmd === 0x84 || p.cmd === 0x85 || p.cmd === 0xa3) f.send(0xd3, [0x00, 0xc7, 0x01]) }
    const progress: number[] = []
    expect(await c.print(labels(2), opts, n => progress.push(n))).toEqual({ printed: 2 })
    expect(progress).toEqual([1, 2])
  })
  it('an oscillating status is not progress → timeout', async () => {
    const { c, f } = await ready()
    f.status = n => [0, 0, n % 2 ? 50 : 0, 0]
    expect(await c.print(labels(1), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'timeout' } })
  })
  it('a status that keeps creeping is capped per label by labelMs', async () => {
    const f = new FakeN1()
    const c = new PrinterClient({ ...FAST, stallMs: 10_000, labelMs: 30 })
    await c.connect(f)
    f.status = n => [0, 0, Math.min(n, 100), 0]
    const t0 = Date.now()
    expect(await c.print(labels(1), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'timeout' } })
    expect(Date.now() - t0).toBeLessThan(1000)
  })
  it('connect() while printing rejects and leaves the job alone; a concurrent print() is refused', async () => {
    const { c } = await ready()
    const job = c.print(labels(2), opts, () => {})
    await expect(c.connect(new FakeN1())).rejects.toMatchObject({ name: 'PrinterBusyError' })
    expect(await c.print(labels(1), opts, () => {})).toEqual({ printed: 0, error: { code: 'other', message: '正在打印' } })
    expect(await job).toEqual({ printed: 2 })
    expect(c.state).toBe('ready')
  })
  it('one unanswered status poll is not a timeout: polling goes on and the label is confirmed', async () => {
    const f = new FakeN1()
    const c = new PrinterClient({ ...FAST, stallMs: 200 }) // as in TIMING: stallMs outlasts one replyMs
    await c.connect(f)
    const send = f.send.bind(f)
    let dropped = 0
    f.send = (cmd, data) => { if (cmd === 0xb3 && dropped++ === 0) return; send(cmd, data) } // first status reply lost
    expect(await c.print(labels(2), opts, () => {})).toEqual({ printed: 2 })
  })
  it('status stuck without progress → timeout', async () => {
    const { c, f } = await ready()
    f.hook = (p, f) => { if (p.cmd === 0xe3) f.queued = 0 } // page never advances
    expect(await c.print(labels(2), opts, () => {})).toEqual({ printed: 0, error: { code: 'timeout', message: '打印机无响应' } })
  })
  it('not connected → disconnected; empty job → printed 0 without touching the printer', async () => {
    expect(await new PrinterClient(FAST).print(labels(1), opts, () => {})).toMatchObject({ printed: 0, error: { code: 'disconnected' } })
    const { c, f } = await ready()
    f.log = []
    expect(await c.print([], opts, () => {})).toEqual({ printed: 0 })
    expect(f.log).toEqual([])
  })
  it('a zero-size label stops the job with an error instead of sending an empty page', async () => {
    const { c, f } = await ready()
    f.log = []
    const r = await c.print([label(), { w: 0, h: 0, data: new Uint8Array(0) }], opts, () => {})
    expect(r).toMatchObject({ printed: 1, error: { code: 'other' } })
    expect(f.count(0x03)).toBe(1)
  })
})
