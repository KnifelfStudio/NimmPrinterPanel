// npm run smoke:canvas [-- screenshot-dir]
// Drives <CanvasView/> on /canvas.html in headless Chrome with real mouse and keyboard input and checks the model.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-canvas'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => { await fn(); console.log(`  ok  ${name}`) }

const b = await launch()
const { page } = b
try {
  await b.open('/canvas.html')
  await b.waitFor(() => window.__canvas && window.__store)

  const frame = () => b.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const state = () => b.evaluate(() => {
    const s = window.__store.getState()
    return { els: s.doc.elements, sel: s.selectedIds, canUndo: s.canUndo }
  })
  const el = async id => (await state()).els.find(e => e.id === id)
  // Runs `s => …` against the page's store state.
  const store = fn => b.evaluate(src => new Function('s', `return (${src})(s)`)(window.__store.getState()), fn.toString())
  const view = () => b.evaluate(() => ({ ...window.__view.getState(), vpt: [...window.__canvas.viewportTransform] }))
  const canvasInfo = () => b.evaluate(() => {
    const c = window.__canvas, a = c.getActiveObject()
    return {
      ids: c.getObjects().map(o => o.id), active: c.getActiveObjects().map(o => o.id), multi: a?.type === 'activeselection',
      controls: a && a.hasControls, visible: a && Object.keys(a.controls).filter(k => a.isControlVisible(k)),
    }
  })
  // Page coordinates of a model point (dots).
  const at = (x, y) => b.evaluate((x, y) => {
    const c = window.__canvas, r = c.upperCanvasEl.getBoundingClientRect(), v = c.viewportTransform
    return { x: r.left + v[4] + x * v[0], y: r.top + v[5] + y * v[3] }
  }, x, y)
  // RGBA of the lower canvas at a page point.
  const pixel = p => b.evaluate(p => {
    const c = window.__canvas, r = c.lowerCanvasEl.getBoundingClientRect(), k = c.getRetinaScaling()
    return [...c.lowerCanvasEl.getContext('2d').getImageData(Math.floor((p.x - r.left) * k), Math.floor((p.y - r.top) * k), 1, 1).data]
  }, p)
  const near = (px, rgb, tol = 40) => rgb.every((v, i) => Math.abs(px[i] - v) <= tol)
  const centre = e => at(e.x + e.w / 2, e.y + e.h / 2)
  const drag = async (from, to, { hold = [], before } = {}) => {
    for (const k of hold) await page.keyboard.down(k)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 10 })
    if (before) await before()
    await page.mouse.up()
    for (const k of hold) await page.keyboard.up(k)
    await frame()
  }
  const key = async (k, hold = []) => {
    for (const m of hold) await page.keyboard.down(m)
    await page.keyboard.press(k)
    for (const m of [...hold].reverse()) await page.keyboard.up(m)
    await frame()
  }

  // A label like the mockup's: QR, title, barcode, a small frame.
  await b.evaluate(() => {
    const s = window.__store.getState(), n = window.__newElement
    const mk = (type, o) => ({ ...n(type, { x: 0, y: 0 }), ...o })
    s.load({
      ...s.doc,
      elements: [
        mk('qr', { id: 'qr', x: 12, y: 16, w: 80, h: 80 }),
        { ...mk('text', { id: 'txt', x: 100, y: 12, w: 128, h: 44, text: '花椒' }), style: { ...n('text', { x: 0, y: 0 }).style, bold: true, sizePt: 12 } },
        mk('barcode', { id: 'bc', x: 100, y: 58 }),
        mk('shape', { id: 'rect', x: 218, y: 60, w: 16, h: 36, strokeDots: 1 }),
      ],
    })
  })
  await frame()
  console.log('smoke:canvas')

  await check('fit on load: 1200×760 viewport → 400%, label centred on whole px', async () => {
    const v = await view()
    assert.equal(v.zoom, 4)
    assert.equal(v.fit, true)
    assert.deepEqual(v.vpt, [4, 0, 0, 4, 120, Math.round((760 - 448) / 2)])
  })
  await check('objects synced by id in z-order; per-type handles', async () => {
    assert.deepEqual((await canvasInfo()).ids, ['qr', 'txt', 'bc', 'rect'])
    await store(s => s.select(['qr'])); await frame()
    assert.equal((await canvasInfo()).controls, false)
    await store(s => s.select(['bc'])); await frame()
    assert.deepEqual([...(await canvasInfo()).visible].sort(), ['mb', 'mt'])
    await store(s => s.select(['txt'])); await frame()
    assert.equal((await canvasInfo()).visible.length, 9)
  })

  const txt0 = await el('txt')
  const border = async () => { // the selection box's top edge, between two handles
    const p = await at(txt0.x + 40, txt0.y)
    return Promise.all([-1, 0, 1].map(d => pixel({ x: p.x, y: p.y + d })))
  }
  await check('selecting from the store highlights the object (accent box on the canvas)', async () => {
    assert.deepEqual((await canvasInfo()).active, ['txt'])
    assert.ok((await border()).some(px => near(px, [217, 54, 54], 60)), JSON.stringify(await border()))
    await store(s => s.select([])); await frame()
    assert.ok(!(await border()).some(px => near(px, [217, 54, 54], 60)))
    await store(s => s.select(['txt'])); await frame()
  })

  await check('Alt+drag moves by whole dots (37,16 px at 400% → 9,4 dots), one undo step', async () => {
    const from = await centre(txt0)
    await drag(from, { x: from.x + 37, y: from.y + 16 }, { hold: ['Alt'] })
    const t = await el('txt')
    assert.deepEqual([t.x, t.y, t.w, t.h], [txt0.x + 9, txt0.y + 4, txt0.w, txt0.h])
    await store(s => s.undo())
    const u = await el('txt')
    assert.deepEqual([u.x, u.y], [txt0.x, txt0.y])
    assert.equal((await state()).canUndo, false) // the drag was exactly one step
    await store(s => s.redo())
  })

  await check('smart snap: centre within 6/zoom dots of the label centre snaps, cyan guide + size badge while dragging', async () => {
    const t = await el('txt') // x 109, centre 173
    const from = await centre(t)
    const guide = await at(120, -20) // 80 px above the label: only the guide can be there
    let mid
    await drag(from, { x: from.x - 52 * 4 + 2, y: from.y }, {
      before: async () => {
        await frame()
        mid = await pixel({ x: Math.round(guide.x) + 0.5, y: guide.y })
        await b.screenshot(path.join(dir, 'drag-guide.png'))
      },
    })
    assert.ok(near(mid, [14, 165, 233]), `guide pixel ${mid}`)
    const s = await el('txt')
    assert.equal(s.x + s.w / 2, 120)
    await store(s => s.undo())
  })

  await check('resizing a text box (mr handle +40 px) widens the box by 10 dots, keeps x and font size', async () => {
    const t = await el('txt')
    const from = await at(t.x + t.w, t.y + t.h / 2)
    await drag(from, { x: from.x + 40, y: from.y }, { hold: ['Alt'] })
    const r = await el('txt')
    assert.deepEqual([r.x, r.y, r.w, r.h, r.style.sizePt], [t.x, t.y, t.w + 10, t.h, t.style.sizePt])
    const scale = await b.evaluate(() => { const o = window.__canvas.getActiveObject(); return [o.scaleX, o.scaleY, o.width] })
    assert.deepEqual(scale, [1, 1, t.w + 10])
    await store(s => s.undo())
    assert.equal((await el('txt')).w, t.w)
  })

  await check('rotating with the rotation handle stores a whole-degree angle', async () => {
    const t = await el('txt')
    const c = await centre(t)
    const top = await at(t.x + t.w / 2, t.y)
    await drag({ x: top.x, y: top.y - 24 }, { x: c.x + 120, y: c.y - 60 })
    const r = await el('txt')
    assert.ok(Number.isInteger(r.angle) && r.angle > 0 && r.angle < 90, `angle ${r.angle}`)
    assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y))
    await store(s => s.undo())
    assert.equal((await el('txt')).angle, 0)
  })

  await check('arrows nudge 1 dot, Shift+arrows 8 dots; a burst is one undo step', async () => {
    const t = await el('txt')
    await key('ArrowRight')
    assert.equal((await el('txt')).x, t.x + 1)
    await key('ArrowDown', ['Shift'])
    assert.equal((await el('txt')).y, t.y + 8)
    await key('ArrowRight'); await key('ArrowLeft', ['Shift'])
    const n = await el('txt')
    assert.deepEqual([n.x, n.y], [t.x + 2 - 8, t.y + 8])
    await key('KeyZ', ['Control'])
    const u = await el('txt')
    assert.deepEqual([u.x, u.y], [t.x, t.y])
  })

  await check('locked elements ignore arrows', async () => {
    await store(s => s.update('rect', { locked: true }))
    await store(s => s.select(['rect'])); await frame()
    const r = await el('rect')
    await key('ArrowRight')
    assert.equal((await el('rect')).x, r.x)
    await store(s => s.undo()) // unlock
    await store(s => s.select(['txt'])); await frame()
  })

  await check('Ctrl+D duplicates (+8,+8, selected), Delete removes, Ctrl+Z / Ctrl+Shift+Z undo and redo', async () => {
    const t = await el('txt')
    await key('KeyD', ['Control'])
    let s = await state()
    assert.equal(s.els.length, 5)
    const dup = s.els[4]
    assert.deepEqual([dup.type, dup.text, dup.x, dup.y], ['text', t.text, t.x + 8, t.y + 8])
    assert.deepEqual(s.sel, [dup.id])
    assert.deepEqual((await canvasInfo()).active, [dup.id])
    await key('Delete')
    s = await state()
    assert.equal(s.els.length, 4)
    assert.deepEqual(s.sel, [])
    await key('KeyZ', ['Control'])
    assert.equal((await state()).els.length, 5)
    await key('KeyZ', ['Control', 'Shift'])
    assert.equal((await state()).els.length, 4)
    await key('KeyZ', ['Control']); await key('KeyZ', ['Control']) // back to the original four
    assert.equal((await state()).els.length, 4)
    assert.equal((await state()).canUndo, true)
  })

  await check('typing in a focused <input> (and IME composition) triggers no shortcut', async () => {
    await store(s => s.select(['txt'])); await frame()
    const before = JSON.stringify(await state())
    const zoom = (await view()).zoom
    await page.click('#field')
    await page.keyboard.type('abc d')
    for (const k of ['Backspace', 'Delete', 'ArrowLeft', 'ArrowUp']) await key(k)
    await key('ArrowRight', ['Shift'])
    for (const k of ['KeyA', 'KeyD', 'KeyZ', 'Equal', 'Digit1']) await key(k, ['Control'])
    assert.equal(JSON.stringify(await state()), before)
    assert.equal((await view()).zoom, zoom)
    assert.notEqual(await page.$eval('#field', f => f.value), '')
    await page.$eval('#field', f => f.blur())
    const fire = isComposing => b.evaluate(c => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', isComposing: c, bubbles: true })), isComposing)
    await fire(true)
    assert.equal((await state()).els.length, 4)
    await fire(false) // control: the same key without composition does delete
    assert.equal((await state()).els.length, 3)
    await store(s => s.undo())
  })

  await check('Shift+click toggles into a multi-selection with no handles; dragging it moves all by whole dots, one step', async () => {
    const q = await el('qr'), t = await el('txt')
    await page.mouse.click(...Object.values(await centre(q)))
    await page.keyboard.down('Shift')
    await page.mouse.click(...Object.values(await centre(t)))
    await page.keyboard.up('Shift')
    await frame()
    assert.deepEqual([...(await state()).sel].sort(), ['qr', 'txt'])
    const ci = await canvasInfo()
    assert.equal(ci.multi, true)
    assert.equal(ci.controls, false)
    const from = await centre(t)
    await drag(from, { x: from.x + 22, y: from.y + 9 }, { hold: ['Alt'] }) // 5.5, 2.25 dots
    const q2 = await el('qr'), t2 = await el('txt')
    assert.deepEqual([q2.x - q.x, q2.y - q.y, t2.x - t.x, t2.y - t.y], [6, 2, 6, 2])
    assert.deepEqual([q2.w, q2.h, t2.w, t2.h, q2.angle, t2.angle], [q.w, q.h, t.w, t.h, q.angle, t.angle])
    await store(s => s.undo())
    assert.deepEqual([(await el('qr')).x, (await el('txt')).x], [q.x, t.x])
    assert.equal((await canvasInfo()).multi, true) // selection survives the re-sync
  })

  await check('marquee on empty canvas selects what it covers; Esc clears', async () => {
    const a = await at(-10, -10), z = await at(95, 100) // touches only the QR
    await drag(a, z)
    assert.deepEqual((await state()).sel, ['qr'])
    await key('Escape')
    assert.deepEqual((await state()).sel, [])
    assert.deepEqual((await canvasInfo()).active, [])
  })

  await b.screenshot(path.join(dir, 'fit.png'))

  await check('zoom: Ctrl+= / Ctrl+− step, Ctrl+1 = 100%, Ctrl+0 = 适应窗口', async () => {
    await key('Equal', ['Control']); assert.equal((await view()).zoom, 6)
    await key('Equal', ['Control']); assert.equal((await view()).zoom, 8)
    assert.equal((await view()).fit, false)
    await key('Minus', ['Control']); assert.equal((await view()).zoom, 6)
    await key('Digit1', ['Control']); assert.equal((await view()).zoom, 1)
    await key('Digit0', ['Control'])
    const v = await view()
    assert.deepEqual([v.zoom, v.fit], [4, true])
  })

  await check('Ctrl+wheel zooms one step around the cursor; plain wheel pans, clamped', async () => {
    const p = await at(120, 56) // near the centre, so the zoomed view isn't clamped
    await page.mouse.move(p.x, p.y)
    await page.keyboard.down('Control')
    await page.mouse.wheel({ deltaY: -100 })
    await page.keyboard.up('Control')
    await frame()
    assert.equal((await view()).zoom, 6)
    const q = await at(120, 56)
    assert.ok(Math.abs(q.x - p.x) <= 1 && Math.abs(q.y - p.y) <= 1, JSON.stringify([p, q]))
    const v0 = await view()
    await page.mouse.wheel({ deltaX: 5000 })
    await frame()
    const v1 = await view()
    assert.equal(v1.vpt[4], 1200 - 240 * 6 - 48) // clamped: 48 px past the right end
    assert.equal(v1.vpt[5], v0.vpt[5]) // no vertical delta
  })

  await check('Space+drag pans', async () => {
    const v0 = await view()
    await page.mouse.move(600, 400)
    await page.keyboard.down('Space')
    await drag({ x: 600, y: 400 }, { x: 700, y: 400 })
    await page.keyboard.up('Space')
    assert.equal((await view()).vpt[4], v0.vpt[4] + 100)
    assert.equal((await state()).sel.length, 0) // no marquee, no selection
  })

  await key('Digit0', ['Control'])
  await key('Equal', ['Control']); await key('Equal', ['Control']) // 800% around the label centre
  await store(s => s.select(['txt'])); await frame()
  await b.screenshot(path.join(dir, 'zoom8-grid.png'))
  await check('pixel grid at 800%', async () => {
    const v = await view()
    assert.equal(v.zoom, 8)
    // Blank paper between the QR and the title: the dot's first pixel column (grid line) is darker than its
    // middle, which sits in the same 8 px checker square.
    const p = await at(95, 30)
    const [line, mid] = await Promise.all([0, 4].map(d => pixel({ x: p.x + d, y: p.y + 4 })))
    const lum = ([r, g, bb]) => r + g + bb
    assert.ok(lum(mid) - lum(line) >= 6, JSON.stringify([line, mid]))
  })

  await key('Digit0', ['Control'])
  await store(s => s.select([]))
  await store(s => s.update('rect', { x: 226 })) // half off the right edge
  await frame()
  await check('overflow: ink off the label is washed to ~35%', async () => {
    const r = await el('rect')
    const inside = await pixel(await at(r.x + 0.5, r.y + r.h / 2))
    const outside = await pixel(await at(r.x + r.w - 0.5, r.y + r.h / 2))
    assert.ok(inside[0] < 60, `inside ${inside}`)
    assert.ok(outside[0] > 130 && outside[0] < 200, `outside ${outside}`)
  })
  await b.screenshot(path.join(dir, 'overflow.png'))

  await check('portrait stock: refits (2× at 1200×760) with bands on the left and right', async () => {
    await store(s => s.commit({ ...s.doc, label: { ...s.doc.label, orientation: 'v' }, elements: [] }))
    await frame()
    assert.deepEqual([(await view()).zoom, (await view()).fit], [2, true])
    const band = await pixel(await at(4, 120)), paper = await pixel(await at(56, 60))
    assert.ok(band[0] < paper[0] || band[2] !== paper[2], `band ${band} paper ${paper}`)
  })
  await b.screenshot(path.join(dir, 'portrait-empty.png'))

  await check('no page errors', () => assert.deepEqual(b.errors, []))
  console.log(`screenshots: ${dir}`)
} finally {
  await b.close()
}
