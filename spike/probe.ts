// Throwaway READ-ONLY probe of a NIIMBOT printer over USB serial, no dependencies.
// Run: node spike/probe.ts [/dev/cu.usbmodemXXXX]     (Node >= 23.6 runs .ts directly)
// Sends only the info/handshake queries from proto.ts; never anything that prints or changes settings.
import { openSync, readSync, writeSync, closeSync, readdirSync, constants } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { QUERIES, packet, parsePackets, describeReply, hex, type Packet } from './proto.ts'

const dev = process.argv[2] ?? `/dev/${readdirSync('/dev').find(f => f.startsWith('cu.usbmodemN1'))}`
// stty acts on its stdin. Handing an fd to a child makes libuv clear O_NONBLOCK on it, so configure
// through one fd (kept open so the termios settings persist) and do I/O on a second non-blocking fd.
const cfgFd = openSync(dev, constants.O_RDWR | constants.O_NOCTTY)
execFileSync('stty', ['raw', '-echo', '115200'], { stdio: [cfgFd, 'inherit', 'inherit'] })
const fd = openSync(dev, constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK)

let buf: Uint8Array = new Uint8Array(0)
const tmp = Buffer.alloc(4096)

/** Read whatever arrives within `ms`; stop early `settle` ms after the first complete packet. */
async function collect(ms: number, settle = 150): Promise<{ raw: Uint8Array; packets: Packet[] }> {
  const end = Date.now() + ms
  let firstAt = 0
  let raw = new Uint8Array(0)
  const packets: Packet[] = []
  while (Date.now() < end && !(firstAt && Date.now() - firstAt > settle)) {
    try {
      const n = readSync(fd, tmp)
      if (n > 0) {
        const chunk = tmp.subarray(0, n)
        raw = new Uint8Array([...raw, ...chunk])
        const r = parsePackets(new Uint8Array([...buf, ...chunk]))
        buf = r.rest
        packets.push(...r.packets)
        if (r.packets.length && !firstAt) firstAt = Date.now()
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') throw e
    }
    await sleep(10)
  }
  return { raw, packets }
}

console.log(`# probe ${dev} @ ${new Date().toISOString()}`)
const stray = await collect(300)
if (stray.raw.length) console.log(`stray before first TX: ${hex(stray.raw)}`)

let answered = 0
for (const q of QUERIES) {
  const tx = packet(q.cmd, q.data)
  writeSync(fd, tx)
  const timeout = q.cmd === 0x1a || q.cmd === 0x1c ? 5500 : 1500
  const { raw, packets } = await collect(timeout)
  if (packets.length) answered++
  console.log(`\n## ${q.name}\nTX ${hex(tx)}\nRX ${raw.length ? hex(raw) : '(nothing within ' + timeout + ' ms)'}`)
  for (const p of packets) console.log(`   cmd 0x${p.cmd.toString(16)} len ${p.data.length} → ${describeReply(q, p)}`)
}

if (!answered) {
  // Wiki "USB Serial debug commands": text queries answered when the printer is OFF (charge mode). Read-only.
  for (const cmd of ['#10001', '#10003']) {
    writeSync(fd, Buffer.from(cmd + '\r\n'))
    const { raw } = await collect(1500)
    console.log(`\n## text ${cmd}\nRX ${raw.length ? JSON.stringify(Buffer.from(raw).toString('latin1')) : '(nothing)'}`)
  }
}

closeSync(fd)
closeSync(cfgFd)
console.log(`\n# done: ${answered}/${QUERIES.length} queries answered`)
