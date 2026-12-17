// The document's life (UI spec 4 b, 5.2, 9.9): what it is saved as, whether it differs from that, opening, the
// library actions and the autosaved draft. The label itself stays in model/store.
import { create } from 'zustand'
import { renderBitmap } from '../canvas/render'
import { rowRecord } from '../core/resolve'
import { newDoc } from '../model/defaults'
import { fingerprint, parseDoc } from '../model/parse'
import { useStore } from '../model/store'
import type { Doc } from '../model/types'
import { clearAll, loadDraft, saveDraft, saveRejectedDraft, type DraftRecord } from '../storage/db'
import {
  deleteTemplate, getTemplate, importTemplate, loadTemplate, purgeDeleted, purgeImages, restoreTemplate, saveTemplate,
} from '../storage/templates'
import { toast } from './Toast'

export type Saved = NonNullable<DraftRecord['saved']>

/**
 * `saved`: the library template the document is compared with. `popover`: the 保存为模板 popover (or 另存为).
 * `pending`: an action held by the 未保存 dialog. `library`: bumped whenever the templates change.
 * `secondary`: another tab holds the draft, so this one doesn't write it.
 */
export const useSession = create<{
  saved?: Saved; popover?: 'save' | 'saveAs'; pending?: () => void; library: number; secondary: boolean
}>(() => ({ library: 0, secondary: false }))

const st = () => useStore.getState()
const changed = () => useSession.setState((s) => ({ library: s.library + 1 }))
const print = (doc: Doc, withData = true) => fingerprint(doc, { data: withData, id: false })

/** Differs from its saved template; never saved: has something worth keeping. */
export const isDirty = (doc: Doc, saved?: Saved) =>
  saved ? print(doc, saved.withData) !== saved.snapshot : doc.elements.length > 0 || !!doc.data

/** The first text element's first line, else the name it already has. */
export const suggestName = (doc: Doc) => {
  const text = doc.elements.find((e) => e.type === 'text')
  return (text?.text.split('\n')[0].trim().slice(0, 40)) || (doc.name === newDoc().name ? '' : doc.name)
}

/** The template's picture: the real 1-bit render, black on nothing. '' where it can't be drawn (tests). */
export async function thumbnail(doc: Doc): Promise<string> {
  try {
    const b = await renderBitmap(doc, { row: rowRecord(doc, doc.data?.previewRow), now: new Date() })
    const c = Object.assign(document.createElement('canvas'), { width: b.w, height: b.h })
    const ctx = c.getContext('2d')!
    const img = ctx.createImageData(b.w, b.h)
    for (let i = 0; i < b.data.length; i++) if (b.data[i]) img.data.set([0x11, 0x11, 0x11, 255], i * 4)
    ctx.putImageData(img, 0, 0)
    return c.toDataURL()
  } catch {
    return ''
  }
}

async function write(id: string, name: string, withData: boolean) {
  const from = st().doc.id
  const doc: Doc = { ...st().doc, id, name, updatedAt: Date.now() }
  await saveTemplate(doc, await thumbnail(withData ? doc : { ...doc, data: undefined }), withData)
  // Another document may have been opened meanwhile: it must not take over this template's id.
  if (st().doc.id === from) {
    st().relabel({ id, name })
    useSession.setState({ saved: { id, snapshot: print(doc, withData), withData } })
  }
  changed()
  // Ask the browser not to evict the library (UI spec 2).
  void navigator.storage?.persist?.().catch(() => {})
}

// After a save: close the popover and carry on with whatever the 未保存 dialog held.
function after() {
  const { pending } = useSession.getState()
  useSession.setState({ popover: undefined, pending: undefined })
  pending?.()
}

const report = (e: unknown) => toast(`保存失败：${e instanceof Error ? e.message : String(e)}`)

/** Saves over the template it came from, silently. */
export async function save(): Promise<void> {
  const { saved } = useSession.getState()
  if (!saved) return void useSession.setState({ popover: 'save' })
  try {
    await write(saved.id, st().doc.name, saved.withData)
    toast('已保存')
    after()
  } catch (e) {
    report(e)
  }
}

/** The popover's 保存: the first save keeps the document's id; 另存为 makes a new template. */
export async function saveAs(name: string, withData: boolean): Promise<void> {
  const { saved } = useSession.getState()
  try {
    await write(saved ? crypto.randomUUID() : st().doc.id, name.trim() || '未命名标签', withData)
    toast('已保存')
    after()
  } catch (e) {
    report(e)
  }
}

/** Ctrl+S / 保存. */
export function requestSave() {
  const { saved } = useSession.getState()
  if (!saved) useSession.setState({ popover: 'save' })
  else if (isDirty(st().doc, saved)) void save()
}
export const requestSaveAs = () => useSession.setState({ popover: 'saveAs' })

/** Runs `action`, which replaces the document; with unsaved changes the 未保存 dialog holds it first. */
export function guard(action: () => void) {
  if (isDirty(st().doc, useSession.getState().saved)) useSession.setState({ pending: action })
  else action()
}

function show(doc: Doc, saved?: Saved) {
  st().load(doc)
  useSession.setState({ saved, popover: undefined, pending: undefined })
}

/** 新建空白标签: keeps the loaded stock. */
export function newLabel() {
  const fresh = newDoc()
  show({ ...fresh, label: { ...st().doc.label, mirror: false, density: fresh.label.density } })
}

export async function openTemplate(id: string) {
  const { saved } = useSession.getState()
  if (saved?.id === id && !isDirty(st().doc, saved)) return // already open: reloading would drop the undo history
  try {
    const rec = await getTemplate(id)
    const doc = await loadTemplate(id)
    const withData = rec?.withData ?? true
    show(doc, { id, snapshot: print(doc, withData), withData })
  } catch (e) {
    toast(`打不开这个模板：${e instanceof Error ? e.message : String(e)}`)
  }
}

/** 从文件导入: opens the file's template as a new, unsaved label. */
export async function openFile(file: File) {
  try {
    const doc = await importTemplate(await file.text())
    const { loadUserFonts } = await import('../storage/fonts')
    await loadUserFonts()
    // A new id: saving it must not overwrite a library template it happens to share one with.
    show({ ...doc, id: crypto.randomUUID() })
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e))
  }
}

/** 重命名 the current label, and its template if it has one. */
export async function rename(name: string) {
  const { saved } = useSession.getState()
  if (!name.trim()) return
  if (saved) await renameTemplate(saved.id, name)
  else st().relabel({ name: name.trim() })
}

export async function renameTemplate(id: string, name: string) {
  const rec = await getTemplate(id)
  if (!rec || !name.trim()) return
  const next = name.trim()
  await saveTemplate({ ...rec.doc, name: next }, rec.thumb, rec.withData ?? true)
  const { saved } = useSession.getState()
  if (saved?.id === id) {
    st().relabel({ name: next })
    useSession.setState({ saved: { ...saved, snapshot: JSON.stringify({ ...JSON.parse(saved.snapshot), name: next }) } })
  }
  changed()
}

/**
 * Writes what printing changed (打印后接着编号, 浓度, 镜像) into the template too (UI spec 7.4, 9.7), so it isn't
 * lost with a 不保存. Only `patch` goes in: other unsaved edits stay unsaved.
 */
export async function keepInTemplate(patch: (doc: Doc) => Doc) {
  const { saved } = useSession.getState()
  if (!saved) return
  try {
    const rec = await getTemplate(saved.id)
    if (!rec) return
    const next = patch(rec.doc)
    if (fingerprint(next) === fingerprint(rec.doc)) return
    const doc = { ...next, updatedAt: Date.now() }
    await saveTemplate(doc, await thumbnail(doc), rec.withData ?? true)
    if (useSession.getState().saved === saved) useSession.setState({ saved: { ...saved, snapshot: print(doc, saved.withData) } })
    changed()
  } catch (e) {
    report(e)
  }
}

export async function duplicateTemplate(id: string) {
  const rec = await getTemplate(id)
  if (!rec) return
  const copy = { ...rec.doc, id: crypto.randomUUID(), name: `${rec.name} 副本`, updatedAt: Date.now() }
  await saveTemplate(copy, rec.thumb, rec.withData ?? true)
  changed()
}

/** 删除: soft, with 撤销. Deleting the open one leaves the canvas as an unsaved label. */
export async function removeTemplate(id: string) {
  const { saved } = useSession.getState()
  await deleteTemplate(id)
  const open = saved?.id === id
  if (open) useSession.setState({ saved: undefined })
  changed()
  toast('已删除', {
    label: '撤销',
    keep: true,
    run: () => void restoreTemplate(id).then(() => {
      if (open && !useSession.getState().saved && st().doc.id === id) useSession.setState({ saved })
      changed()
    }),
  })
}

// ---- the draft ----

let timer: ReturnType<typeof setTimeout> | undefined
let wiped = false

/** 清除全部数据: templates, images, fonts, draft and settings; the page then starts over. */
export async function wipeAll() {
  wiped = true // nothing may write the draft back on the way out
  clearTimeout(timer)
  try {
    await clearAll()
  } catch (e) {
    wiped = false
    toast(`清除失败：${e instanceof Error ? e.message : String(e)}`)
    autosave()
    return
  }
  for (const k of Object.keys(localStorage)) if (k.startsWith('n1.')) localStorage.removeItem(k)
  location.reload()
}

export async function flushDraft() {
  clearTimeout(timer)
  timer = undefined
  if (wiped || useSession.getState().secondary) return
  await saveDraft({ doc: st().doc, saved: useSession.getState().saved })
}

let failing = false // one toast per run of failures, not one per keystroke
const autosave = () => void flushDraft().then(() => { failing = false }, () => {
  if (!failing) toast('草稿没能自动保存（可能是存储空间不足），关闭前请先保存为模板')
  failing = true
})

/**
 * There is one draft, so only one tab may write it: the first, which holds a lock for as long as it lives. A later
 * one says so (banner) and warns before closing with anything unsaved. It doesn't take over when the first closes:
 * its document would then overwrite the other's.
 */
export async function claimDraft(): Promise<boolean> {
  if (!navigator.locks) return true
  const mine = await new Promise<boolean>((resolve) => {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), 500) // long enough for a reloading page to let go
    void navigator.locks.request('n1-draft', { signal: ac.signal }, () => {
      clearTimeout(t)
      resolve(true)
      return new Promise<never>(() => {}) // held until the page goes
    }).catch(() => resolve(false))
  })
  useSession.setState({ secondary: !mine })
  return mine
}

/** Brings back the last working document (UI spec 9.9: silently, the draft is the last state). */
export async function restore() {
  try {
    // A second tab leaves them: the first may still be offering 撤销.
    if (!useSession.getState().secondary) {
      await purgeDeleted()
      await purgeImages().catch((e) => console.warn('images not purged', e)) // housekeeping: never blocks the draft
    }
    const draft = await loadDraft()
    if (!draft) return
    try {
      show(parseDoc(draft.doc), draft.saved)
    } catch (e) {
      await saveRejectedDraft(draft)
      toast('上次的草稿打不开，原数据已保留；这次从空白标签开始')
      console.warn('draft not restored', e)
    }
  } catch (e) {
    console.warn('draft not restored', e) // storage blocked: start blank
  }
}

/** Writes the draft 1 s after the last change, and when the page is hidden or closed. Returns the unsubscribe. */
export function startAutosave() {
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(autosave, 1000)
  }
  const flush = () => { if (timer) autosave() }
  const offStore = useStore.subscribe((s, p) => { if (s.doc !== p.doc) later() })
  const offSession = useSession.subscribe((s, p) => { if (s.saved !== p.saved) later() })
  // 9.9: warn only when there are changes no template holds at all.
  const unload = (e: BeforeUnloadEvent) => {
    flush()
    const { saved, secondary } = useSession.getState()
    if (!wiped && (!saved || secondary) && isDirty(st().doc, saved)) e.preventDefault()
  }
  window.addEventListener('beforeunload', unload)
  document.addEventListener('visibilitychange', flush)
  return () => {
    offStore()
    offSession()
    window.removeEventListener('beforeunload', unload)
    document.removeEventListener('visibilitychange', flush)
  }
}
