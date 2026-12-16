import { describe, expect, it } from 'vitest'
import { fileProblem, parseTable, table } from './csv'

const bytes = (a: number[]) => Uint8Array.from(a).buffer
const utf8 = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

describe('parseTable', () => {
  it('UTF-8 CSV: a quoted comma (and newline) stays one cell', () => {
    const t = parseTable(utf8('品名,备注\n花椒,"a,b"\n八角,"两\n行"\n'))
    expect(t).toEqual({ columns: ['品名', '备注'], rows: [['花椒', 'a,b'], ['八角', '两\n行']], encoding: 'utf-8', header: true })
  })

  it('GBK bytes of "品名,数量" (no valid UTF-8) decode as GBK', () => {
    // 品 C6B7 名 C3FB , 数 CAFD 量 C1BF \n 花 BBA8 椒 BDB7 , 3
    const t = parseTable(bytes([0xc6, 0xb7, 0xc3, 0xfb, 0x2c, 0xca, 0xfd, 0xc1, 0xbf, 0x0a, 0xbb, 0xa8, 0xbd, 0xb7, 0x2c, 0x33]))
    expect(t.columns).toEqual(['品名', '数量'])
    expect(t.rows).toEqual([['花椒', '3']])
    expect(t.encoding).toBe('gbk')
  })

  it('BOM is stripped (bytes and string)', () => {
    expect(parseTable(bytes([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('名称,x\na,1')])).columns).toEqual(['名称', 'x'])
    expect(parseTable('﻿名称,x\na,1').columns).toEqual(['名称', 'x'])
  })

  it('ragged rows are padded with ""; an over-wide row adds 列N columns, trailing empty cells do not', () => {
    const t = parseTable('a,b,c\n1\n1,2,3,4\n5,6,,,\n')
    expect(t.columns).toEqual(['a', 'b', 'c', '列4'])
    expect(t.rows).toEqual([['1', '', '', ''], ['1', '2', '3', '4'], ['5', '6', '', '']])
  })

  it('blank lines and whitespace-only rows are dropped', () => {
    expect(parseTable('名称,数量\n\n花椒,1\n  ,  \n\r\n八角,2\n\n').rows).toEqual([['花椒', '1'], ['八角', '2']])
  })

  it('duplicate headers (not auto-detected, 第一行是表头 on) are deduped (名称, 名称_2, 名称_3); empty → 列N; braces dropped', () => {
    const h = { header: true }
    expect(parseTable('名称,名称,,名称,{x}\n1,2,3,4,5', h).columns).toEqual(['名称', '名称_2', '列3', '名称_3', 'x'])
    expect(parseTable('a,a,a_2\n1,2,3', h).columns).toEqual(['a', 'a_2', 'a_2_2'])
    expect(parseTable('品名,,数量\n花椒,x,1').columns).toEqual(['品名', '列2', '数量']) // one empty name still detects
  })

  it('Excel tab paste: tab-separated, commas stay in cells, quoted multi-line cell, trailing CRLF', () => {
    const t = parseTable('品名\t价格\t备注\r\n花椒\t1,000\t"一\n二"\r\n八角\t2\t\r\n')
    expect(t.columns).toEqual(['品名', '价格', '备注'])
    expect(t.rows).toEqual([['花椒', '1,000', '一\n二'], ['八角', '2', '']])
  })

  it('the delimiter comes from the first line: no delimiter there → one column, commas in cells stay', () => {
    expect(parseTable('地址\n北京市,朝阳区\n上海市')).toMatchObject({ columns: ['地址'], rows: [['北京市,朝阳区'], ['上海市']] })
    expect(parseTable('数量\n1,000\n2,500').rows).toEqual([['1,000'], ['2,500']])
    expect(parseTable('名称;数量\n花椒;1').columns).toEqual(['名称', '数量'])
  })

  it('a tab inside a quoted CSV cell does not make it TSV; quotes in the first line are skipped', () => {
    expect(parseTable('名称,备注\n花椒,"a\tb"')).toMatchObject({ columns: ['名称', '备注'], rows: [['花椒', 'a\tb']] })
    expect(parseTable('"品\t名",数量\n花椒,1').columns).toEqual(['品\t名', '数量'])
  })

  it('header-only → zero rows', () => {
    expect(parseTable('品名,数量\n')).toEqual({ columns: ['品名', '数量'], rows: [], encoding: 'utf-8', header: true })
  })

  it('header auto-detection (UI spec 9.8): first row non-numeric and unique', () => {
    expect(parseTable('0042,花椒\n0043,八角').header).toBe(false) // a number in row 1
    expect(parseTable('a,a\n1,2').header).toBe(false) // not unique
    const t = parseTable('2026-12-13,花椒\n2026-12-14,八角')
    expect(t).toMatchObject({ header: false, columns: ['列1', '列2'] })
    expect(t.rows).toHaveLength(2)
  })

  it('header override: { header: false } keeps row 1 as data, { header: true } forces it', () => {
    expect(parseTable('品名,数量\n花椒,1', { header: false })).toMatchObject({ columns: ['列1', '列2'], rows: [['品名', '数量'], ['花椒', '1']] })
    expect(parseTable('1,2\n3,4', { header: true })).toMatchObject({ columns: ['1', '2'], rows: [['3', '4']] })
  })

  it('empty input → no columns, no rows', () => {
    expect(parseTable('')).toMatchObject({ columns: [], rows: [] })
    expect(parseTable(' \n\n')).toMatchObject({ columns: [], rows: [] })
  })

  it('a 5 000-row paste parses fast', () => {
    const text = ['编号\t品名\t数量', ...Array.from({ length: 5000 }, (_, i) => `${i}\t花椒${i}\t${i % 7}`)].join('\n')
    const t0 = performance.now()
    const t = parseTable(text)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(t.rows).toHaveLength(5000)
    expect(t.rows[4999]).toEqual(['4999', '花椒4999', String(4999 % 7)])
  })
})

describe('table (the 第一行是表头 toggle re-reads cells)', () => {
  it('turning the header off and on round-trips', () => {
    const on = table([['品名', '数量'], ['花椒', '1']])
    const off = table([on.columns, ...on.rows], false)
    expect(off).toEqual({ columns: ['列1', '列2'], rows: [['品名', '数量'], ['花椒', '1']], header: false })
    expect(table(off.rows, true)).toEqual(on)
  })
})

describe('fileProblem (导入 CSV: text files only)', () => {
  it('accepts .csv / .tsv / .txt and text/*; xlsx and others get a message', () => {
    expect(fileProblem({ name: '调料.CSV', type: '' })).toBeUndefined()
    expect(fileProblem({ name: 'a.tsv', type: '' })).toBeUndefined()
    expect(fileProblem({ name: 'data', type: 'text/plain' })).toBeUndefined()
    expect(fileProblem({ name: '调料.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBe('暂不支持 xlsx，请另存为 CSV')
    expect(fileProblem({ name: 'a.xls', type: '' })).toBe('暂不支持 xlsx，请另存为 CSV')
    expect(fileProblem({ name: 'a.png', type: 'image/png' })).toBe('只能导入 CSV 文件')
  })
})
