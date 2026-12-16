// npm run smoke:warnings [-- screenshot-dir]
// Loads the real app (/) in headless Chrome at 1440×900 and checks the warnings wiring (UI spec 6.3, 6.10, 7.1, 8):
// canvas badges (amber "!" / red "×", hover messages, click selects), the status-bar pill and its popover, the right
// panel's warning strip and the 元素 list markers, with the browser's real text measure and font detection.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addPicture, launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-warnings'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => { await fn(); console.log(`  ok  ${name}`) }

const b = await launch({ viewport: { width: 1440, height: 900, deviceScaleFactor: 2 } })
const { page } = b
const frame = () => b.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
const shot = async name => {
  await b.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
  await b.screenshot(path.join(dir, `${name}.png`))
}
const text = sel => b.evaluate(s => document.querySelector(s)?.textContent ?? null, sel)
const count = sel => b.evaluate(s => document.querySelectorAll(s).length, sel)
const selected = () => b.evaluate(() => window.__store.getState().selectedIds)
// Element warnings (the label-level WIDER_THAN_HEAD aside) as "id:CODE:level".
const warnings = () => b.evaluate(() => window.__warnings().map(w => `${w.elementId}:${w.code}:${w.level}`))

// Minimal elements on the default 14 × 30 mm label (240 × 112 dots; 安全区 x 4–236, y 12–100).
const base = (id, x, y, w, h) => ({ id, x, y, w, h, angle: 0, flipX: false, flipY: false, locked: false })
const style = {
  font: 'PingFang SC', sizePt: 12, autoFit: false, bold: false, italic: false, underline: false, strike: false,
  vertical: false, color: 'black', align: 'left', valign: 'middle', letterMm: 0, lineMm: 0, wordWrap: true,
}
const textEl = (id, x, y, w, h, t, more = {}) => ({ ...base(id, x, y, w, h), type: 'text', text: t, style: { ...style, ...more } })
const qrEl = (id, x, y, s, t, module) => ({ ...base(id, x, y, s, s), type: 'qr', text: t, ecc: 'L', module, quiet: 2 })
const load = async els => {
  await b.evaluate(els => { const s = window.__store.getState(); s.load({ ...s.doc, elements: els }) }, els)
  await frame()
}
// Page point of an element's badge centre, as CanvasView places it (top-right corner + 9 px out).
const badgeAt = id => b.evaluate(i => {
  const c = window.__canvas, o = c.getObjects().find(x => x.id === i), r = o.getBoundingRect(), v = c.viewportTransform
  const cr = c.upperCanvasEl.getBoundingClientRect()
  return { x: cr.left + Math.round(v[4] + (r.left + r.width) * v[0]) + 9, y: cr.top + Math.round(v[5] + r.top * v[3]) - 9 }
}, id)
const pixel = p => b.evaluate(p => {
  const c = window.__canvas, r = c.lowerCanvasEl.getBoundingClientRect(), k = c.getRetinaScaling()
  return [...c.lowerCanvasEl.getContext('2d').getImageData(Math.floor((p.x - r.left) * k), Math.floor((p.y - r.top) * k), 1, 1).data]
}, p)
const near = (px, rgb, tol = 30) => rgb.every((v, i) => Math.abs(px[i] - v) <= tol)
const AMBER = [217, 119, 6]
const RED = [201, 42, 42]
// The badge's disc beside its glyph ("!" and "×" both stay within ±3 px of the centre).
const discColour = async id => { const p = await badgeAt(id); return pixel({ x: p.x - 5, y: p.y }) }

const clean = [textEl('t', 12, 20, 96, 48, '花椒'), qrEl('q', 150, 20, 75, 'https://a.b', 3)]
const warned = [
  textEl('t1', 12, 20, 60, 30, '花椒', { sizePt: 3 }), // TEXT_TINY 警告
  textEl('t2', 12, 60, 60, 30, '花椒花椒花椒花椒'), // TEXT_OVERFLOW 提示 (browser measure)
  qrEl('q1', 90, 20, 50, 'https://a.b', 2), // QR_SMALL 提示
  { ...base('b1', 150, 30, 60, 30), type: 'barcode', symbology: 'ean13', text: 'ABC', module: 2, showText: true, textSizePt: 6 }, // BC_INVALID
  { ...base('i1', 160, 70, 30, 25), type: 'image', blobId: '', mode: 'dither', threshold: 128, invert: false }, // IMAGE_PLACEHOLDER
  qrEl('q2', 215, 20, 20, '', 'auto'), // EMPTY_CODE
  { ...base('s1', 100, -40, 20, 20), type: 'shape', shape: 'rect', strokeDots: 2, dashed: false, fill: false, radiusMm: 1 }, // OFF_LABEL
]

try {
  await b.open('/')
  await b.evaluate(() => localStorage.clear())
  await b.open('/')
  await b.waitFor(() => window.__store && window.__canvas && window.__warnings)
  await frame()
  console.log('smoke:warnings 1440×900')

  await check('empty default label: only the label-level WIDER_THAN_HEAD, no pill', async () => {
    assert.deepEqual(await warnings(), ['null:WIDER_THAN_HEAD:info'])
    assert.equal(await count('.warnpill'), 0)
  })

  await check('clean doc (PingFang SC detected, real measure): no element warnings, no pill, no badge', async () => {
    await load(clean)
    assert.deepEqual(await warnings(), ['null:WIDER_THAN_HEAD:info'])
    assert.equal(await count('.warnpill'), 0)
    for (const id of ['t', 'q']) assert.ok(!near(await discColour(id), AMBER) && !near(await discColour(id), RED), `no badge on ${id}`)
    await shot('clean')
  })

  await check('the engine flags each element as expected, with the browser measure and font check', async () => {
    await load(warned)
    assert.deepEqual((await warnings()).slice(1).sort(), [
      'b1:BC_INVALID:error', 'i1:IMAGE_PLACEHOLDER:error', 'q1:QR_SMALL:info', 'q2:EMPTY_CODE:error', 's1:OFF_LABEL:info',
      't1:TEXT_TINY:warn', 't2:TEXT_OVERFLOW:info',
    ])
  })

  await check('badges: amber "!" for 提示/警告, red "×" for 错误, at each element\'s top-right corner', async () => {
    for (const id of ['t1', 't2', 'q1', 's1']) assert.ok(near(await discColour(id), AMBER), `${id} amber: ${await discColour(id)}`)
    for (const id of ['b1', 'i1', 'q2']) assert.ok(near(await discColour(id), RED), `${id} red: ${await discColour(id)}`)
    const c = await badgeAt('b1')
    assert.ok(near(await pixel({ x: c.x + 3, y: c.y + 3 }), [255, 255, 255], 60), 'white × on the red disc')
    await shot('warned')
  })

  await check('status pill: red, 错误 and 提示 counted (警告 count as 提示); the popover lists each warning', async () => {
    assert.equal(await text('.warnpill .wfull'), '3 个错误 · 4 个提示')
    assert.equal(await b.evaluate(() => document.querySelector('.warnpill').classList.contains('err')), true)
    await page.click('.warnpill')
    await frame()
    assert.equal(await count('.warnwrap .witem'), 7)
    assert.equal(await count('.warnwrap .witem.error'), 3)
    await shot('popover')
  })

  await check('a popover row selects its element, closes the popover and shows the message under the panel header', async () => {
    const i = await b.evaluate(() => [...document.querySelectorAll('.warnwrap .witem')].findIndex(r => r.textContent.includes('EAN-13')))
    assert.ok(i >= 0, 'BC_INVALID row')
    await page.click(`.warnwrap .witem:nth-child(${i + 1})`)
    await frame()
    assert.deepEqual(await selected(), ['b1'])
    assert.equal(await count('.warnwrap .popover'), 0)
    assert.match(await text('.right .pwarn'), /条码内容无效：EAN-13 只能包含数字/)
    assert.equal(await b.evaluate(() => document.querySelector('.right .pwarn').classList.contains('bad')), true)
  })

  await check('hovering a badge gives its messages; clicking it selects the element', async () => {
    await b.evaluate(() => window.__store.getState().select([]))
    await frame()
    const p = await badgeAt('q1')
    await page.mouse.move(p.x, p.y)
    await frame()
    assert.equal(await b.evaluate(() => document.querySelector('.viewport [role=application]').title), '二维码模块偏小（0.25 mm），手机可能扫不出')
    await page.mouse.click(p.x, p.y)
    await frame()
    assert.deepEqual(await selected(), ['q1'])
    assert.equal(await text('.right .pwarn'), '二维码模块偏小（0.25 mm），手机可能扫不出')
    await page.mouse.move(5, 5)
    await shot('selected-q1')
  })

  await check('标签设置 元素 list marks each warned element (⚠ / ⓧ)', async () => {
    await b.evaluate(() => window.__store.getState().select([]))
    await frame()
    assert.equal(await count('.ellist .elwarn'), 7)
    assert.equal(await count('.ellist .elwarn.error'), 3)
    await shot('element-list')
  })

  await check('only 提示: amber pill with the count; FONT_MISSING (错误) for a font that is not installed', async () => {
    await load([qrEl('q1', 90, 20, 50, 'https://a.b', 2)])
    assert.equal(await text('.warnpill .wfull'), '1 个提示')
    assert.equal(await b.evaluate(() => document.querySelector('.warnpill').classList.contains('err')), false)
    await load([textEl('t', 12, 20, 96, 48, 'Abc', { font: 'NoSuchFont 4711' })])
    assert.deepEqual((await warnings()).slice(1), ['t:FONT_MISSING:error'])
    assert.equal(await text('.warnpill .wfull'), '1 个错误')
  })

  await check('fixing the last problem hides the pill', async () => {
    await b.evaluate(() => {
      const s = window.__store.getState()
      s.update('t', { style: { ...s.doc.elements[0].style, font: 'PingFang SC' } })
    })
    await frame()
    assert.equal(await count('.warnpill'), 0)
  })

  await check('fresh tiles: none is flagged', async () => {
    for (const tile of ['text', 'time', 'serial', 'barcode', 'qr', 'image', 'rect', 'frame']) {
      await load([])
      if (tile === 'image') await addPicture(page)
      else await page.click(`[data-tile=${tile}]`)
      await frame()
      assert.deepEqual((await warnings()).slice(1).map(w => w.split(':')[1]), [], tile)
    }
  })

  await check('1440, 1280 and 1100 wide: the pill and the selection readout fit the status bar uncut', async () => {
    await load(warned)
    await b.evaluate(() => window.__store.getState().select(['b1']))
    for (const [width, height, label] of [[1440, 900, '3 个错误 · 4 个提示'], [1280, 800, '7'], [1100, 800, '7']]) {
      await page.setViewport({ width, height, deviceScaleFactor: 2 })
      await frame()
      const r = await b.evaluate(() => {
        const s = document.querySelector('.statusbar'), ro = document.querySelector('.statusbar .readout')
        return { fits: s.scrollWidth <= s.clientWidth, readout: ro.scrollWidth <= ro.clientWidth, pill: document.querySelector('.warnpill').innerText.trim() }
      })
      assert.deepEqual(r, { fits: true, readout: true, pill: label }, `${width} px`)
    }
    await shot('narrow')
  })

  await check('no page errors', async () => {
    assert.deepEqual(b.errors, [])
  })
  console.log(`screenshots: ${dir}`)
} finally {
  await b.close()
}
