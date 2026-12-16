// npm run smoke:shell [-- screenshot-dir]
// Loads the real app (/) in headless Chrome at 1440×900 and 1100×800 (icon-rail layout) and drives the shell:
// add tiles, drop a tile, 清空 + toast 撤销, the 标签纸 popover and custom size dialog, 横竖, zoom, tabs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addPicture, launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-shell'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => { await fn(); console.log(`  ok  ${name}`) }

const b = await launch()
const { page } = b
const frame = () => b.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
const state = () => b.evaluate(() => {
  const s = window.__store.getState()
  return { els: s.doc.elements, sel: s.selectedIds, label: s.doc.label, canUndo: s.canUndo }
})
const view = () => b.evaluate(() => window.__view.getState())
const objIds = () => b.evaluate(() => window.__canvas.getObjects().map(o => o.id))
const width = sel => b.evaluate(s => Math.round(document.querySelector(s).getBoundingClientRect().width), sel)
const height = sel => b.evaluate(s => Math.round(document.querySelector(s).getBoundingClientRect().height), sel)
const click = async sel => { await page.click(sel); await frame() }
// Waits out the popover / dialog rise animation, so screenshots show the settled UI.
const shot = async name => {
  await b.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
  await b.screenshot(path.join(dir, name))
}

try {
  for (const [w, h] of [[1440, 900], [1100, 800]]) {
    const rail = w < 1280
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 })
    await b.wipe()
    await b.open('/')
    await b.waitFor(() => window.__store && window.__canvas)
    await frame()
    console.log(`smoke:shell ${w}×${h}`)

    await check('layout: top bar 52, status bar 36, panel widths per UI spec 12, no horizontal page overflow', async () => {
      assert.equal(await height('.topbar'), 52)
      assert.equal(await height('.statusbar'), 36)
      assert.equal(await width('.left'), rail ? 56 : 264)
      assert.equal(await width('.right'), rail ? 300 : 320)
      assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways')
      assert.deepEqual((await state()).els, [])
      assert.equal(await b.evaluate(() => document.querySelector('.flyout').checkVisibility()), !rail)
    })
    await shot(`${w}-empty.png`)

    await check('every 添加元素 tile adds one selected element, synced to the canvas', async () => {
      const tiles = await b.evaluate(() => [...document.querySelectorAll('[data-tile]')].map(t => t.dataset.tile))
      assert.deepEqual(tiles, ['text', 'time', 'serial', 'barcode', 'qr', 'image', 'rect', 'ellipse', 'line', 'frame'])
      for (const [i, t] of tiles.entries()) {
        if (rail) {
          await click('#lt-add')
          assert.equal(await b.evaluate(() => document.querySelector('.left').dataset.open), 'true', 'flyout opens')
          if (i === 0) await shot(`${w}-flyout.png`)
        }
        if (t === 'image') await addPicture(page), await frame()
        else await click(`[data-tile=${t}]`)
        const s = await state()
        assert.equal(s.els.length, i + 1, t)
        const el = s.els.at(-1)
        assert.equal(el.type, { rect: 'shape', ellipse: 'shape', line: 'shape', frame: 'shape' }[t] ?? t)
        assert.deepEqual(s.sel, [el.id])
        assert.deepEqual((await objIds()).at(-1), el.id)
        if (rail) assert.equal(await b.evaluate(() => document.querySelector('.left').dataset.open), 'false', 'flyout closes after adding')
        // 文本 / 时间: immediate typing in 内容 (UI spec 5.1); else focus stays on the tile, or (rail) goes to its tab
        await frame()
        const typing = t === 'text' || t === 'time'
        assert.equal(await b.evaluate(() => document.querySelector('.right [role=tab][aria-selected=true]')?.textContent), ['rect', 'ellipse', 'line', 'frame'].includes(t) ? '样式' : '内容', `${t} opens its most useful tab`)
        assert.equal(await b.evaluate(() => document.activeElement?.closest('.right .pbody') ? 'panel' : document.activeElement?.id || document.activeElement?.dataset.tile),
          typing ? 'panel' : rail ? 'lt-add' : t, `${t}: focus`)
      }
      const qr = (await state()).els.find(e => e.type === 'qr')
      assert.deepEqual([qr.x + qr.w / 2, qr.y + qr.h / 2], [120, 56]) // centred on the 240×112 label
    })

    await check('status bar reads out the selection in mm', async () => {
      const t = (await state()).els[0]
      await b.evaluate(id => window.__store.getState().select([id]), t.id)
      await frame()
      const text = await b.evaluate(() => document.querySelector('.readout').textContent)
      const mm = d => (d / 8).toFixed(1)
      assert.equal(text, `X${mm(t.x)}Y${mm(t.y)}W${mm(t.w)}H${mm(t.h)}mm`)
    })
    await shot(`${w}-elements.png`)

    await check('dropping a tile on the canvas adds it centred on the drop point', async () => {
      const n = (await state()).els.length
      await b.evaluate(() => {
        const c = window.__canvas, el = c.upperCanvasEl, v = c.viewportTransform, r = el.getBoundingClientRect()
        const dt = new DataTransfer()
        dt.setData('application/x-n1-tile', 'qr')
        const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + v[4] + 60 * v[0], clientY: r.top + v[5] + 50 * v[3] }
        el.dispatchEvent(new DragEvent('dragover', at))
        el.dispatchEvent(new DragEvent('drop', at))
      })
      await frame()
      const s = await state()
      assert.equal(s.els.length, n + 1)
      const q = s.els.at(-1)
      assert.deepEqual([q.type, q.x + q.w / 2, q.y + q.h / 2], ['qr', 60, 50])
    })

    await check('清空 (UI spec 4 e): no dialog; a toast offers 撤销; focus stays on the button and comes back to it', async () => {
      const before = (await state()).els.map(e => e.id)
      await page.focus('[aria-label="清空画布"]')
      await page.keyboard.press('Enter')
      await frame()
      let s = await state()
      assert.ok(await b.evaluate(() => !document.querySelector('dialog[open]')), 'no confirm dialog')
      assert.deepEqual([s.els.length, s.sel.length, (await objIds()).length], [0, 0, 0])
      assert.equal(s.label.widthMm, 14)
      assert.equal(await b.evaluate(() => document.querySelector('.toast')?.textContent), '已清空画布·撤销')
      assert.equal(await b.evaluate(() => document.activeElement?.getAttribute('aria-label')), '清空画布', 'focus not dropped')
      assert.equal(await b.evaluate(() => document.querySelector('[aria-label="清空画布"]').getAttribute('aria-disabled')), 'true')
      await shot(`${w}-toast.png`)
      await page.keyboard.press('Enter') // on an empty label: a no-op, no new toast step
      assert.equal((await state()).els.length, 0)
      // reach the toast's 撤销 from the keyboard
      const inToast = () => b.evaluate(() => !!document.activeElement?.closest('.toast'))
      for (let i = 0; i < 60 && !(await inToast()); i++) await page.keyboard.press('Tab')
      assert.ok(await inToast(), 'Tab reaches 撤销')
      await page.keyboard.press('Enter')
      await frame()
      s = await state()
      assert.deepEqual(s.els.map(e => e.id), before)
      assert.deepEqual(await objIds(), before)
      assert.ok(await b.evaluate(() => !document.querySelector('.toast')), 'toast closes after 撤销')
      assert.equal(await b.evaluate(() => document.activeElement?.getAttribute('aria-label')), '清空画布', 'focus returns to 清空')
      await click('[aria-label="清空画布"]')
      assert.equal((await state()).els.length, 0)
      await click('[aria-label="撤销"]')
      assert.deepEqual((await state()).els.map(e => e.id), before)
      await click('[aria-label="重做"]')
      assert.equal((await state()).els.length, 0)
      await click('[aria-label="撤销"]')
      assert.deepEqual((await state()).els.map(e => e.id), before)
      // The toast's 撤销 only undoes the clear: after ⌘Z it must not undo the step before (the drop).
      await click('[aria-label="清空画布"]')
      await b.evaluate(() => window.__store.getState().undo())
      await click('.toast button')
      assert.deepEqual((await state()).els.map(e => e.id), before, 'stale 撤销 does nothing')
      assert.ok(await b.evaluate(() => !document.querySelector('.toast')))
    })

    await check('标签纸 popover: preset keeps the material, 材质 switches, both undoable; canvas refits', async () => {
      await click('.stock')
      assert.ok(await b.evaluate(() => !!document.querySelector('.popover[role=dialog]')))
      await shot(`${w}-stock-popover.png`)
      await click('.popover .chip:nth-child(7)') // 15×50
      assert.ok(await b.evaluate(() => document.activeElement === document.querySelector('.stock')), 'focus returns to 标签纸')
      let s = await state()
      assert.deepEqual([s.label.widthMm, s.label.lengthMm, s.label.material], [15, 50, 'clear'])
      assert.ok(await b.evaluate(() => !document.querySelector('.popover')), 'closes after picking a size')
      assert.equal((await view()).fit, true)
      await click('.stock')
      await click('.popover [role=radio]:nth-child(2)') // 白色
      s = await state()
      assert.equal(s.label.material, 'white')
      await page.keyboard.press('Escape')
      await frame()
      assert.ok(await b.evaluate(() => !document.querySelector('.popover')), 'Esc closes')
      await click('[aria-label="撤销"]')
      await click('[aria-label="撤销"]')
      s = await state()
      assert.deepEqual([s.label.widthMm, s.label.lengthMm, s.label.material], [14, 30, 'clear'])
    })

    await check('自定义尺寸: validated dialog with live preview and head warning; saved to 我的尺寸', async () => {
      await click('.stock')
      await click('.popover .mitem.add')
      assert.ok(await b.evaluate(() => !!document.querySelector('dialog[open]')))
      const field = '[aria-label="宽度（毫米）"]'
      await page.click(field, { count: 3 })
      await page.keyboard.type('2') // 2 mm: below the minimum, the native validation blocks 确定
      await click('dialog[open] .btn.primary')
      assert.ok(await b.evaluate(() => !!document.querySelector('dialog[open]')), 'invalid width keeps the dialog open')
      await page.click(field, { count: 3 })
      await page.keyboard.type('13')
      await page.click('[aria-label="长度（毫米）"]', { count: 3 })
      await page.keyboard.type('25')
      await page.type('[aria-label="名称"]', '药盒')
      await frame()
      assert.ok(await b.evaluate(() => document.querySelector('dialog[open] .alert.warn')?.textContent.includes('12 mm')))
      await shot(`${w}-custom-stock.png`)
      await click('dialog[open] .btn.primary')
      const s = await state()
      assert.deepEqual([s.label.widthMm, s.label.lengthMm], [13, 25])
      await click('.stock')
      assert.ok(await b.evaluate(() => [...document.querySelectorAll('.popover .mrow')].some(r => r.textContent.includes('13 × 25 mm · 透明药盒'))))
      await page.keyboard.press('Escape')
      await click('[aria-label="撤销"]')
    })

    await check('横竖 flips the label, keeping elements around the centre; undoable', async () => {
      const qr = (await state()).els.find(e => e.type === 'qr')
      await click('[aria-label="切换为竖向"]')
      const s = await state()
      assert.equal(s.label.orientation, 'v')
      const q = s.els.find(e => e.id === qr.id)
      assert.deepEqual([q.x + q.w / 2, q.y + q.h / 2], [56, 120])
      await click('[aria-label="切换为横向"]')
      assert.equal((await state()).label.orientation, 'h')
    })

    await check('zoom buttons step, the zoom select picks a step or 适应窗口, 吸附 toggles', async () => {
      const z0 = (await view()).zoom
      await click('[aria-label="放大"]')
      assert.deepEqual([(await view()).zoom > z0, (await view()).fit], [true, false])
      await page.select('.zsel', '8')
      assert.equal((await view()).zoom, 8)
      assert.equal(await b.evaluate(() => window.__canvas.viewportTransform[0]), 8)
      await page.select('.zsel', 'fit')
      await frame()
      assert.deepEqual([(await view()).zoom, (await view()).fit], [z0, true])
      await click('[aria-label="吸附"]')
      assert.equal((await view()).snap, false)
      await click('[aria-label="吸附"]')
      assert.equal((await view()).snap, true)
    })

    await check('tabs: arrow keys move between 添加元素 / 模板 / 数据源 without nudging the selection', async () => {
      const t = (await state()).els[0]
      await b.evaluate(id => window.__store.getState().select([id]), t.id)
      await page.focus('#lt-add')
      await page.keyboard.press('ArrowRight')
      await frame()
      assert.equal(await b.evaluate(() => document.activeElement.id), 'lt-tpl')
      assert.equal(await b.evaluate(() => document.querySelector('#lp-tpl').hidden), false)
      assert.equal((await state()).els[0].x, t.x)
      if (!rail) await shot(`${w}-templates.png`)
      await page.keyboard.press('ArrowRight')
      await frame()
      await shot(`${w}-datasource.png`)
      await page.keyboard.press('Home')
      if (rail) await page.keyboard.press('Escape')
    })

    await check('no horizontal overflow and no page errors', async () => {
      assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(b.errors, [])
    })
  }
  console.log(`screenshots: ${dir}`)
} finally {
  await b.close()
}
