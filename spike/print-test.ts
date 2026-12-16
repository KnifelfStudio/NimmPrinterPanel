// Throwaway (Task 13 hardware step, ruling R13): prints EXACTLY ONE 14 × 30 横向 test label on the N1 over USB
// with the real src/printer client and src/printer/job prepareForPrint. No retries: on any error it stops.
// The src imports are extensionless (Vite style), so bundle first, then run:
//   npx rolldown spike/print-test.ts --platform node --format esm -o <tmp>/print-test.mjs
//   node <tmp>/print-test.mjs --dry                      # ASCII preview only, no device
//   node <tmp>/print-test.mjs [/dev/cu.usbmodemXXXX]     # prints one label
import { openSync, readSync, writeSync, closeSync, readdirSync, constants } from 'node:fs'
import { execFileSync } from 'node:child_process'
import type { Bitmap1 } from '../src/core/bitmap'
import { rawQr } from '../src/core/codes'
import { PrinterClient } from '../src/printer/client'
import { prepareForPrint } from '../src/printer/job'
import { packet, parsePackets } from '../src/printer/protocol'
import { Listeners, type Transport } from '../src/printer/transport'

const t0 = Date.now()
const ts = () => `+${String(Date.now() - t0).padStart(5)}ms`
const hex = (b: ArrayLike<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ')

// ---- the displayed 横向 label: 240 × 112 dots, +x right, +y down (y 0–7 and 104–111 are outside the head)
const W = 240, H = 112
const D: Bitmap1 = { w: W, h: H, data: new Uint8Array(W * H) }
const set = (x: number, y: number, v = 1) => { if (x >= 0 && x < W && y >= 0 && y < H) D.data[y * W + x] = v }
const rect = (x0: number, y0: number, x1: number, y1: number, v = 1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, v) }
const line = (x0: number, y0: number, x1: number, y1: number, r = 1) => {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  for (let i = 0; i <= n; i++) rect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), Math.round(x0 + ((x1 - x0) * i) / n) + r - 1, Math.round(y0 + ((y1 - y0) * i) / n) + r - 1)
}
rect(0, 0, W - 1, 1); rect(0, H - 2, W - 1, H - 1); rect(0, 0, 1, H - 1); rect(W - 2, 0, W - 1, H - 1) // border at the label edge (2 dots)
for (let x = 4; x < W - 4; x += 8) { rect(x, 8, x + 3, 9); rect(x, 102, x + 3, 103) } // dashed: first/last head rows if centred
line(0, 0, W - 1, H - 1, 2) // diagonal, top-left → bottom-right
rect(29, 26, 31, 95) // arrow shaft, pointing to the displayed TOP
line(30, 22, 14, 40, 3) // one barb only (left), so a mirror or a 180° turn is obvious
const GLYPH: Record<string, string[]> = {
  N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
}
;['N', '1'].forEach((c, i) => GLYPH[c].forEach((row, gy) => [...row].forEach((p, gx) => {
  if (p === '#') rect(60 + i * 30 + gx * 5, 62 + gy * 5, 60 + i * 30 + gx * 5 + 4, 62 + gy * 5 + 4)
})))
const qr = rawQr('https://example.com', 'M')
if (!qr.ok) throw new Error(qr.message)
const M = 3, qx = W - 8 - qr.size * M, qy = Math.floor((H - qr.size * M) / 2)
rect(qx - 2 * M, qy - 2 * M, qx + qr.size * M + 2 * M - 1, qy + qr.size * M + 2 * M - 1, 0) // quiet zone over the diagonal
for (let my = 0; my < qr.size; my++) for (let mx = 0; mx < qr.size; mx++) if (qr.dark[my * qr.size + mx]) rect(qx + mx * M, qy + my * M, qx + mx * M + M - 1, qy + my * M + M - 1)

const geometry = { headDots: 96, offsetXDots: 0, offsetYDots: 0 }
const P = prepareForPrint(D, 'h', geometry)
const ascii = (b: Bitmap1, s: number) => {
  const out: string[] = []
  for (let y = 0; y < b.h; y += s) {
    let row = ''
    for (let x = 0; x < b.w; x += s) {
      let ink = 0
      for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) ink |= b.data[(y + dy) * b.w + x + dx] ?? 0
      row += ink ? '#' : '.'
    }
    out.push(row)
  }
  return out.join('\n')
}
console.log(`# displayed 横向 label ${W}×${H} (÷2), QR ${qr.size} modules × ${M} dots at x ${qx} y ${qy}\n${ascii(D, 2)}`)
console.log(`\n# print bitmap ${P.w}×${P.h} (÷2), row 0 = fed first\n${ascii(P, 2)}`)
if (process.argv.includes('--dry')) process.exit(0)

// ---- Node raw-tty Transport (same method as spike/probe.ts), logging every packet
function nodeSerial(dev: string): Transport {
  const l = new Listeners()
  let cfgFd = -1, fd = -1, timer: ReturnType<typeof setInterval> | undefined, rx: Uint8Array = new Uint8Array(0), rows = 0
  return {
    kind: 'serial', onData: l.onData, onClose: l.onClose,
    async open() {
      // stty acts on its stdin: configure through one fd (kept open), do non-blocking I/O on a second fd.
      cfgFd = openSync(dev, constants.O_RDWR | constants.O_NOCTTY)
      execFileSync('stty', ['raw', '-echo', '115200'], { stdio: [cfgFd, 'inherit', 'inherit'] })
      fd = openSync(dev, constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK)
      const buf = Buffer.alloc(4096)
      timer = setInterval(() => {
        try {
          for (;;) {
            const n = readSync(fd, buf)
            if (n <= 0) break
            const chunk = new Uint8Array(buf.subarray(0, n))
            const r = parsePackets(new Uint8Array([...rx, ...chunk]))
            rx = r.rest
            for (const p of r.packets) console.log(`${ts()} RX ${p.cmd.toString(16).padStart(2, '0')} [${hex(p.data)}]`)
            l.emit(chunk)
          }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') { console.log(`${ts()} read error ${e}`); clearInterval(timer); l.end() }
        }
      }, 5)
    },
    async write(d) {
      const p = parsePackets(d).packets[0]
      if (p && (p.cmd === 0x84 || p.cmd === 0x85)) rows++
      else {
        if (rows) { console.log(`${ts()} TX … ${rows} row packets (0x84/0x85)`); rows = 0 }
        console.log(`${ts()} TX ${p ? `${p.cmd.toString(16).padStart(2, '0')} [${hex(p.data)}]` : hex(d)}`)
      }
      writeSync(fd, d)
    },
    async close() {
      clearInterval(timer)
      if (fd >= 0) closeSync(fd)
      if (cfgFd >= 0) closeSync(cfgFd)
      fd = cfgFd = -1
      l.end()
    },
  }
}

const dev = process.argv.find(a => a.startsWith('/dev/')) ?? `/dev/${readdirSync('/dev').find(f => f.startsWith('cu.usbmodemN1'))}`
const t = nodeSerial(dev)
const client = new PrinterClient()
client.onState = s => console.log(`${ts()} state → ${s}`)
const watchdog = setTimeout(async () => { console.log(`${ts()} WATCHDOG: no result in 60 s, closing`); await t.close(); process.exit(2) }, 60_000)
const peekStatus = async (why: string) => { // read-only, answered outside the client's waiter: logged by the adapter
  console.log(`${ts()} -- status ${why}`)
  await t.write(packet(0xa3))
  await new Promise(r => setTimeout(r, 400))
}

console.log(`\n# ${dev} @ ${new Date().toISOString()}`)
try {
  const info = await client.connect(t)
  console.log(`${ts()} info ${JSON.stringify(info)}`)
  await peekStatus('before the job')
  const r = await client.print([D], { density: 3, labelType: 'transparent', orientation: 'h', ...geometry },
    n => console.log(`${ts()} progress ${n}`))
  console.log(`${ts()} RESULT ${JSON.stringify(r)}`)
  if (client.state === 'ready') await peekStatus('after the job')
} catch (e) {
  console.log(`${ts()} FAILED ${e}`)
} finally {
  clearTimeout(watchdog)
  await client.disconnect()
}
