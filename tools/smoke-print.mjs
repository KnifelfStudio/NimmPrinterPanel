// npm run smoke:print [-- screenshot-dir]
// The connection chip, connect dialog, print dialog and settings (UI spec 9.2–9.10, 10) end to end in headless Chrome,
// against the dev-only FAKE printer (`?fakePrinter=1`, a byte-accurate fake N1 from src/printer/fake.ts). Never opens
// a serial port and never prints on real hardware.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-print'))
fs.mkdirSync(dir, { recursive: true })
const check = async (name, fn) => {
  try { await fn() } catch (e) { console.log(`  FAIL ${name}`); throw e }
  console.log(`  ok  ${name}`)
}

const b = await launch({ viewport: { width: 1440, height: 900, deviceScaleFactor: 2 } })
const { page } = b
const frame = () => b.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
const shot = async name => {
  await b.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
  await b.screenshot(path.join(dir, `${name}.png`))
}
const text = sel => b.evaluate(s => document.querySelector(s)?.textContent ?? null, sel)
const count = sel => b.evaluate(s => document.querySelectorAll(s).length, sel)
const status = () => b.evaluate(() => window.__conn.getState().status)
const waitText = (sel, re) => b.waitFor((s, src) => new RegExp(src).test(document.querySelector(s)?.textContent ?? ''), sel, re.source)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const focusIn = sel => b.evaluate(s => !!document.activeElement?.closest(s), sel)
const clickText = (sel, re) => b.evaluate((s, src) => {
  const el = [...document.querySelectorAll(s)].find(e => new RegExp(src).test(e.textContent))
  if (!el) throw new Error(`no ${s} matching ${src}`)
  el.click()
}, sel, re.source)
const dialogs = () => b.evaluate(() => [...document.querySelectorAll('dialog[open] h2')].map(h => h.textContent))
// Pages the newest fake printer received: PageSize (0x13) payloads as "rows×cols".
const pages = (i = -1) => b.evaluate(i => window.__fakes.at(i).log.filter(p => p.cmd === 0x13).map(p => `${(p.data[0] << 8) | p.data[1]}×${(p.data[2] << 8) | p.data[3]}`), i)
const sent = (cmd, i = -1) => b.evaluate((c, i) => window.__fakes.at(i).log.filter(p => p.cmd === c).map(p => [...p.data]), cmd, i)
// All dialogs gone, store included: the native `close` event (→ printOpen false) comes a task after `open` is removed.
const closed = () => b.waitFor(() => !document.querySelector('dialog[open]') && !window.__conn.getState().printOpen && !window.__conn.getState().connectOpen)
const clearLog = () => b.evaluate(() => { window.__fakes.at(-1).log = [] })
const setCopies = async n => {
  await page.click('.pdlg input[aria-label=份数]', { clickCount: 3 })
  await page.keyboard.type(String(n))
  await page.keyboard.press('Tab')
}
const openPrint = async () => {
  await page.click('.topbar .btn.primary')
  await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
  await frame()
}
const closeDialogs = () => b.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()))

const style = {
  font: 'PingFang SC', sizePt: 10, autoFit: false, bold: false, italic: false, underline: false, strike: false,
  vertical: false, color: 'black', align: 'left', valign: 'middle', letterMm: 0, lineMm: 0, wordWrap: true,
}

try {
  await b.open('/?fakePrinter=1')
  await b.evaluate(() => localStorage.clear())
  await b.open('/?fakePrinter=1')
  await b.waitFor(() => window.__store && window.__conn && window.__fakes)
  await frame()
  console.log('smoke:print 1440×900, fake printer')

  await check('chip starts 未连接 (no granted port): "连接打印机"', async () => {
    assert.equal(await status(), 'idle')
    assert.equal((await text('.conn')).trim(), '连接打印机')
  })

  await check('connect dialog: USB (推荐, last-used accent) and 蓝牙 (实验性) cards, help checklist', async () => {
    await page.click('.conn')
    await b.waitFor(() => document.querySelector('dialog[open] .ccards'))
    assert.deepEqual(await dialogs(), ['连接打印机'])
    assert.match(await text('.ccard.last'), /USB 数据线推荐/)
    assert.match(await text('.ccard:not(.last)'), /蓝牙实验性/)
    await page.click('.chelp summary')
    assert.equal(await count('.chelp[open] li'), 4)
    await shot('connect-dialog')
  })

  await check('USB connect: dialog closes, chip 已连接 with N1 · USB, battery glyph and 余 213 张; one toast', async () => {
    await page.click('.ccard.last')
    await b.waitFor(() => window.__conn.getState().status === 'ready')
    await frame()
    assert.deepEqual(await dialogs(), [])
    assert.equal(await count('.conn.ready .bat rect[fill^="var(--ok)"]'), 4)
    assert.match(await text('.conn'), /N1USB余 213 张/)
    assert.match(await text('.toast'), /已连接 N1（USB） · 检测到新的标签卷·关联到当前尺寸/)
    await shot('chip-connected')
  })

  await check('status popover: 连接方式, 电量, 标签 (RFID) and 固件; no lid state', async () => {
    await page.click('.conn')
    await frame()
    const kv = await b.evaluate(() => [...document.querySelectorAll('.connpop .kv div')].map(d => d.textContent))
    assert.deepEqual(kv, ['连接方式USB 串口', '电量100%', '标签透明 · 余 213 / 228 张', '标签 ID032824183', '固件5.11'])
    assert.doesNotMatch(await text('.connpop'), /盖/)
    await shot('chip-popover')
    await page.keyboard.press('Escape')
  })

  await check('标签纸 popover RFID row: associating the roll remembers it (UI spec 9.6)', async () => {
    await page.click('.topbar .stock')
    await frame()
    assert.match(await text('.topbar .popover .rfid'), /检测到标签卷 032824183/)
    await shot('stock-rfid')
    await clickText('.topbar .popover .mitem', /关联到 14 × 30 mm · 透明/)
    const s = await b.evaluate(() => JSON.parse(localStorage.getItem('n1.settings')))
    assert.deepEqual(s.rolls, { '032824183': { widthMm: 14, lengthMm: 30, material: 'clear' } })
    assert.equal(s.connection, 'usb')
  })

  // A text, a serial A-001 (打印后接着编号 on) and a QR on the default 14 × 30 透明 横向 label.
  await b.evaluate(style => {
    const base = (id, x, y, w, h) => ({ id, x, y, w, h, angle: 0, flipX: false, flipY: false, locked: false })
    const s = window.__store.getState()
    s.load({ ...s.doc, elements: [
      { ...base('t', 12, 16, 120, 40), type: 'text', text: '花椒', style },
      { ...base('s', 12, 60, 96, 40), type: 'serial', start: 1, step: 1, digits: 3, prefix: 'A-', suffix: '', carryOver: true, continueAfterPrint: true, style },
      { ...base('q', 150, 16, 75, 75), type: 'qr', text: 'https://a.b', ecc: 'L', module: 3, quiet: 2 },
    ] })
  }, style)
  await frame()

  await check('print dialog (ready): 1-bit preview, printer row, 份数, 数量 (serial), density 1–3, label type from the roll, warnings checklist', async () => {
    await openPrint()
    assert.match(await text('.pdlg .pprinter'), /N1USB余 213 张/)
    assert.equal(await count('.pdlg input[aria-label=数量]'), 1)
    assert.match(await text('.pdlg .dline .help'), /A-001 … A-001/)
    assert.deepEqual(await b.evaluate(() => { const r = document.querySelector('.pdlg input[type=range]'); return [r.min, r.max, r.value] }), ['1', '3', '2'])
    assert.match(await text('.pdlg .pright'), /标签类型透明（识别到标签卷）/)
    assert.match(await text('.pdlg .pwarns summary'), /1 个提示/)
    await page.click('.pdlg .pwarns summary')
    assert.match(await text('.pdlg .pwarns li'), /标签纸：标签比打印头宽/)
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), '开始打印 1 张')
    // the preview canvas holds the real bitmap: 240 × 112 with black dots
    const ink = await b.evaluate(() => {
      const c = document.querySelector('.pcanvas')
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 3; i < d.length; i += 4) if (d[i] === 255 && d[i - 1] < 128) n++
      return [c.width, c.height, n > 200]
    })
    assert.deepEqual(ink, [240, 112, true])
    await shot('print-ready')
  })

  await check('份数 2 × 数量 3 → 6 labels; the pager walks A-001 A-001 A-002 …', async () => {
    await setCopies(2)
    await page.click('.pdlg input[aria-label=数量]', { clickCount: 3 })
    await page.keyboard.type('3')
    await page.keyboard.press('Tab')
    await frame()
    assert.match(await text('.pdlg .ptotal'), /共 6 张（3 个 × 2 份）/)
    assert.match(await text('.pdlg .dline .help'), /A-001 … A-003/)
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), '开始打印 6 张')
    await page.click('.pager button[aria-label=下一张]')
    assert.match(await text('.pager'), /第 2 \/ 6 张/)
    // back to 1 copy of 1 for the real print below
    await page.click('.pdlg input[aria-label=数量]', { clickCount: 3 })
    await page.keyboard.type('1')
    await page.keyboard.press('Tab')
    await frame()
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), '开始打印 2 张')
  })

  await check('print 2 copies: progress n/2, chip 打印中, focus on 停止, Esc ×2 locked, done; the fake got 2 pages of 240 rows × 96', async () => {
    await clearLog()
    // Saved as a template first: 打印后接着编号 has to reach it too (UI spec 7.4).
    await b.evaluate(async () => (await import('/src/ui/docs.ts')).saveAs('打印模板', true))
    await b.evaluate(() => { window.__seen = []; window.__conn.subscribe(s => s.progress && window.__seen.push(s.progress.join('/'))) })
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .pprog', /正在打印/)
    await frame()
    assert.equal(await text(':focus'), '停止', 'focus stays in the dialog when the footer swaps')
    // Two presses ≥150 ms apart: Chrome's close watcher lets the second one through unless the keydown is stopped.
    await page.keyboard.press('Escape')
    await sleep(200)
    await page.keyboard.press('Escape')
    await sleep(200)
    assert.equal(await count('dialog[open].pdlg'), 1, 'Esc does nothing while printing')
    assert.equal(await count('.pdlg header .ibtn'), 0, 'no ✕ while printing')
    assert.match(await text('.conn'), /打印中 \d\/2/)
    await shot('print-printing')
    await waitText('.pdlg .presult', /打印完成 · 2 张/)
    assert.deepEqual(await b.evaluate(() => [...new Set(window.__seen)]), ['0/2', '1/2', '2/2'])
    assert.deepEqual(await pages(), ['240×96', '240×96'])
    assert.deepEqual(await sent(0x21), [[2]], 'density 2')
    assert.deepEqual(await sent(0x23), [[5]], 'label type 5 (透明 roll)')
    assert.match(await text('.pdlg .presult'), /序列号下次从 A-002 开始/)
    assert.equal(await b.evaluate(() => window.__store.getState().doc.elements.find(e => e.id === 's').start), 2)
    await b.waitFor(() => !document.querySelector('.docname .dirty'))
    assert.equal(await b.evaluate(async () => {
      const t = await import('/src/storage/templates.ts')
      const [{ id }] = await t.listTemplates()
      return (await t.loadTemplate(id)).elements.find(e => e.id === 's').start
    }), 2, 'the template has the next number')
    await page.mouse.move(5, 450)
    await shot('print-done')
  })

  await check('done auto-closes after 3 s; the serial write-back is one undo step', async () => {
    await closed()
    await b.evaluate(() => window.__store.getState().undo())
    assert.equal(await b.evaluate(() => window.__store.getState().doc.elements.find(e => e.id === 's').start), 1)
    await b.evaluate(() => window.__store.getState().redo())
  })

  await check('停止 finishes the current label, then offers to continue; continuing completes the job', async () => {
    await openPrint()
    await setCopies(4)
    await clearLog()
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .pprog', /正在打印 1 \/ 4/)
    await clickText('.pdlg footer .btn', /停止/)
    await waitText('.pdlg .presult', /已停止/)
    const done = (await pages()).length
    assert.ok(done >= 1 && done < 4, `stopped after ${done}`)
    assert.match(await text('.pdlg .presult'), new RegExp(`已打印 ${done} 张`))
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), `从第 ${done + 1} 张继续`)
    await shot('print-stopped')
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .presult', /打印完成 · 4 张/)
    assert.equal((await pages()).length, 4)
    assert.match(await text('.pdlg .presult'), /序列号下次从 A-003 开始/)
    await clickText('.pdlg footer .btn', /完成/)
    await closed()
  })

  await check('mid-job disconnect: failed state with resume choices; chip 已断开', async () => {
    await b.evaluate(() => {
      let n = 0
      window.__fakes.at(-1).hook = (p, f) => { if (p.cmd === 0x03 && ++n === 2) f.drop() }
    })
    await openPrint()
    await setCopies(3)
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .presult', /打印中断/)
    assert.match(await text('.pdlg .presult'), /打印中断：连接已断开已打印 1 张，第 2 张可能不完整。重新连接后继续。/)
    const btns = await b.evaluate(() => [...document.querySelectorAll('.pdlg footer .btn')].map(x => x.textContent))
    assert.deepEqual(btns, ['取消', '从第 3 张继续', '重新连接并继续'])
    assert.equal(await status(), 'lost')
    await frame()
    assert.match(await text('.conn'), /已断开 · 重新连接/)
    await shot('print-failed')
  })

  await check('重新连接并继续: no granted port → the connect dialog stacks on top; Esc closes only it and the choices come back', async () => {
    await clickText('.pdlg footer .btn', /重新连接并继续/)
    await b.waitFor(() => document.querySelectorAll('dialog[open]').length === 2)
    assert.deepEqual(await dialogs(), ['打印', '连接打印机'])
    assert.deepEqual(await b.evaluate(() => [...document.querySelectorAll('.pdlg footer .btn')].map(x => x.disabled)), [true, true, true], 'locked while reconnecting')
    await page.keyboard.press('Escape')
    await b.waitFor(() => document.querySelectorAll('dialog[open]').length === 1)
    assert.deepEqual(await dialogs(), ['打印'])
    await b.waitFor(() => [...document.querySelectorAll('.pdlg footer .btn')].every(x => !x.disabled))
    assert.match(await text(':focus'), /重新连接并继续/, 'focus back on the primary')
    assert.match(await text('.pdlg .presult'), /打印中断：连接已断开/)
  })

  await check('…then connecting a NEW transport from the stacked dialog resumes at label 2', async () => {
    const before = await b.evaluate(() => window.__fakes.length)
    await clickText('.pdlg footer .btn', /重新连接并继续/)
    await b.waitFor(() => document.querySelectorAll('dialog[open]').length === 2)
    await shot('reconnect-stacked')
    await page.click('dialog[open] .ccard.last')
    await waitText('.pdlg .presult', /打印完成 · 3 张/)
    assert.equal(await b.evaluate(() => window.__fakes.length), before + 1, 'a new fake transport')
    assert.deepEqual(await pages(), ['240×96', '240×96'], 'labels 2 and 3 on the new link')
    assert.match(await text('.pdlg .presult'), /序列号下次从 A-004 开始/)
    await clickText('.pdlg footer .btn', /完成/)
  })

  await check('errors in the checklist: expanded, red, never blocking — the button reads 仍然打印', async () => {
    await b.evaluate(() => {
      const s = window.__store.getState()
      s.add({ id: 'bad', x: 150, y: 30, w: 60, h: 30, angle: 0, flipX: false, flipY: false, locked: false, type: 'barcode', symbology: 'ean13', text: 'ABC', module: 2, showText: true, textSizePt: 6 })
    })
    await openPrint()
    assert.equal(await count('.pdlg .pwarns.bad[open]'), 1)
    assert.match(await text('.pdlg .pwarns summary'), /1 个错误 · \d 个提示/)
    assert.match(await text('.pdlg .pwarns'), /条形码：.*EAN-13/)
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), '仍然打印 1 张')
    await shot('print-errors')
    await page.keyboard.press('Escape')
    await closed()
    await b.evaluate(() => window.__store.getState().remove(['bad']))
  })

  await check('settings: 打印机 section, offsets persist in dots, calibration label goes through the client', async () => {
    await page.click('.topbar [aria-label=设置]')
    await b.waitFor(() => document.querySelector('dialog[open] .sd'))
    await page.click('.sd [aria-label=增大水平偏移]')
    await page.click('.sd [aria-label=减小垂直偏移]')
    await page.click('.sd [aria-label=减小垂直偏移]')
    const s = await b.evaluate(() => JSON.parse(localStorage.getItem('n1.settings')))
    assert.deepEqual([s.offsetXDots, s.offsetYDots], [1, -2])
    assert.equal(await b.evaluate(() => document.querySelector('.sd input[aria-label="水平偏移（毫米）"]').value), '0.125')
    assert.match(await text('.sd'), /正值：水平向右、垂直向下/)
    await shot('settings-printer')
    await clearLog()
    await clickText('.sd .btn', /打印校准标签/)
    await waitText('.toast', /已打印校准标签/)
    assert.deepEqual(await pages(), ['240×96'])
    await clickText('.snav [role=tab]', /关于/)
    assert.match(await text('.sd .about'), /niimbluelib.*与精臣官方无关/)
    await shot('settings-about')
    await clickText('dialog[open] footer .btn', /完成/)
  })

  await check('the calibration offset reaches the printed rows (horizontal +1 dot on a 横向 label = one feed row later)', async () => {
    await b.evaluate(() => { const s = JSON.parse(localStorage.getItem('n1.settings')); localStorage.setItem('n1.settings', JSON.stringify({ ...s, offsetXDots: 0, offsetYDots: 0 })) })
    await clearLog()
    await openPrint()
    await setCopies(1)
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .presult', /打印完成/)
    const rowsAt0 = await b.evaluate(() => window.__fakes.at(-1).log.filter(p => p.cmd === 0x85).map(p => (p.data[0] << 8) | p.data[1]))
    await clickText('.pdlg footer .btn', /完成/)
    await b.evaluate(() => { const s = JSON.parse(localStorage.getItem('n1.settings')); localStorage.setItem('n1.settings', JSON.stringify({ ...s, offsetXDots: 1 })) })
    await clearLog()
    await openPrint()
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .presult', /打印完成/)
    const rowsAt1 = await b.evaluate(() => window.__fakes.at(-1).log.filter(p => p.cmd === 0x85).map(p => (p.data[0] << 8) | p.data[1]))
    assert.equal(rowsAt1[0], rowsAt0[0] + 1)
    await clickText('.pdlg footer .btn', /完成/)
  })

  await check('Enter right after opening starts printing (focus on the primary, not ✕)', async () => {
    await openPrint()
    assert.match(await text(':focus'), /开始打印 1 张/)
    await clearLog()
    await page.keyboard.press('Enter')
    await waitText('.pdlg .presult', /打印完成 · 1 张/)
    assert.deepEqual(await pages(), ['240×96'])
    await clickText('.pdlg footer .btn', /完成/)
    await closed()
  })

  await check('status popover 断开连接 → 未连接; 打印 then connects first and opens the print dialog (UI spec 4 k)', async () => {
    await page.click('.conn')
    await clickText('.connpop .btn', /断开连接/)
    await b.waitFor(() => window.__conn.getState().status === 'idle')
    await page.click('.topbar .btn.primary')
    await b.waitFor(() => document.querySelector('dialog[open] .ccards'))
    await page.click('dialog[open] .ccard.last')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    assert.deepEqual(await dialogs(), ['打印'])
    await page.keyboard.press('Escape')
  })

  await check('reload with a granted port (?fakePrinter=granted): silent auto-reconnect, no dialog', async () => {
    await b.open('/?fakePrinter=granted')
    await b.waitFor(() => window.__conn?.getState().status === 'ready')
    assert.deepEqual(await dialogs(), [])
    assert.match(await text('.conn'), /N1USB/)
  })

  await check('silent reconnect is single-flight: a double click on 重新连接并继续 and Esc while it runs change nothing; the job resumes', async () => {
    await b.evaluate(() => {
      let n = 0
      window.__fakes.at(-1).hook = (p, f) => { if (p.cmd === 0x03 && ++n === 2) f.drop() }
      window.__fakeSetup = f => { f.silent.add(0x1a) } // the RFID read times out: a 5.5 s reconnect window
    })
    await openPrint()
    await setCopies(3)
    await page.click('.pdlg footer .btn.primary')
    await waitText('.pdlg .presult', /打印中断/)
    const before = await b.evaluate(() => window.__fakes.length)
    const resume = () => b.evaluate(() => [...document.querySelectorAll('.pdlg footer .btn')].find(x => /重新连接并继续/.test(x.textContent)).click())
    await resume()
    await resume()
    await sleep(150)
    await resume()
    assert.match(await text('.pdlg .presult'), /正在重新连接/)
    assert.ok(await b.evaluate(() => [...document.querySelectorAll('.pdlg footer .btn')].every(x => x.disabled)), 'choices disabled')
    await shot('print-reconnecting')
    await page.keyboard.press('Escape')
    await sleep(200)
    await page.keyboard.press('Escape')
    await sleep(200)
    assert.deepEqual(await dialogs(), ['打印'], 'Esc does not close it while reconnecting')
    await waitText('.pdlg .presult', /打印完成 · 3 张/)
    assert.equal(await b.evaluate(() => window.__fakes.length), before + 1, 'one new transport for three clicks')
    assert.equal((await pages()).length, 2, 'labels 2 and 3 once')
    await b.evaluate(() => { delete window.__fakeSetup })
    await clickText('.pdlg footer .btn', /完成/)
    await closed()
  })

  await check('Ctrl+P opens the print dialog', async () => {
    await page.keyboard.down('Control')
    await page.keyboard.press('p')
    await page.keyboard.up('Control')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    await page.keyboard.press('Escape')
  })

  await check('1280 wide: the chip compacts to dot + N1', async () => {
    await page.setViewport({ width: 1279, height: 800, deviceScaleFactor: 2 })
    await frame()
    assert.equal(await b.evaluate(() => getComputedStyle(document.querySelector('.conn .cx')).display), 'none')
    await shot('chip-compact')
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
  })

  await check('no Web Serial / Bluetooth (UI spec 9.10): banner, disabled chip, 打印 shows the notice with the preview', async () => {
    await page.evaluateOnNewDocument(() => { delete Navigator.prototype.serial; delete Navigator.prototype.bluetooth })
    await b.open('/')
    await b.waitFor(() => window.__store)
    await frame()
    assert.match(await text('.banner'), /当前浏览器无法连接打印机/)
    assert.equal(await b.evaluate(() => document.querySelector('.conn').getAttribute('aria-disabled')), 'true')
    await page.click('.topbar .btn.primary')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    assert.match(await text('.pdlg .pright .alert'), /请使用电脑版 Chrome 或 Edge/)
    assert.deepEqual(await b.evaluate(() => [...document.querySelectorAll('.pdlg footer .btn')].map(x => x.textContent)), ['关闭'])
    await shot('unsupported')
  })

  await check('no page errors', async () => {
    assert.deepEqual(b.errors, [])
  })
  console.log(`screenshots: ${dir}`)
} finally {
  await b.close()
}
