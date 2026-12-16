// Edge cases found in review: what the panels and popovers do.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import { useStore } from '../model/store'
import type { El } from '../model/types'
import { useConn } from './connection'
import { ConnectDialog } from './ConnectionChip'
import { Slider } from './controls/Slider'
import { DataDrawer, useDrawer } from './LeftPanel/DataSource'
import { insertToken, LiveText } from './RightPanel/parts'
import { SerialContent } from './RightPanel/SerialPanel'
import { TextStyleTab } from './RightPanel/TextPanel'
import { TimeContent } from './RightPanel/TimePanel'
import { StatusBar } from './StatusBar'
import { StockPicker } from './StockPicker'
import { toast, Toast } from './Toast'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
HTMLDialogElement.prototype.close ??= function () { this.open = false }

const host = document.body.appendChild(document.createElement('div'))
const root = createRoot(host)
const render = (ui: React.ReactNode) => act(() => root.render(ui))
const s = () => useStore.getState()
const $ = <T extends Element = HTMLElement>(q: string) => host.querySelector<T & HTMLElement>(q)!
const click = (el: HTMLElement) => act(() => el.click())
// React reads the value through the native setter, so plain assignment would be ignored.
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const c = { x: 60, y: 40 }

beforeEach(() => s().load(newDoc()))
afterEach(() => render(null))

describe('toasts', () => {
  it('an 撤销 on offer is not pushed away by the next message', () => {
    vi.useFakeTimers()
    render(<Toast />)
    const undo = vi.fn()
    act(() => toast('已删除甲', { label: '撤销', run: undo, keep: true }))
    act(() => toast('已删除乙', { label: '撤销', run: () => {}, keep: true }))
    act(() => toast('已保存'))
    act(() => toast('已导出'))
    expect(host.textContent).toContain('已删除甲')
    expect(host.textContent).toContain('已删除乙')
    expect(host.textContent).not.toContain('已保存')
    expect(host.textContent).toContain('已导出')
    click([...host.querySelectorAll('button')].at(-1)!) // the oldest is last in the DOM
    expect(undo).toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(6000) })
    expect(host.textContent).toBe('')
    vi.useRealTimers()
  })
})

describe('toasts that do give way', () => {
  it('a later offer replaces an ordinary 撤销 (清空 twice is one toast)', () => {
    render(<Toast />)
    act(() => toast('已清空画布', { label: '撤销', run: () => {} }))
    act(() => toast('已清空画布', { label: '撤销', run: () => {} }))
    expect(host.querySelectorAll('.toast')).toHaveLength(1)
  })
})

describe('field chips and sliders', () => {
  it('a chip clicked mid-composition is inserted once the composition ends', () => {
    const onChange = vi.fn()
    render(<LiveText multiline tokens label="文本内容" value="品名" onChange={onChange} />)
    const ta = $<HTMLTextAreaElement>('textarea')
    act(() => { ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
    act(() => insertToken('编号'))
    expect(onChange).not.toHaveBeenCalled()
    ta.value = '品名号'
    ta.setSelectionRange(3, 3)
    act(() => { ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })) })
    expect(onChange).toHaveBeenLastCalledWith('品名号{编号}')
  })

  it('a slider removed mid-drag still commits what it shows', () => {
    const onChange = vi.fn()
    render(<Slider label="阈值" min={0} max={10} step={1} value={3} onChange={onChange} />)
    type($<HTMLInputElement>('input'), '7')
    render(null)
    expect(onChange).toHaveBeenLastCalledWith(7, true)
  })
})

describe('panels', () => {
  function Panel({ of: View }: { of: (p: { el: never }) => React.ReactNode }) {
    const el = useStore((st) => st.doc.elements[0])
    return <View el={el as never} />
  }
  for (const [kind, View] of [['serial', SerialContent], ['time', TimeContent]] as const) {
    it(`${kind}: typing 前缀 then 后缀 makes two undo steps`, () => {
      s().add(newElement(kind, c))
      render(<Panel of={View as never} />)
      type($<HTMLInputElement>('[aria-label=前缀]'), 'A')
      type($<HTMLInputElement>('[aria-label=后缀]'), 'B')
      act(() => s().undo())
      expect(s().doc.elements[0]).toMatchObject({ prefix: 'A', suffix: '' })
    })
  }

  it('the 实际字号 under 自动缩小 is measured with the previewed row, not the {列名} itself', () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      const ctx = { font: '', measureText: () => ({ width: parseFloat(/([\d.]+)px/.exec(ctx.font)![1]) / 2 }) }
      return ctx as never
    } as never)
    const el = newElement('text', c) as Extract<El, { type: 'text' }>
    s().load({
      ...newDoc(), elements: [{ ...el, text: '{a}', style: { ...el.style, autoFit: true } }],
      data: { name: 'd', columns: ['a'], rows: [['abcdefghijklmnopqrstuvwx']], checked: [true], previewRow: 0 },
    })
    render(<TextStyleTab els={s().doc.elements as never} />)
    expect(host.textContent).toContain('实际')
    spy.mockRestore()
  })

  it('the open table re-checks its rows when a bound element changes', () => {
    const el = newElement('barcode', c)
    s().load({
      ...newDoc(), elements: [{ ...el, text: '{a}', symbology: 'ean13' } as El],
      data: { name: 'd', columns: ['a'], rows: [['ABC']], checked: [true], previewRow: 0 },
    })
    useDrawer.setState({ open: true })
    render(<DataDrawer />)
    expect($('td.wcol').textContent).toContain('EAN-13')
    act(() => s().update(el.id, { symbology: 'code128' } as Partial<El>))
    expect($('td.wcol').textContent).not.toContain('EAN-13')
    useDrawer.setState({ open: false })
  })
})

describe('accessibility (UI spec 14)', () => {
  it('announces the selection politely', () => {
    const el = newElement('text', c) as Extract<El, { type: 'text' }>
    render(<StatusBar />)
    const live = () => $('[aria-live=polite]').textContent
    expect(live()).toBe('')
    act(() => s().add({ ...el, text: '花椒', x: 100, y: 12 }))
    expect(live()).toBe('已选中 文本 “花椒”，X 12.5 Y 1.5 毫米')
    act(() => s().add(newElement('shape', c), newElement('shape', c)))
    expect(live()).toMatch(/^已选中 2 个元素，X /)
  })

  it('a popover takes focus when it opens and gives it back when it closes', () => {
    render(<StockPicker />)
    const trigger = $('button.stock')
    click(trigger)
    expect(document.activeElement?.closest('[role=dialog]')).not.toBeNull()
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.activeElement).toBe(trigger)
  })
})

describe('connect dialog', () => {
  it('offers no second kind while a connect is already running', () => {
    Object.defineProperty(navigator, 'serial', { value: {}, configurable: true })
    Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
    const cards = () => [...host.querySelectorAll<HTMLButtonElement>('.ccard')].map((b) => b.disabled)
    useConn.setState({ status: 'idle', connectOpen: { settle: () => {} } })
    render(<ConnectDialog />)
    expect(cards()).toEqual([false, false])
    act(() => useConn.setState({ status: 'connecting' }))
    expect(cards()).toEqual([true, true])
    useConn.setState({ status: 'idle', connectOpen: undefined })
  })
})
