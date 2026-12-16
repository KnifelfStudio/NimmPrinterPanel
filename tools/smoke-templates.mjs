// npm run smoke:templates [-- screenshot-dir]
// Loads the real app in headless Chrome and drives Task 16: save / templates tab / open / unsaved dialog, the image
// picker and its 1-bit render, copy and paste, the draft across a reload, font upload, backup round trip.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-templates'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => { await fn(); console.log(`  ok  ${name}`) }

const b = await launch({ viewport: { width: 1440, height: 900, deviceScaleFactor: 1 } })
const { page } = b
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const doc = () => b.evaluate(() => window.__store.getState().doc)
const dirty = () => b.evaluate(() => !!document.querySelector('.docname .dirty'))
const text = (sel) => b.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)
const button = async (scope, name) => {
  const h = await page.evaluateHandle((s, n) => [...document.querySelectorAll(`${s} button`)].find((x) => x.textContent.trim().startsWith(n)), scope, name)
  assert.ok(h.asElement(), `button ${name} in ${scope}`)
  await h.asElement().click()
  await sleep(50)
}
const until = async (what, fn, ...args) => {
  for (let i = 0; i < 100; i++) {
    if (await b.evaluate(fn, ...args)) return
    await sleep(50)
  }
  assert.fail(`timed out: ${what}`)
}
// Black dots of the printed bitmap inside the element's box.
const ink = (id) => b.evaluate(async (i) => {
  const { renderBitmap } = await import('/src/canvas/render.ts')
  const d = window.__store.getState().doc
  const e = d.elements.find((x) => x.id === i)
  const bm = await renderBitmap(d, { now: new Date() })
  let n = 0
  for (let y = e.y; y < e.y + e.h; y++) for (let x = e.x; x < e.x + e.w; x++) n += bm.data[y * bm.w + x]
  return { n, area: e.w * e.h }
}, id)
const choose = async (trigger, file) => {
  const [chooser] = await Promise.all([page.waitForFileChooser(), trigger()])
  await chooser.accept([file])
}

try {
  await b.open('/')
  await b.waitFor(() => window.__store && window.__canvas)
  console.log('smoke:templates')

  await check('the bundled pixel font is served and loads', async () => {
    const n = await b.evaluate(async () => (await document.fonts.load('24px "Fusion Pixel 12px"', '花椒')).filter((f) => f.status === 'loaded').length)
    assert.equal(n, 1)
  })

  await check('Ctrl+S asks for a name once; the dot clears; the template shows with a real thumbnail', async () => {
    await page.click('[data-tile=text]')
    await sleep(100)
    assert.equal(await dirty(), true)
    await page.keyboard.down('Meta')
    await page.keyboard.press('s')
    await page.keyboard.up('Meta')
    await page.waitForSelector('.savepop input.tinput')
    assert.equal(await page.$eval('.savepop input.tinput', (i) => i.value), '文本')
    await page.click('.savepop input.tinput', { count: 3 })
    await page.keyboard.type('花椒')
    await page.keyboard.press('Enter')
    await until('saved', () => !document.querySelector('.savepop') && !document.querySelector('.docname .dirty'))
    assert.equal(await text('.docname .name'), '花椒')
    await page.click('#lt-tpl')
    await page.waitForSelector('.tcard.on .tthumb img')
    assert.match(await page.$eval('.tcard .tthumb img', (i) => i.src), /^data:image\/png/)
    assert.equal(await text('.tcard .tname'), '花椒')
  })

  // A 40 × 20 PNG, left half black.
  const png = path.join(dir, 'half.png')
  fs.writeFileSync(png, Buffer.from((await b.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 20 })
    const g = c.getContext('2d')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 40, 20)
    g.fillStyle = '#000'
    g.fillRect(0, 0, 20, 20)
    return c.toDataURL('image/png')
  })).split(',')[1], 'base64'))

  let image
  await check('图片 opens a picker; the PNG is fitted to 10 mm, thresholded, and half its box is ink', async () => {
    await b.evaluate(() => window.__store.getState().remove(window.__store.getState().doc.elements.map((e) => e.id)))
    await page.click('#lt-add')
    await choose(() => page.click('[data-tile=image]'), png)
    await until('image added', () => window.__store.getState().doc.elements[0]?.type === 'image')
    image = (await doc()).elements[0]
    assert.deepEqual([image.w, image.h, image.mode], [160, 80, 'threshold'])
    const { n, area } = await ink(image.id)
    assert.ok(Math.abs(n / area - 0.5) < 0.03, `ink ${n}/${area}`)
    await until('panel thumbnail', () => document.querySelector('.right .thumb img') && document.querySelector('.right .fname')?.textContent === 'half.png')
    assert.match(await text('.right .imgrow .help'), /40 × 20 · \d+ KB/)
  })

  await check('dragging a corner keeps the aspect ratio and reprocesses on release', async () => {
    await b.evaluate((id) => window.__store.getState().select([id]), image.id)
    await sleep(100)
    const p = await b.evaluate(() => {
      const c = window.__canvas
      const o = c.getActiveObject()
      o.setCoords()
      const r = document.querySelector('.viewport canvas.upper-canvas').getBoundingClientRect()
      const br = o.oCoords.br
      return { x: r.x + br.x, y: r.y + br.y }
    })
    await page.mouse.move(p.x, p.y)
    await page.mouse.down()
    await page.mouse.move(p.x - 90, p.y - 10, { steps: 8 })
    await page.mouse.up()
    await sleep(150)
    const e = (await doc()).elements[0]
    assert.ok(e.w < 160, `resized ${e.w}×${e.h}`)
    assert.ok(Math.abs(e.w / e.h - 2) < 0.08, `aspect kept ${e.w}×${e.h}`)
    const { n, area } = await ink(e.id)
    assert.ok(Math.abs(n / area - 0.5) < 0.05, `ink after resize ${n}/${area}`)
  })

  await check('⌘C then ⌘V pastes a copy 1 mm off; ⌘X removes it; pasted text and images become elements', async () => {
    await page.click('.viewport [tabindex="0"]', { offset: { x: 5, y: 5 } })
    await b.evaluate((id) => window.__store.getState().select([id]), image.id)
    const key = async (k, command) => {
      await page.keyboard.down('Meta')
      await page.keyboard.press(k, { commands: [command] })
      await page.keyboard.up('Meta')
      await sleep(150)
    }
    const before = (await doc()).elements
    await b.evaluate(() => {
      window.__clip = null
      document.addEventListener('copy', (e) => { window.__clip = e.clipboardData.getData('application/x-n1label+json') }, { once: true })
    })
    await key('c', 'Copy')
    assert.equal(JSON.parse(await b.evaluate(() => window.__clip)).length, 1, 'our MIME on the clipboard')
    const paste = (items, file) => b.evaluate(async (items, file) => {
      const dt = new DataTransfer()
      for (const [t, v] of Object.entries(items)) dt.setData(t, v)
      if (file) dt.items.add(new File([await (await fetch(file)).blob()], 'p.png', { type: 'image/png' }))
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, items, file)
    await paste({ 'application/x-n1label+json': await b.evaluate(() => window.__clip) })
    await sleep(150)
    let els = (await doc()).elements
    assert.equal(els.length, before.length + 1)
    assert.deepEqual([els[1].x - els[0].x, els[1].y - els[0].y], [8, 8])
    await key('x', 'Cut')
    assert.equal((await doc()).elements.length, before.length)
    await paste({ 'text/plain': '八角' })
    await sleep(150)
    assert.equal((await doc()).elements.at(-1).text, '八角')
    await b.evaluate(() => document.activeElement.blur())
    await paste({}, `data:image/png;base64,${fs.readFileSync(png).toString('base64')}`)
    await until('pasted image', () => window.__store.getState().doc.elements.at(-1).type === 'image')
  })

  await check('the draft survives a reload, still dirty against its template', async () => {
    const before = await doc()
    await sleep(1300)
    await b.open('/')
    await b.waitFor(() => window.__store && window.__canvas)
    const after = await doc()
    assert.deepEqual(after.elements, before.elements)
    assert.equal(after.name, '花椒')
    assert.equal(await dirty(), true)
    await sleep(300)
    const first = after.elements[0]
    assert.ok((await ink(first.id)).n > 0, 'image redrawn from IndexedDB')
  })

  await check('新建 asks about unsaved changes; 不保存 gives a blank label; the card opens the template again', async () => {
    await page.click('#lt-tpl')
    await button('.tpl', '新建空白')
    await page.waitForSelector('dialog[open]')
    assert.match(await text('dialog[open] .dbody'), /「花椒」有未保存的修改/)
    await button('dialog[open]', '不保存')
    assert.equal((await doc()).elements.length, 0)
    await page.waitForSelector('.tcard')
    await page.click('.tcard .topen')
    await until('opened', () => window.__store.getState().doc.elements.length === 1)
    assert.equal((await doc()).elements[0].type, 'text')
    assert.equal(await dirty(), false)
    await b.screenshot(path.join(dir, 'templates.png'))
  })

  await check('⋯ 创建副本 and 删除 with 撤销', async () => {
    const count = () => page.$$eval('.tcard', (c) => c.length)
    await page.click('.tcard .tmore')
    await button('.tmenu', '创建副本')
    await until('copy', () => document.querySelectorAll('.tcard').length === 2)
    await page.click('.tcard .tmore')
    await button('.tmenu', '删除')
    await until('deleted', () => document.querySelectorAll('.tcard').length === 1)
    await button('.toast', '撤销')
    await until('restored', () => document.querySelectorAll('.tcard').length === 2)
    assert.equal(await count(), 2)
  })

  await check('导出全部 → 清除 → 导入 restores templates and their images', async () => {
    await b.evaluate((id) => window.__store.getState().select([id]), (await doc()).elements[0].id)
    await page.click('#lt-add')
    await choose(() => page.click('[data-tile=image]'), png)
    await until('image', () => window.__store.getState().doc.elements.length === 2)
    await page.keyboard.down('Meta')
    await page.keyboard.press('s')
    await page.keyboard.up('Meta')
    await until('saved', () => !document.querySelector('.docname .dirty'))
    const got = await b.evaluate(async () => {
      const t = await import('/src/storage/templates.ts')
      const db = await import('/src/storage/db.ts')
      const json = await (await t.exportAll()).text()
      await db.clearAll()
      const r = await t.importAll(json)
      const list = await t.listTemplates()
      const images = JSON.parse(json).images.length
      return { r, names: list.map((x) => x.name), images, back: !!(await db.getImage(JSON.parse(json).images[0].id)) }
    })
    assert.equal(got.r.added, 2)
    assert.equal(got.images, 1)
    assert.ok(got.back)
  })

  await check('an SVG with <foreignObject> is refused with a message; the app stays up', async () => {
    const svg = path.join(dir, 'foreign.svg')
    fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><foreignObject width="40" height="20"><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject></svg>')
    const before = (await doc()).elements.length
    await page.click('#lt-add')
    await choose(() => page.click('[data-tile=image]'), svg)
    await until('toast', () => document.querySelector('.toast')?.textContent.includes('PNG'))
    assert.equal((await doc()).elements.length, before)
    assert.ok(await page.$('.topbar'), 'app still rendered')
  })

  await check('⌘C / ⌘V right after typing a text copies the element, not the textarea selection', async () => {
    await b.evaluate(() => window.__store.getState().remove(window.__store.getState().doc.elements.map((e) => e.id)))
    await page.click('#lt-add')
    await page.click('[data-tile=text]') // 内容 is focused with its text selected
    await sleep(200)
    await b.evaluate(() => {
      const s = window.__store.getState()
      const e = s.doc.elements[0]
      s.update(e.id, { style: { ...e.style, bold: true } })
    })
    await sleep(100)
    const e = (await doc()).elements[0]
    const p = await b.evaluate((e) => {
      const c = window.__canvas
      const r = c.upperCanvasEl.getBoundingClientRect()
      const [z, , , , tx, ty] = c.viewportTransform
      return { x: r.x + tx + (e.x + 6) * z, y: r.y + ty + (e.y + e.h / 2) * z }
    }, e)
    await page.mouse.click(p.x, p.y)
    await sleep(100)
    for (const [k, command] of [['c', 'Copy'], ['v', 'Paste']]) {
      await page.keyboard.down('Meta')
      await page.keyboard.press(k, { commands: [command] })
      await page.keyboard.up('Meta')
      await sleep(200)
    }
    const els = (await doc()).elements
    assert.equal(els.length, 2)
    assert.equal(els[1].style.bold, true, 'a styled copy, not a new plain text')
    assert.deepEqual([els[1].x - els[0].x, els[1].y - els[0].y], [8, 8])
  })

  await check('a second tab says so, leaves the draft alone; the first tab reloads as the owner', async () => {
    const other = await b.browser.newPage()
    other.on('dialog', (d) => void d.accept())
    await other.goto(b.base, { waitUntil: 'load' })
    await other.waitForSelector('.banner', { timeout: 5000 })
    assert.match(await other.$eval('.banner', (x) => x.textContent), /另一个标签页/)
    await other.close()
    await page.bringToFront()
    await sleep(1300)
    await b.open('/')
    await b.waitFor(() => window.__store && window.__canvas)
    await sleep(800)
    assert.equal(await page.$('.banner'), null)
  })

  await check('上传字体 applies the file to the selected text and survives a reload', async () => {
    const font = path.join(dir, 'mypixel.woff2')
    fs.copyFileSync(new URL('../public/fonts/fusion-pixel-12px-proportional-zh_hans.woff2', import.meta.url), font)
    const id = (await doc()).elements.find((e) => e.type === 'text').id
    await b.evaluate((i) => window.__store.getState().select([i]), id)
    await sleep(100)
    await page.click('#rt-font')
    await choose(() => button('.right .ffoot', '上传字体'), font)
    await until('font applied', (i) => window.__store.getState().doc.elements.find((e) => e.id === i).style.font === 'mypixel', id)
    assert.ok((await ink(id)).n > 0)
    await sleep(1300)
    await b.open('/')
    await b.waitFor(() => window.__store && window.__canvas)
    const warns = await b.evaluate(() => window.__warnings().filter((w) => w.code === 'FONT_MISSING'))
    assert.deepEqual(warns, [])
    assert.ok(await b.evaluate(() => [...document.fonts].some((f) => f.family.includes('mypixel'))))
  })

  assert.deepEqual(b.errors, [], 'no console errors')
  console.log(`smoke:templates passed (screenshots in ${dir})`)
} catch (e) {
  await b.screenshot(path.join(dir, 'failure.png'))
  console.error('console:', b.errors)
  throw e
} finally {
  await b.close()
}
