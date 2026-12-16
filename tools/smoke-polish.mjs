// npm run smoke:polish [-- screenshot-dir]
// Loads the real app in headless Chrome and drives Task 17: 像素预览, rulers, the right-click menu, the canvas
// shortcuts, the empty-canvas buttons, 设置 › 编辑器 / 数据.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-polish'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => { await fn(); console.log(`  ok  ${name}`) }

const b = await launch({ viewport: { width: 1440, height: 900, deviceScaleFactor: 1 } })
const { page } = b
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = () => b.evaluate(() => { const s = window.__store.getState(); return { els: s.doc.elements, sel: s.selectedIds } })
const button = async (scope, name) => {
  const h = await page.evaluateHandle((s, n) => [...document.querySelectorAll(`${s} button`)].find((x) => x.textContent.trim().startsWith(n)), scope, name)
  assert.ok(h.asElement(), `button ${name} in ${scope}`)
  await h.asElement().click()
  await sleep(80)
}
const press = async (key, mods = [], opts) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.keyboard.press(key, opts)
  for (const m of mods) await page.keyboard.up(m)
  await sleep(80)
}
// Client position of a label point in dots.
const at = (x, y) => b.evaluate((x, y) => {
  const c = window.__canvas
  const r = c.upperCanvasEl.getBoundingClientRect()
  const [z, , , , tx, ty] = c.viewportTransform
  return { x: r.x + tx + x * z, y: r.y + ty + y * z }
}, x, y)
const focusCanvas = () => b.evaluate(() => document.querySelector('.viewport [tabindex="0"]').focus())

try {
  await b.open('/')
  await b.waitFor(() => window.__store && window.__canvas)
  console.log('smoke:polish')

  await check('empty canvas: quick buttons and the first-run card, which stays dismissed', async () => {
    assert.equal(await page.$$eval('.quickadd button', (x) => x.length), 3)
    await page.click('.coach button')
    assert.equal(await page.$('.coach'), null)
    await button('.quickadd', '二维码')
    assert.equal((await state()).els[0].type, 'qr')
    assert.equal(await page.$('.quickadd'), null)
  })

  await check('rulers: white bands at top and left, accent band over the selection', async () => {
    await sleep(200)
    const bands = await b.evaluate(() => {
      const c = window.__canvas
      const g = c.getContext()
      const [z, , , , tx, ty] = c.viewportTransform
      const o = c.getActiveObject()
      const px = (x, y) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)].join()
      return { corner: px(5, 5), over: px(Math.round(tx + (o.left) * z) + 3, 14), left: px(10, c.height - 5) }
    })
    assert.equal(bands.corner, '255,255,255')
    assert.equal(bands.over, '253,236,236')
  })

  await check('P: the print bitmap covers the vector render (pure black / white), handles stay; P again removes it', async () => {
    await b.evaluate(() => {
      const s = window.__store.getState()
      s.remove(s.doc.elements.map((e) => e.id))
    })
    await page.click('[data-tile=text]')
    await focusCanvas()
    await b.evaluate(() => window.__store.getState().select([]))
    const colours = () => b.evaluate(() => {
      const c = window.__canvas
      const [z, , , , tx, ty] = c.viewportTransform
      const e = window.__store.getState().doc.elements[0]
      const d = c.getContext().getImageData(tx + e.x * z, ty + e.y * z, e.w * z, e.h * z).data
      const set = new Set()
      for (let i = 0; i < d.length; i += 4) set.add(`${d[i]},${d[i + 1]},${d[i + 2]}`)
      return set.size
    })
    await sleep(200)
    const vector = await colours()
    await press('p')
    await sleep(300)
    assert.equal(await page.$eval('.statusbar [aria-label="像素预览"]', (s) => s.getAttribute('aria-checked')), 'true')
    assert.equal(await colours(), 2, `1-bit (vector had ${vector})`)
    await b.screenshot(path.join(dir, 'preview.png'))
    const id = (await state()).els[0].id
    // still editable: click selects, drag moves
    const e = (await state()).els[0]
    const from = await at(e.x + 6, e.y + e.h / 2)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y, { steps: 6 })
    await page.mouse.up()
    await sleep(200)
    assert.deepEqual((await state()).sel, [id])
    assert.ok((await state()).els[0].x > e.x, 'moved')
    await press('p')
    await sleep(200)
    await b.evaluate(() => window.__store.getState().select([]))
    await sleep(100)
    assert.ok(await colours() > 2, 'vector again')
  })

  await check('right-click: element menu duplicates, copies and pastes, locks; empty canvas menu selects all', async () => {
    const e = (await state()).els[0]
    const p = await at(e.x + 6, e.y + e.h / 2)
    const menu = async (where) => {
      await page.mouse.click(where.x, where.y, { button: 'right' })
      await page.waitForSelector('.ctxmenu')
    }
    await menu(p)
    assert.deepEqual((await state()).sel, [e.id])
    await b.screenshot(path.join(dir, 'menu.png'))
    await button('.ctxmenu', '复制')
    assert.equal(await page.$('.ctxmenu'), null)
    await menu(p)
    await button('.ctxmenu', '粘贴')
    assert.equal((await state()).els.length, 2)
    await menu(p)
    await button('.ctxmenu', '锁定位置')
    assert.ok((await state()).els.some((x) => x.locked))
    await menu(await at(230, 100))
    await button('.ctxmenu', '全选')
    assert.equal((await state()).sel.length, 2)
    await menu(p)
    await press('Escape')
    assert.equal(await page.$('.ctxmenu'), null)
  })

  await check('Tab cycles and then leaves the canvas; ⌘B; ⌘[ ; ? opens the shortcut table', async () => {
    await focusCanvas()
    await b.evaluate(() => window.__store.getState().select([]))
    const [a, c] = (await state()).els.map((x) => x.id)
    await press('Tab')
    assert.deepEqual((await state()).sel, [a])
    await press('Tab')
    assert.deepEqual((await state()).sel, [c])
    await press('Tab')
    assert.deepEqual((await state()).sel, [])
    assert.equal(await b.evaluate(() => document.activeElement === document.querySelector('.viewport [tabindex="0"]')), false)
    await focusCanvas()
    await b.evaluate((i) => window.__store.getState().select([i]), c)
    await press('b', ['Meta'])
    assert.equal((await state()).els.find((x) => x.id === c).style.bold, true)
    await press('BracketLeft', ['Meta'])
    assert.deepEqual((await state()).els.map((x) => x.id), [c, a])
    await page.keyboard.type('?')
    await page.waitForSelector('dialog[open] .keys2')
    await press('Escape')
    assert.equal(await page.$('dialog[open]'), null)
  })

  await check('设置 › 编辑器: the nudge step applies to the arrow keys; 像素网格 off removes the grid', async () => {
    await page.click('.topbar [aria-label="设置"]')
    await button('dialog[open] .snav', '编辑器')
    await page.click('dialog[open] [aria-label="微调步长（点）"]', { count: 3 })
    await page.keyboard.type('4')
    await press('Enter')
    if (await page.$('dialog[open]')) await button('dialog[open] footer', '完成')
    await focusCanvas()
    const id = (await state()).els.find((x) => !x.locked).id
    await b.evaluate((i) => window.__store.getState().select([i]), id)
    const x = (await state()).els.find((e) => e.id === id).x
    await press('ArrowRight')
    assert.equal((await state()).els.find((e) => e.id === id).x, x + 4)
    await b.evaluate(() => window.__view.setState({ zoom: 8, fit: false }))
    await sleep(150)
    // The strip of canvas across the label's 3rd dot boundary, on an empty part of the label.
    const line = () => b.evaluate(() => {
      const c = window.__canvas
      const [z, , , , tx, ty] = c.viewportTransform
      const dot = Math.round((c.width * 0.75 - tx) / z) // a dot boundary right of the middle, clear of the elements
      return c.getContext().getImageData(Math.floor(tx + dot * z) - 1, Math.floor(c.height / 2), 3, 1).data.join()
    })
    const on = await line()
    await b.evaluate(() => window.__view.setState({ grid: false }))
    await sleep(150)
    assert.notEqual(await line(), on, 'grid line gone')
    await b.screenshot(path.join(dir, 'zoom800.png'))
    await b.evaluate(() => window.__view.setState({ fit: true, grid: true }))
  })

  await check('设置 › 数据: status shown; 清除全部数据 asks with the template count, then starts over', async () => {
    await press('s', ['Meta'])
    await page.waitForSelector('.savepop')
    await press('Enter')
    await sleep(300)
    await page.click('.topbar [aria-label="设置"]')
    await button('dialog[open] .snav', '数据')
    await b.screenshot(path.join(dir, 'settings-data.png'))
    await button('dialog[open]', '清除全部数据')
    await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 2)
    assert.match(await b.evaluate(() => [...document.querySelectorAll('dialog[open] .dbody')].at(-1).textContent), /1 个模板/)
    await Promise.all([page.waitForNavigation(), b.evaluate(() => [...document.querySelectorAll('dialog[open]')].at(-1).querySelector('.btn.danger').click())])
    await b.waitFor(() => window.__store && window.__canvas)
    await sleep(200)
    assert.deepEqual((await state()).els, [])
    assert.equal(await b.evaluate(async () => (await (await import('/src/storage/templates.ts')).listTemplates()).length), 0)
  })

  await check('1100 wide: nothing overflows', async () => {
    await page.setViewport({ width: 1100, height: 700, deviceScaleFactor: 1 })
    await sleep(300)
    assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await b.screenshot(path.join(dir, '1100.png'))
  })

  assert.deepEqual(b.errors, [], 'no console errors')
  console.log(`smoke:polish passed (screenshots in ${dir})`)
} catch (e) {
  await b.screenshot(path.join(dir, 'failure.png'))
  console.error('console:', b.errors)
  throw e
} finally {
  await b.close()
}
