import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BORDERS } from '../../core/borders'
import { newDoc, newElement } from '../../model/defaults'
import { useStore } from '../../model/store'
import type { El } from '../../model/types'
import { ShapeStyle } from './ShapePanel'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
type ShapeEl = Extract<El, { type: 'shape' }>

const host = document.body.appendChild(document.createElement('div'))
const root = createRoot(host)
const el = () => useStore.getState().doc.elements[0] as ShapeEl
const show = () => act(() => root.render(<ShapeStyle el={el()} />))
const radio = (group: string, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>(`[aria-label="${group}"] [role=radio]`)].find((b) => b.textContent === name)!
const labels = () => [...host.querySelectorAll('.rl')].map((r) => r.textContent)

beforeEach(() => {
  const shape = { ...newElement('shape', { x: 60, y: 40 }), shape: 'round' } as ShapeEl
  useStore.getState().load({ ...newDoc(), elements: [shape] })
})
afterEach(() => act(() => root.render(null)))

describe('形状 · 样式: 边框样式', () => {
  it('picks a style from a family tab; the pattern hides 线型 / 填充 / 圆角, 普通 brings them back', () => {
    show()
    expect(labels()).toEqual(['形状', '线宽', '边框', '线型', '填充', '圆角'])
    expect(radio('边框样式', '普通').getAttribute('aria-checked')).toBe('true')
    act(() => radio('边框类别', '蕾丝').click())
    const lace = BORDERS.filter((b) => b.family === 'lace')
    expect(host.querySelectorAll('[aria-label="边框样式"] [role=radio]')).toHaveLength(lace.length)
    act(() => radio('边框样式', '扇贝').click())
    expect(el().border).toBe('scallop')
    show()
    expect(labels()).toEqual(['形状', '线宽', '边框'])
    expect(radio('边框样式', '扇贝').getAttribute('aria-checked')).toBe('true')
    act(() => radio('边框类别', '线条').click())
    act(() => radio('边框样式', '普通').click())
    expect(el().border).toBe('none')
  })

  it('one undo step per pick', () => {
    show()
    act(() => radio('边框类别', '花边').click())
    act(() => radio('边框样式', '爱心').click())
    expect(el().border).toBe('hearts')
    act(() => useStore.getState().undo())
    expect(el().border).toBe('none')
  })

  it('no picker for 椭圆 / 直线', () => {
    act(() => useStore.getState().updateMany([el().id], () => ({ shape: 'ellipse' })))
    show()
    expect(labels()).not.toContain('边框')
  })
})
