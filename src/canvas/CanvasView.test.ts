import { afterEach, describe, expect, it } from 'vitest'
import { ignoreShortcut } from './CanvasView'

// Dispatches a keydown on `on` and returns what the shortcut guard says about it.
const check = (on: EventTarget, init: KeyboardEventInit & { keyCode?: number } = {}, prevent = false) => {
  let r: boolean | undefined
  const ev = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true, ...init })
  if (init.keyCode !== undefined) Object.defineProperty(ev, 'keyCode', { value: init.keyCode })
  if (prevent) on.addEventListener('keydown', (e) => e.preventDefault(), { once: true })
  window.addEventListener('keydown', (e) => { r = ignoreShortcut(e) }, { once: true })
  on.dispatchEvent(ev)
  return r
}

afterEach(() => document.body.replaceChildren())

describe('ignoreShortcut (UI spec 11)', () => {
  it('lets a plain key on the page through', () => {
    expect(check(document.body)).toBe(false)
    const b = document.body.appendChild(document.createElement('button'))
    expect(check(b)).toBe(false)
  })
  it('ignores keys typed into inputs, textareas and selects', () => {
    for (const tag of ['input', 'textarea', 'select']) expect(check(document.body.appendChild(document.createElement(tag))), tag).toBe(true)
  })
  it('ignores IME composition: isComposing, or keyCode 229 on the first keydown', () => {
    expect(check(document.body, { isComposing: true })).toBe(true)
    expect(check(document.body, { keyCode: 229 })).toBe(true)
  })
  it('ignores everything while a dialog or popover is open', () => {
    const d = document.body.appendChild(document.createElement('dialog'))
    expect(check(document.body)).toBe(false) // closed <dialog> in the DOM
    d.setAttribute('open', '')
    expect(check(document.body)).toBe(true)
    d.remove()
    const pop = document.body.appendChild(document.createElement('div'))
    pop.setAttribute('role', 'dialog')
    expect(check(document.body)).toBe(true)
  })
  it('ignores keys a control already handled (arrow keys in a tab list)', () => {
    const tab = document.body.appendChild(document.createElement('button'))
    expect(check(tab, { key: 'ArrowRight' }, true)).toBe(true)
  })
})
