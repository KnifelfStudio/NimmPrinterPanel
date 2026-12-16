import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { insertToken, LiveText } from './parts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('LiveText with tokens (field chips)', () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  afterEach(() => act(() => root.render(null)))

  it('inserts {列名} at the caret; nothing while an IME composition is open (no pinyin reaches the model)', () => {
    const onChange = vi.fn()
    act(() => root.render(<LiveText multiline tokens label="文本内容" value="品名：。" onChange={onChange} />))
    const ta = host.querySelector('textarea')!
    ta.setSelectionRange(3, 3)
    act(() => insertToken('品名'))
    expect(onChange).toHaveBeenLastCalledWith('品名：{品名}。')
    act(() => { ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
    onChange.mockClear()
    act(() => insertToken('编号'))
    expect(onChange).not.toHaveBeenCalled()
  })
})
