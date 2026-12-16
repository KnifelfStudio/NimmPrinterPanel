// npm run smoke:render [-- screenshot.png]
// Renders the sample label of /smoke.html through renderBitmap in headless Chrome and checks the 1-bit result.
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const shot = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-render.png'))
const rows = r => r.ascii.split('\n')
const region = (r, { x, y, w, h }, inset = 0) => {
  const px = rows(r).slice(y + inset, y + h - inset).flatMap(l => [...l.slice(x + inset, x + w - inset)])
  return { black: px.filter(c => c === '#').length, white: px.filter(c => c === '.').length }
}
const check = (name, fn) => { fn(); console.log(`  ok  ${name}`) }

const b = await launch()
try {
  await b.open('/smoke.html')
  await b.waitFor(() => window.__result)
  const land = await b.evaluate(() => window.__result)
  const mirrored = await b.evaluate(() => window.__render({ mirror: true }))
  const portrait = await b.evaluate(() => window.__render({ orientation: 'v' }))
  const decoded = await b.evaluate(() => window.__decode())
  // Bar/space runs down a 90°-turned module-2 barcode whose w−h is odd (114 × 37): every run must be whole modules.
  const turnedRuns = await b.evaluate(async () => {
    const { renderBitmap } = await import('/src/canvas/render.ts')
    const { newDoc, newElement } = await import('/src/model/defaults.ts')
    const d = newDoc()
    d.label.orientation = 'v'
    const e = { ...newElement('barcode', { x: 56, y: 120 }), h: 37, angle: 90, showText: false }
    d.elements = [e]
    const bm = await renderBitmap(d, { now: new Date() })
    const x = Math.round(e.x + e.w / 2)
    const col = Array.from({ length: bm.h }, (_, y) => bm.data[y * bm.w + x]).join('')
    return col.replace(/^0+|0+$/g, '').match(/1+|0+/g).map(r => r.length)
  })
  // Dashed lines with strokeDots 0 / -3 once hung the tab (zero-length dash loop); they must render as 1-dot dashes.
  const thinLines = await Promise.race([
    b.evaluate(async () => {
      const { renderBitmap } = await import('/src/canvas/render.ts')
      const { newDoc, newElement } = await import('/src/model/defaults.ts')
      const d = newDoc()
      d.elements = [0, -3].map((strokeDots, i) =>
        ({ ...newElement('shape', { x: 0, y: 0 }), shape: 'line', dashed: true, strokeDots, x: 10, y: 20 + 20 * i, w: 40, h: 1 }))
      const bm = await renderBitmap(d, { now: new Date() })
      return [20, 40].map(y => Array.from(bm.data.subarray(y * bm.w + 10, y * bm.w + 50)).join(''))
    }),
    new Promise((_, no) => setTimeout(() => no(new Error('dashed 0/-3 stroke line render hung')), 10000)),
  ])
  await b.screenshot(shot, { fullPage: true })

  console.log('smoke:render')
  check('landscape 14×30 mm = 240×112 dots', () => assert.deepEqual([land.w, land.h], [240, 112]))
  check('portrait = 112×240 dots', () => assert.deepEqual([portrait.w, portrait.h], [112, 240]))
  check(`ink present (${land.blackCount} black dots)`, () => assert.ok(land.blackCount > 0))
  check('pure 1-bit output', () => assert.match(land.ascii, /^[#.\n]+$/))
  const qr = region(land, land.boxes.qr)
  check(`QR box has dark and light modules (${qr.black}/${qr.white})`, () => assert.ok(qr.black > 100 && qr.white > 100))
  const inv = region(land, land.boxes.invert, 1)
  check(`反白: white text inside a black box (${inv.black} black, ${inv.white} white)`,
    () => assert.ok(inv.black > inv.white && inv.white > 20))
  const vert = region(land, land.boxes.vertical)
  check('竖排 text drawn', () => assert.ok(vert.black > 20))
  check('mirror flips the bitmap horizontally', () => {
    assert.notDeepEqual(rows(mirrored), rows(land))
    assert.deepEqual(rows(mirrored), rows(land).map(l => [...l].reverse().join('')))
  })
  check(`90° barcode, odd w−h: ${turnedRuns.length} runs, all whole 2-dot modules`, () => {
    assert.equal(turnedRuns.reduce((a, b) => a + b, 0), 114)
    assert.ok(turnedRuns.every(r => r % 2 === 0), turnedRuns.join(' '))
  })
  check('dashed line, strokeDots 0 / -3: terminates, 1-dot [4,3] dashes', () => {
    for (const row of thinLines) assert.equal(row, '1111000'.repeat(6).slice(0, 40))
  })
  if (decoded === null) console.log('  --  BarcodeDetector unavailable: scan check skipped')
  else check(`scans: ${JSON.stringify(decoded)}`, () => {
    assert.ok(decoded.some(d => d.format === 'qr_code' && d.rawValue === 'https://example.com'))
    assert.ok(decoded.some(d => d.format === 'code_128' && d.rawValue === '0042'))
  })
  check('no page errors', () => assert.deepEqual(b.errors, []))
  console.log(`screenshot: ${shot}`)
} finally {
  await b.close()
}
