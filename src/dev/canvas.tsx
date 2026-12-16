// Dev-only page script for /canvas.html (driven by tools/smoke-canvas.mjs). Not part of the app.
// Mounts <CanvasView/> under a strip of temporary add buttons and a text field (for the shortcut guard).
import { createRoot } from 'react-dom/client'
import { CanvasView, useView } from '../canvas/CanvasView'
import { labelSizeDots } from '../core/units'
import { newElement } from '../model/defaults'
import { useStore } from '../model/store'
import type { El } from '../model/types'

const TYPES: El['type'][] = ['text', 'time', 'serial', 'qr', 'barcode', 'image', 'shape']

function add(type: El['type']) {
  const { w, h } = labelSizeDots(useStore.getState().doc.label)
  useStore.getState().add(newElement(type, { x: w / 2, y: h / 2 }))
}

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'grid', gridTemplateRows: '40px minmax(0, 1fr)', gridTemplateColumns: 'minmax(0, 1fr)', height: '100vh' }}>
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '0 8px', borderBottom: '1px solid #E5E6EB' }}>
      <input id="field" placeholder="typing here must not trigger shortcuts" style={{ width: 240 }} />
      {TYPES.map((t) => <button key={t} onClick={() => add(t)}>{t}</button>)}
    </div>
    <CanvasView />
  </div>,
)

Object.assign(window, { __store: useStore, __view: useView, __newElement: newElement })
