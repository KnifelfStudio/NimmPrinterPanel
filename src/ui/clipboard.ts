// Copy, cut and paste of elements, images and text (UI spec 16.5), on the browser's own events.
import { parseClipboard, writeClipboard } from '../canvas/clipboard'
import { mmToDots } from '../core/units'
import { useStore } from '../model/store'
import type { El } from '../model/types'
import { addTile } from './actions'
import { addImage } from './images'

/** The last elements copied: what the context menu's 粘贴 pastes (a page can't read the clipboard on a click). */
let memory: El[] = []
export const canPaste = () => memory.length > 0

// Copies go 1 mm down-right of their source, selected.
function insert(els: El[]) {
  const d = mmToDots(1)
  useStore.getState().add(...els.map((e) => ({ ...structuredClone(e), id: crypto.randomUUID(), x: e.x + d, y: e.y + d })))
}

export const selected = () => {
  const { doc, selectedIds } = useStore.getState()
  return doc.elements.filter((e) => selectedIds.includes(e.id))
}
let fromMenu = false
/** The context menu's 复制 / 剪切 go through the browser's own copy/cut event, so the system clipboard gets them. */
export function copySelection(cut = false) {
  fromMenu = true
  try {
    return document.execCommand(cut ? 'cut' : 'copy')
  } finally {
    fromMenu = false
  }
}
export const pasteMemory = () => insert(memory)

// The browser's own copy and paste belong to focused fields, dialogs and popovers. Judged by focus, not by the
// event's target: Chrome aims these at a textarea's old selection even after the focus has moved to the canvas.
const native = () => {
  const f = document.activeElement
  return (f instanceof HTMLElement && (f.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)))
    || document.querySelector('dialog[open], [role=dialog]') !== null
}
// Text selected elsewhere on the page (a warning, a field value) is what ⌘C means, unless the canvas has focus.
const textSelected = () => !document.activeElement?.closest('.viewport') && !!window.getSelection()?.toString()

export function startClipboard() {
  const copy = (e: ClipboardEvent) => {
    const els = selected()
    if (!els.length || !e.clipboardData || (!fromMenu && (native() || textSelected()))) return
    e.preventDefault()
    writeClipboard(e.clipboardData, els)
    memory = structuredClone(els)
    if (e.type === 'cut') useStore.getState().remove(els.map((x) => x.id))
  }
  const paste = (e: ClipboardEvent) => {
    if (e.defaultPrevented || native()) return
    const { els, image, text } = parseClipboard(e)
    if (!els && !image && !text) return
    e.preventDefault()
    if (els) insert(els)
    else if (image) void addImage(image)
    else addTile('text', undefined, text)
  }
  document.addEventListener('copy', copy)
  document.addEventListener('cut', copy)
  document.addEventListener('paste', paste)
  return () => {
    document.removeEventListener('copy', copy)
    document.removeEventListener('cut', copy)
    document.removeEventListener('paste', paste)
  }
}
