// npm run smoke:data [-- screenshot-dir]
// The 数据源 / batch flow (UI spec 5.3, 9.8) end to end in headless Chrome at 1440×900: paste a spreadsheet table,
// field chips, insert a token at the caret, step the preview row (canvas follows), 查看表格 drawer (per-row ⚠, cell
// edit + undo, untick), the print-dialog checklist, then a 3-row batch with a serial on the dev-only FAKE printer
// (`?fakePrinter=1`). Never opens a serial port and never prints on real hardware.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './browser.mjs'

const dir = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'niim-smoke-data'))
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
const texts = sel => b.evaluate(s => [...document.querySelectorAll(s)].map(e => e.textContent), sel)
const clickText = (sel, re) => b.evaluate((s, src) => {
  const el = [...document.querySelectorAll(s)].find(e => new RegExp(src).test(e.textContent))
  if (!el) throw new Error(`no ${s} matching ${src}`)
  el.click()
}, sel, re.source)
const data = () => b.evaluate(() => window.__store.getState().doc.data)
const el = id => b.evaluate(i => window.__store.getState().doc.elements.find(e => e.id === i), id)
const warnings = () => b.evaluate(() => window.__warnings().filter(w => w.elementId).map(w => `${w.elementId}:${w.code}`))
const canvasText = id => b.evaluate(i => window.__canvas.getObjects().find(o => o.id === i)?.text, id)
// A fingerprint of the label canvas's pixels: changes when what's drawn changes.
const canvasHash = () => b.evaluate(() => {
  const c = window.__canvas.lowerCanvasEl
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  let h = 0
  for (let i = 0; i < d.length; i += 4) h = (h * 31 + (d[i] < 128 ? i : 0)) >>> 0
  return h
})
// Pages the newest fake printer received: the bitmap packets (0x83–0x85) between each PageStart and PageEnd.
const pageBitmaps = () => b.evaluate(() => {
  const out = []
  let cur = null
  for (const p of window.__fakes.at(-1).log) {
    if (p.cmd === 0x03) cur = []
    else if (p.cmd === 0xe3 && cur) { out.push(cur.join('|')); cur = null }
    else if (cur && p.cmd >= 0x83 && p.cmd <= 0x85) cur.push(`${p.cmd}:${[...p.data].join(',')}`)
  }
  return out
})

const base = (id, x, y, w, h) => ({ id, x, y, w, h, angle: 0, flipX: false, flipY: false, locked: false })
const style = {
  font: 'PingFang SC', sizePt: 10, autoFit: false, bold: false, italic: false, underline: false, strike: false,
  vertical: false, color: 'black', align: 'left', valign: 'middle', letterMm: 0, lineMm: 0, wordWrap: true,
}
// Spreadsheet paste (TSV): row 2's 编号 has 11 digits, not a valid EAN-13.
const TSV = '品名\t编号\t备注\r\n花椒\t690123456789\t辣\r\n八角\t69012345678\t\r\n孜然\t690123456790\t香\r\n桂皮\t690123456791\t\r\n'

try {
  await b.open('/?fakePrinter=1')
  await b.evaluate(() => localStorage.clear())
  await b.open('/?fakePrinter=1')
  await b.waitFor(() => window.__store && window.__conn && window.__fakes && window.__canvas)
  // 50 mm long label (400 × 112 dots): a text, a serial A-001 and an EAN-13 bound to {编号}.
  await b.evaluate(style => {
    const base = (id, x, y, w, h) => ({ id, x, y, w, h, angle: 0, flipX: false, flipY: false, locked: false })
    const s = window.__store.getState()
    s.load({ ...s.doc, label: { ...s.doc.label, lengthMm: 50 }, elements: [
      { ...base('t', 12, 14, 150, 40), type: 'text', text: '品名：', style },
      { ...base('s', 12, 60, 100, 36), type: 'serial', start: 1, step: 1, digits: 3, prefix: 'A-', suffix: '', carryOver: true, continueAfterPrint: false, style },
      { ...base('b', 190, 16, 190, 70), type: 'barcode', symbology: 'ean13', text: '{编号}', module: 2, showText: true, textSizePt: 6 },
    ] })
  }, style)
  void base
  await frame()
  console.log('smoke:data 1440×900, fake printer')

  await check('数据源 tab, empty: 批量打印 copy, 粘贴表格 / 导入 CSV, the paste box', async () => {
    await page.click('#lt-data')
    await frame()
    assert.match(await text('#lp-data'), /批量打印导入表格，每一行打印一张标签。列可以插入到文本、二维码和条码中。/)
    assert.deepEqual((await texts('#lp-data .acts .btn')).map(s => s.trim()), ['粘贴表格', '导入 CSV'])
    assert.ok(await b.evaluate(() => !!document.querySelector('#lp-data .pastebox')))
    await shot('data-empty')
  })

  await check('导入 CSV: an .xlsx is refused with a toast; a GBK-encoded CSV file imports (then undone)', async () => {
    fs.writeFileSync(path.join(dir, 'bad.xlsx'), 'PK\x03\x04')
    // 品名,数量 / 花椒,3 in GBK
    fs.writeFileSync(path.join(dir, 'gbk.csv'), Buffer.from([0xc6, 0xb7, 0xc3, 0xfb, 0x2c, 0xca, 0xfd, 0xc1, 0xbf, 0x0a, 0xbb, 0xa8, 0xbd, 0xb7, 0x2c, 0x33]))
    const input = await page.$('#lp-data input[type=file]')
    await input.uploadFile(path.join(dir, 'bad.xlsx'))
    await b.waitFor(() => /暂不支持 xlsx，请另存为 CSV/.test(document.querySelector('.toast')?.textContent ?? ''))
    assert.equal(await data(), undefined)
    await input.uploadFile(path.join(dir, 'gbk.csv'))
    await b.waitFor(() => !!window.__store.getState().doc.data)
    assert.deepEqual(await data(), { name: 'gbk.csv', columns: ['品名', '数量'], rows: [['花椒', '3']], checked: [true], previewRow: 0, header: true })
    assert.match(await text('.toast'), /已导入 1 行 · 2 列（GBK 编码）/)
    await b.evaluate(() => window.__store.getState().undo())
    await frame()
    assert.equal(await data(), undefined)
  })

  await check('paste a tab table: 4 rows · 3 columns, 表头 detected, field chips, preview row 1; the barcode refits to it', async () => {
    await b.evaluate(tsv => {
      const dt = new DataTransfer()
      dt.setData('text/plain', tsv)
      document.querySelector('#lp-data .pastebox').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, TSV)
    await frame()
    const d = await data()
    assert.deepEqual(d.columns, ['品名', '编号', '备注'])
    assert.equal(d.rows.length, 4)
    assert.equal(d.header, true)
    assert.match(await text('.ds .help'), /4 行 · 3 列 · 已选 4 \/ 4 行/)
    assert.deepEqual(await texts('.ds .chip.token'), ['{品名}', '{编号}', '{备注}'])
    assert.equal(await b.evaluate(() => document.querySelector('.dsheader input').checked), true)
    assert.match(await text('.dsprev'), /第 1 \/ 4 行/)
    assert.deepEqual(await texts('.dskv dd'), ['花椒', '690123456789', '辣'])
    assert.match(await text('.rowpill'), /预览第 1 行/)
    assert.equal((await el('b')).w, 190) // EAN-13: 95 modules × 2
    assert.match(await text('.toast'), /已导入 4 行 · 3 列/)
  })

  await check('第一行是表头 off → 5 rows of 列1…; on again → back (one undo step each)', async () => {
    await page.click('.dsheader input')
    await frame()
    assert.deepEqual((await data()).columns, ['列1', '列2', '列3'])
    assert.equal((await data()).rows.length, 5)
    await page.click('.dsheader input')
    await frame()
    assert.deepEqual((await data()).columns, ['品名', '编号', '备注'])
    assert.equal((await data()).rows.length, 4)
  })

  await check('a field chip inserts {品名} at the caret of the open 内容 field; the canvas shows row 1', async () => {
    await b.evaluate(() => window.__store.getState().select(['t']))
    await frame()
    const ta = '.right textarea[aria-label=文本内容]'
    await page.click(ta)
    await b.evaluate(s => { const t = document.querySelector(s); t.setSelectionRange(t.value.length, t.value.length) }, ta)
    await clickText('.ds .chip.token', /^\{品名\}$/)
    await frame()
    assert.equal((await el('t')).text, '品名：{品名}')
    assert.equal(await b.evaluate(() => document.activeElement?.getAttribute('aria-label')), '文本内容')
    assert.equal(await canvasText('t'), '品名：花椒')
    assert.deepEqual(await texts('.right .chip.token'), ['{品名}', '{编号}', '{备注}'])
    assert.deepEqual(await warnings(), [], 'row 1: EAN valid, nothing empty')
    await shot('data-loaded')
  })

  await check('the canvas pill steps the preview row: text and pixels change; row 2\'s bad EAN shows as BC_INVALID', async () => {
    const before = await canvasHash()
    await page.click('.rowpill [aria-label=下一行]')
    await frame()
    assert.equal((await data()).previewRow, 1)
    assert.equal(await canvasText('t'), '品名：八角')
    assert.notEqual(await canvasHash(), before)
    assert.match(await text('.rowpill'), /第 2 行/)
    assert.match(await text('.dsprev'), /第 2 \/ 4 行/)
    assert.ok((await warnings()).includes('b:BC_INVALID'))
    assert.equal(await b.evaluate(() => window.__store.getState().canUndo && window.__store.getState().doc.data.previewRow), 1)
  })

  await check('查看表格: drawer with 4 rows, the preview row highlighted, ⚠ only on row 2 (EAN-13)', async () => {
    await clickText('.ds .btn', /查看表格/)
    await frame()
    assert.match(await text('.drawer header'), /数据表· 4 行 · 已勾选 4/)
    assert.equal(await b.evaluate(() => document.querySelectorAll('.dgrid tbody tr:not([aria-hidden])').length), 4)
    assert.equal(await b.evaluate(() => document.querySelector('.dgrid tr.on .ix').textContent), '2')
    const flags = await b.evaluate(() => [...document.querySelectorAll('.dgrid tbody tr:not([aria-hidden])')].map(r => r.querySelector('.rw')?.textContent ?? ''))
    assert.deepEqual(flags.map(Boolean), [false, true, false, false])
    assert.match(flags[1], /EAN-13 需要 12 或 13 位数字/)
    await shot('data-drawer')
  })

  await check('print dialog checklist: "第 2 行：…EAN-13…", 范围 全部 4 行, preview on row 2', async () => {
    await page.click('.conn')
    await b.waitFor(() => document.querySelector('dialog[open] .ccards'))
    await page.click('.ccard.last')
    await b.waitFor(() => window.__conn.getState().status === 'ready' && !document.querySelector('dialog[open]'))
    await page.click('.topbar .btn.primary')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    await frame()
    assert.match(await text('.pdlg .pwarns summary'), /1 个错误 · 1 个提示 · 1 行有问题/)
    assert.ok((await texts('.pdlg .pwarns li')).some(t => /^第 2 行：条码内容无效：EAN-13/.test(t)))
    assert.match(await text('.pdlg .radios'), /全部 4 行/)
    assert.match(await text('.pdlg .pager'), /第 2 \/ 4 张/)
    await shot('print-checklist')
    await b.evaluate(() => document.querySelector('dialog[open]').close())
    await b.waitFor(() => !document.querySelector('dialog[open]') && !window.__conn.getState().printOpen)
  })

  await check('edit row 2\'s 编号 in the drawer: one coalesced undo step; the ⚠ clears', async () => {
    const cell = '.dgrid [aria-label="第 2 行 编号"]'
    await page.click(cell)
    await b.evaluate(s => document.querySelector(s).select(), cell)
    await page.keyboard.type('690123456780')
    await frame()
    assert.equal((await data()).rows[1][1], '690123456780')
    assert.equal(await b.evaluate(() => document.querySelectorAll('.dgrid .rw').length), 0)
    assert.ok(!(await warnings()).includes('b:BC_INVALID'))
    await b.evaluate(() => window.__store.getState().undo())
    await frame()
    assert.equal((await data()).rows[1][1], '69012345678')
    await b.evaluate(() => window.__store.getState().redo())
    await frame()
    assert.equal((await data()).rows[1][1], '690123456780')
    assert.equal(await b.evaluate(s => document.querySelector(s).value, cell), '690123456780')
  })

  await check('a multi-line cell keeps its line breaks when edited; Tab into the next row previews it', async () => {
    await b.evaluate(() => {
      const s = window.__store.getState(), d = s.doc.data
      s.commit({ ...s.doc, data: { ...d, rows: d.rows.map((r, i) => (i === 2 ? [r[0], r[1], '香\n辣'] : r)) } })
    })
    await frame()
    const cell = '.dgrid textarea[aria-label="第 3 行 备注"]'
    await page.focus(cell)
    await b.evaluate(s => { const t = document.querySelector(s); t.setSelectionRange(t.value.length, t.value.length) }, cell)
    await page.keyboard.type('!')
    assert.equal((await data()).rows[2][2], '香\n辣!')
    assert.equal((await data()).previewRow, 2, 'focusing a cell previews its row')
    await page.keyboard.press('Tab') // → row 4's checkbox
    assert.equal((await data()).previewRow, 3)
  })

  await check('untick row 4: 已勾选 3, the panel says 已选 3 / 4 行', async () => {
    await page.click('.dgrid input[aria-label="打印第 4 行"]')
    await frame()
    assert.deepEqual((await data()).checked, [true, true, true, false])
    assert.match(await text('.drawer header'), /已勾选 3/)
    assert.match(await text('.ds .help'), /已选 3 \/ 4 行/)
    assert.match(await text('.rowpill'), /第 4 行不打印/) // clicking the row previewed it
    await b.evaluate(() => window.__store.getState().setPreviewRow(0))
    await page.keyboard.press('Escape')
    await frame()
    assert.equal(await b.evaluate(() => !!document.querySelector('.drawer')), false, 'Esc closes the drawer')
  })

  await check('a field chip dropped on the canvas adds a text element bound to it', async () => {
    const n = (await b.evaluate(() => window.__store.getState().doc.elements.length))
    await b.evaluate(() => {
      const host = window.__canvas.upperCanvasEl.closest('[role=application]')
      const r = host.getBoundingClientRect()
      const dt = new DataTransfer()
      dt.setData('application/x-n1-field', '备注')
      host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }))
    })
    await frame()
    const els = await b.evaluate(() => window.__store.getState().doc.elements)
    assert.equal(els.length, n + 1)
    assert.equal(els.at(-1).text, '{备注}')
    await b.evaluate(() => window.__store.getState().undo())
    await frame()
  })

  await check('print the batch on the FAKE printer: 范围 已勾选 3 行, 3 pages, all different (rows and serial)', async () => {
    await page.click('.topbar .btn.primary')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    await frame()
    assert.equal(await b.evaluate(() => [...document.querySelectorAll('.pdlg .radios input')].findIndex(r => r.checked)), 1, '已勾选 by default')
    assert.match(await text('.pdlg .radios'), /已勾选 3 行/)
    assert.match(await text('.pdlg .ptotal'), /共 3 张（3 行 × 1 份）/)
    assert.equal((await text('.pdlg footer .btn.primary')).trim(), '开始打印 3 张')
    await shot('print-batch')
    await page.click('.pdlg footer .btn.primary')
    await b.waitFor(() => /打印完成/.test(document.querySelector('.pdlg .presult')?.textContent ?? ''))
    const pages = await pageBitmaps()
    assert.equal(pages.length, 3)
    assert.equal(new Set(pages).size, 3, 'three distinct pages')
    await b.evaluate(() => document.querySelector('dialog[open]')?.close())
  })

  await check('移除 clears the data source (empty state again); the toast\'s 撤销 brings it back', async () => {
    await clickText('.ds .btn', /^移除$/)
    await frame()
    assert.equal(await data(), undefined)
    assert.match(await text('#lp-data'), /批量打印/)
    assert.equal(await b.evaluate(() => !!document.querySelector('.rowpill')), false)
    assert.equal(await canvasText('t'), '品名：{品名}')
    await clickText('.toast button', /撤销/)
    await frame()
    assert.equal((await data()).rows.length, 4)
  })

  await check('a 3 000-row QR batch: the print dialog opens promptly and says 仅检查前 N 行 (per-row lint is time-boxed)', async () => {
    await b.evaluate(() => {
      const s = window.__store.getState()
      const rows = Array.from({ length: 3000 }, (_, i) => [`花椒${i}`, String(690123456789 + i), ''])
      const q = { id: 'q', x: 190, y: 16, w: 88, h: 88, angle: 0, flipX: false, flipY: false, locked: false, type: 'qr', text: 'https://example.com/item/{编号}', ecc: 'L', module: 'auto', quiet: 2 }
      s.commit({ ...s.doc, elements: [...s.doc.elements.filter(e => e.id !== 'b'), q],
        data: { ...s.doc.data, rows, checked: rows.map(() => true), previewRow: 0 } })
    })
    await frame()
    const t0 = Date.now()
    await page.click('.topbar .btn.primary')
    await b.waitFor(() => document.querySelector('dialog[open].pdlg'))
    const ms = Date.now() - t0
    const summary = await text('.pdlg .pwarns summary')
    const n = +summary.match(/仅检查前 (\d+) 行/)[1]
    assert.ok(n > 0 && n < 3000, summary)
    assert.ok(ms < 3000, `dialog took ${ms} ms`)
    assert.match(await text('.pdlg footer .btn.primary'), /3000 张/)
    console.log(`        (opened in ${ms} ms, checked ${n} rows)`)
    await b.evaluate(() => document.querySelector('dialog[open]')?.close())
  })

  assert.deepEqual(b.errors, [])
  console.log(`screenshots: ${dir}`)
} finally {
  await b.close()
}
