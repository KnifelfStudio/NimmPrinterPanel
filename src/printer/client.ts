import { toPacked, type Bitmap1 } from '../core/bitmap'
import { DENSITY, HEAD_DOTS } from '../core/units'
import { prepareForPrint, type PrintGeometry } from './job'
import { CMD, encodeRows, INFO, N1, packet, parsePackets, parseRfid, replyCmd, u16, type Packet } from './protocol'
import type { Transport } from './transport'

export type PrinterState = 'idle' | 'connecting' | 'ready' | 'printing' | 'error'
export type PrinterInfo = {
  model: string
  modelId?: number
  /** Constant: the N1 can't report its head width (facts b). */
  headDots: number
  /** Level 0–4 (the N1 reports levels; × 25 = %). */
  battery?: number
  /** RFID roll: total − used. */
  labelsLeft?: number
  /** The printer's stored label type: 1 gap, 5 transparent. */
  labelType?: number
  firmware?: string
  /** RFID roll tag; UI 9.6 keys the stock mapping on `barCode`. */
  roll?: { barCode: string; total: number; used: number; type: number }
}
export type PrintError = { code: 'disconnected' | 'cover-open' | 'no-labels' | 'timeout' | 'aborted' | 'other'; message: string }
export type PrintOptions = PrintGeometry & {
  density: number
  labelType: 'gap' | 'transparent'
  orientation: 'h' | 'v'
  signal?: AbortSignal
}
export type PrintResult = { printed: number; error?: PrintError }
/**
 * gapMs between packets (niimbluelib packetIntervalMs); replyMs also bounds each write; rfidMs for the RFID read;
 * status poll period; stallMs without status progress; labelMs absolute cap per label.
 */
export type Timing = { gapMs: number; replyMs: number; rfidMs: number; pollMs: number; stallMs: number; labelMs: number }

const TIMING: Timing = { gapMs: 10, replyMs: 3000, rfidMs: 5500, pollMs: 300, stallMs: 5000, labelMs: 60_000 }
const DISCONNECTED: PrintError = { code: 'disconnected', message: '连接已断开' }
const TIMEOUT: PrintError = { code: 'timeout', message: '打印机无响应' }
const ABORTED: PrintError = { code: 'aborted', message: '已停止打印' }
const HANDSHAKE = '打印机没有响应，请确认已开机后重试'

/** 0xDB print error codes (facts §5) → UI spec 9.7 messages. Unknown codes keep the raw code for 详情. */
export function printerError(code: number): PrintError {
  switch (code) {
    case 1: return { code: 'cover-open', message: '打印机盖未合上' }
    case 2: return { code: 'no-labels', message: '未检测到标签，请检查标签卷' }
    case 3: return { code: 'other', message: '电量过低，请充电后继续' }
    case 7: return { code: 'other', message: '打印头过热，请稍候再试' }
    case 8: return { code: 'no-labels', message: '标签用完或出纸异常，请检查标签卷' }
    case 9: return { code: 'other', message: '打印机忙，请稍候再试' }
    default: return { code: 'other', message: `打印机无响应（错误码 0x${(code ?? 0).toString(16).padStart(2, '0')}）` }
  }
}

class Halt extends Error {
  err: PrintError
  constructor(err: PrintError) { super(err.message); this.err = err }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Speaks the N1 protocol (D110 print sequence, facts §5) over any Transport. One request in flight at a time.
 * Transports are single-use: once closed (or after a failed connect) pass a NEW transport to connect().
 */
export class PrinterClient {
  state: PrinterState = 'idle'
  info?: PrinterInfo
  onState?: (s: PrinterState) => void
  private tm: Timing
  private t?: Transport
  private offs: (() => void)[] = []
  private rx: Uint8Array = new Uint8Array(0)
  private waiter?: { want: number; done: (r: Packet | Halt) => void }
  /** Writes in flight; raise() ends them so a stuck write can't outlive a fault. */
  private writing = new Set<(h?: Halt) => void>()
  /** First printer error / disconnect seen during a job; checked between packets. */
  private fault?: Halt

  constructor(timing: Partial<Timing> = {}) {
    this.tm = { ...TIMING, ...timing }
  }

  /** Opens the transport, handshakes and reads what the N1 reports. Rejects (state 'error') when it can't. */
  async connect(t: Transport): Promise<PrinterInfo> {
    if (this.state === 'printing') throw Object.assign(new Error('正在打印，请等打印结束后再连接'), { name: 'PrinterBusyError' })
    if (this.t) await this.disconnect()
    this.t = t
    this.rx = new Uint8Array(0)
    this.fault = undefined
    this.info = undefined
    this.offs = [t.onData(this.onData), t.onClose(this.onClose)]
    this.set('connecting')
    try {
      await t.open()
      await this.request(CMD.connect).catch(e => {
        throw e instanceof Halt ? new Error(e.err.code === 'timeout' ? HANDSHAKE : e.err.message) : e
      })
      // Optional reads: NotSupported or silence leaves the field undefined. No heartbeat (facts §1: lid polarity unverified).
      const opt = (cmd: number, data: number[], ms?: number) => this.request(cmd, data, ms).catch(() => undefined)
      // A model read that goes unanswered is tried once more: one dropped reply must not make the N1 look unknown.
      const readId = () => this.request(CMD.info, [INFO.modelId])
      const id = await readId().catch(e => (e instanceof Halt && e.err.code === 'timeout' && !this.fault ? readId() : undefined))
        .catch(() => undefined)
      const fw = await opt(CMD.info, [INFO.firmware])
      const bat = await opt(CMD.info, [INFO.battery])
      const lt = await opt(CMD.info, [INFO.labelType])
      const rf = await opt(CMD.rfid, [1], this.tm.rfidMs)
      if (!this.t) throw new Error(DISCONNECTED.message)
      const modelId = id?.data.length ? (id.data[0] << 8) | (id.data[1] ?? 0) : undefined
      const roll = rf && parseRfid(rf.data)
      this.info = {
        // No model id (unanswered twice, or NotSupported): taken as an N1, the only model this app looks for.
        model: modelId === N1.modelId || modelId === undefined ? 'N1' : `未知型号（ID ${modelId}）`,
        modelId, headDots: HEAD_DOTS, battery: bat?.data[0],
        labelsLeft: roll ? roll.total - roll.used : undefined, labelType: lt?.data[0],
        firmware: fw && fw.data.length >= 2 ? `${fw.data[0]}.${String(fw.data[1]).padStart(2, '0')}` : undefined,
        roll: roll || undefined,
      }
      this.set('ready')
      return this.info
    } catch (e) {
      this.detach()
      this.set('error')
      await t.close().catch(() => {})
      throw e
    }
  }

  async disconnect(): Promise<void> {
    const t = this.t
    this.detach()
    this.raise(new Halt(DISCONNECTED))
    this.set('idle')
    await t?.close().catch(() => {})
  }

  /**
   * Prints each label as its own page (quantity 1) and confirms it by polling the printer's page counter.
   * Never throws. `printed` counts only labels the printer CONFIRMED. Abort stops after the current label.
   * `labels` are displayed bitmaps (renderBitmap); an async iterable lets the caller render just in time.
   * After a mid-job disconnect no PrintEnd can be sent; the next job's PrintStart is assumed to reset the printer
   * (UNVERIFIED, facts §8).
   */
  async print(
    labels: Iterable<Bitmap1> | AsyncIterable<Bitmap1>, o: PrintOptions, onProgress: (done: number) => void = () => {},
  ): Promise<PrintResult> {
    if (this.state !== 'ready' || !this.t) {
      return { printed: 0, error: this.state === 'printing' ? { code: 'other', message: '正在打印' } : DISCONNECTED }
    }
    this.fault = undefined
    this.set('printing')
    let printed = 0
    let started = false
    try {
      for await (const label of labels) {
        if (o.signal?.aborted) throw new Halt(ABORTED)
        const p = prepareForPrint(label, o.orientation, o)
        if (!p.w || !p.h) throw new Halt({ code: 'other', message: '标签尺寸为 0，无法打印' })
        // Reply DATA to these steps isn't checked on purpose: only the page counter (waitPage) confirms a label.
        if (!started) {
          started = true
          await this.step(CMD.density, [Math.min(DENSITY.max, Math.max(DENSITY.min, Math.round(o.density) || 2))])
          await this.step(CMD.labelType, [N1.labelType[o.labelType]])
          await this.step(CMD.printStart)
        }
        await this.step(CMD.printClear)
        await this.step(CMD.pageStart)
        await this.step(CMD.pageSize, [...u16(p.h), ...u16(p.w)])
        await this.step(CMD.quantity, u16(1))
        for (const row of encodeRows(toPacked(p))) {
          this.check()
          await this.write(row)
        }
        await this.step(CMD.pageEnd)
        await this.waitPage(printed + 1)
        onProgress(++printed)
      }
      return { printed }
    } catch (e) {
      return { printed, error: e instanceof Halt ? e.err : { code: 'other', message: String((e as Error)?.message ?? e) } }
    } finally {
      if (started && this.t) await this.request(CMD.printEnd).catch(() => {}) // best effort, also after errors
      if ((this.state as PrinterState) === 'printing') this.set(this.t ? 'ready' : 'error') // onClose may have set 'error'
    }
  }

  /**
   * Polls PrintStatus until the page counter reaches `target`. Progress = a new high in page, print % or feed %;
   * `stallMs` without progress, or `labelMs` in all, is a timeout (an oscillating status can't keep it alive).
   * One unanswered poll is not a timeout by itself: it counts as no progress and polling goes on (a dropped reply
   * over Bluetooth). Faults and disconnects still end the job at once.
   */
  private async waitPage(target: number) {
    const start = Date.now()
    let since = start
    let best = [-1, -1, -1]
    for (;;) {
      this.check()
      const s = await this.request(CMD.status).catch((e) => {
        if (e instanceof Halt && e.err.code === 'timeout' && !this.fault) return undefined
        throw e
      })
      const v = s && s.data.length >= 2 ? [(s.data[0] << 8) | s.data[1], s.data[2] ?? 0, s.data[3] ?? 0] : undefined
      // >= rather than ===: an exact value the counter skipped would otherwise only end in a timeout.
      if (v && v[0] >= target) return
      if (v?.some((x, i) => x > best[i])) { best = best.map((b, i) => Math.max(b, v[i])); since = Date.now() }
      else if (Date.now() - since > this.tm.stallMs) throw new Halt(TIMEOUT)
      if (Date.now() - start > this.tm.labelMs) throw new Halt(TIMEOUT)
      await sleep(this.tm.pollMs)
    }
  }

  private set(s: PrinterState) {
    this.state = s
    this.onState?.(s)
  }

  private detach() {
    this.offs.forEach(off => off())
    this.offs = []
    this.t = undefined
  }

  private raise(h: Halt) {
    this.fault ??= h
    this.waiter?.done(h)
    this.writing.forEach(end => end(h))
  }

  private check() {
    if (this.fault) throw this.fault
  }

  private onData = (chunk: Uint8Array) => {
    const buf = new Uint8Array(this.rx.length + chunk.length)
    buf.set(this.rx)
    buf.set(chunk, this.rx.length)
    const { packets, rest } = parsePackets(buf)
    this.rx = rest
    for (const p of packets) {
      if (p.cmd === CMD.printError) this.raise(new Halt(printerError(p.data[0])))
      else if (this.waiter && (p.cmd === this.waiter.want || p.cmd === CMD.notSupported)) this.waiter.done(p)
    }
  }

  private onClose = () => {
    this.detach()
    this.raise(new Halt(DISCONNECTED))
    if (this.state !== 'idle') this.set('error')
  }

  /**
   * One write, bounded: ends when the transport accepts it, when a fault/disconnect is raised, or after `replyMs`.
   * A write that fails or never settles means the link is dead, so the transport is closed (→ onClose → 'error').
   */
  private async write(b: Uint8Array) {
    const t = this.t
    if (!t) throw new Halt(DISCONNECTED)
    await new Promise<void>((resolve, reject) => {
      const end = (h?: Halt) => {
        clearTimeout(timer)
        this.writing.delete(end)
        if (h) reject(h)
        else resolve()
      }
      // Handle the close ourselves (a wedged transport may never fire onClose): ends this write as 'disconnected'.
      const dead = (h: Halt) => {
        if (this.t === t) this.onClose()
        end(h)
        void t.close().catch(() => {})
      }
      const timer = setTimeout(() => dead(new Halt(TIMEOUT)), this.tm.replyMs)
      this.writing.add(end)
      t.write(b).then(() => end(), () => dead(new Halt(DISCONNECTED)))
    })
    if (this.tm.gapMs) await sleep(this.tm.gapMs)
  }

  private step(cmd: number, data?: number[]) {
    this.check()
    return this.request(cmd, data)
  }

  /** Sends one packet and waits for its reply (undefined = NotSupported). Rejects with a Halt on timeout/error/close. */
  private request(cmd: number, data: number[] = [1], ms = this.tm.replyMs): Promise<Packet | undefined> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => w.done(new Halt(TIMEOUT)), ms)
      const w = {
        want: replyCmd(cmd, data),
        done: (r: Packet | Halt) => {
          clearTimeout(timer)
          if (this.waiter === w) this.waiter = undefined
          if (r instanceof Halt) reject(r)
          else resolve(r.cmd === CMD.notSupported ? undefined : r)
        },
      }
      this.waiter = w
      this.write(packet(cmd, data)).catch((e: Halt) => w.done(e))
    })
  }
}
