import { createRoot } from 'react-dom/client'
import App from './App'
import { useView } from './canvas/CanvasView'
import { useStore } from './model/store'
import './ui/tokens.css'
import './ui/app.css'
import { loadUserFonts, resetFontCache } from './storage/fonts'
import { setFakePrinter, startAutoReconnect, useConn } from './ui/connection'
import { claimDraft, restore, startAutosave } from './ui/docs'
import { warningsOf } from './ui/useWarnings'

let ready = Promise.resolve()
// Dev only: the tools/smoke-*.mjs scripts drive the store and view and read the warnings directly.
if (import.meta.env.DEV) {
  Object.assign(window, { __store: useStore, __view: useView, __warnings: () => warningsOf(useStore.getState().doc), __conn: useConn })
  // `?fakePrinter=1`: a byte-accurate fake N1 instead of Web Serial (no hardware); `=granted` also lets the silent
  // reconnect on load find it. Each connect gets a new one (transports are single-use): window.__fakes lists them,
  // and window.__fakeSetup(f), if set, configures each before use.
  const mode = new URLSearchParams(location.search).get('fakePrinter')
  if (mode) {
    ready = import('./printer/fake').then(({ FakeN1 }) => {
      const w = window as unknown as { __fakes: InstanceType<typeof FakeN1>[]; __fakeSetup?: (f: InstanceType<typeof FakeN1>) => void }
      w.__fakes = []
      setFakePrinter(() => {
        const f = new FakeN1()
        f.printPolls = 3 // ≈1 s per label at the client's 300 ms poll, like the real N1
        w.__fakeSetup?.(f)
        w.__fakes.push(f)
        return f
      }, mode === 'granted')
    })
  }
}
void ready.then(startAutoReconnect)

// A face finishing to load (the bundled pixel font, a system one) changes measurements and warnings.
document.fonts.addEventListener('loadingdone', resetFontCache)
// The draft and the uploaded fonts first (both fail soft), so the app opens on the last label.
void Promise.all([claimDraft().then(restore), loadUserFonts().catch(() => {})]).then(() => {
  startAutosave()
  createRoot(document.getElementById('root')!).render(<App />)
})
