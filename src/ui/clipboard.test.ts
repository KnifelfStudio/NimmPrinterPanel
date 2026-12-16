import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newDoc } from '../model/defaults'
import { useStore } from '../model/store'
import { addTile } from './actions'
import { copySelection, startClipboard } from './clipboard'

const s = () => useStore.getState()
let stop: () => void
let area: HTMLTextAreaElement
let canvas: HTMLElement

beforeEach(() => {
  s().load(newDoc())
  addTile('text')
  document.body.innerHTML = '<textarea></textarea><div class="viewport"><div tabindex="0"></div></div><p tabindex="0"></p>'
  area = document.querySelector('textarea')!
  canvas = document.querySelector('.viewport div')!
  stop = startClipboard()
  // Chrome keeps reporting the selection of a textarea that lost focus, and aims copy events at it.
  vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => '文本' } as Selection)
})
afterEach(() => { stop(); vi.restoreAllMocks(); document.body.innerHTML = '' })

const fire = (type: 'copy' | 'cut', target: Element) => {
  const data = new Map<string, string>()
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    clipboardData: { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', files: [] },
  })
  target.dispatchEvent(e)
  return { handled: e.defaultPrevented, data }
}

describe('copy and cut', () => {
  it('with the canvas focused, copy the elements even if a textarea selection is still around', () => {
    canvas.focus()
    const r = fire('copy', area)
    expect(r.handled).toBe(true)
    expect(r.data.has('application/x-n1label+json')).toBe(true)
  })

  it('in a focused field, and for text selected elsewhere on the page, stay the browser\'s', () => {
    area.focus()
    expect(fire('copy', area).handled).toBe(false)
    area.blur()
    expect(fire('copy', document.body).handled).toBe(false)
  })

  it('from the context menu are ours wherever the browser aims the event', () => {
    document.execCommand = vi.fn((name: string) => fire(name as 'cut', area).handled)
    expect(copySelection(true)).toBe(true)
    expect(s().doc.elements).toEqual([])
  })
})

describe('paste', () => {
  it('leaves an event another handler already took (the data source\'s paste box) alone', () => {
    const e = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { getData: (k: string) => (k === 'text/plain' ? '品名\t编号' : ''), files: [] },
    })
    area.addEventListener('paste', (x) => x.preventDefault())
    canvas.focus()
    area.dispatchEvent(e)
    expect(s().doc.elements).toHaveLength(1)
  })
})
