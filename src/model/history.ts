/// <reference types="vite/client" />
import type { Doc } from './types'

const CAP = 100

// Pure undo stack of doc snapshots; `entries[at]` is the current state.
export class History {
  private entries: Doc[] = []
  private at = -1
  private lastKey?: string
  private lastTime = 0
  // The last pushed `data` and its snapshot: the store keeps `doc.data`'s reference across element edits, so an
  // unchanged table is shared by the entries instead of cloned per step (a 5 000-row table is ≈1 MB a copy).
  // Entries are never mutated and undo/redo hand out clones, so the sharing never shows.
  // RULE: never mutate a pushed `doc.data` in place (its rows, cells or ticks): change it by replacing it
  // (`{ ...data, rows }`), or the same reference would be shared with a stale snapshot. Dev builds and tests freeze it.
  private data?: { from: Doc['data']; snap: Doc['data'] }

  constructor(private windowMs = 600) {}

  get canUndo() { return this.at > 0 }
  get canRedo() { return this.at < this.entries.length - 1 }

  // Same `key` within windowMs of the previous push replaces the top entry (drag/typing bursts).
  push(doc: Doc, key?: string): void {
    const now = Date.now()
    const prev = this.data
    // The same table, or one that only moved its 预览 row (setPreviewRow replaces `data` for that): shared again.
    const kept = doc.data && prev?.from && prev.snap && (doc.data === prev.from ? prev.snap
      : sameTable(doc.data, prev.from) ? { ...prev.snap, previewRow: doc.data.previewRow } : undefined)
    const snap = kept ? { ...structuredClone({ ...doc, data: undefined }), data: kept } : structuredClone(doc)
    if (import.meta.env.DEV && doc.data && doc.data !== this.data?.from) freeze(doc.data)
    this.data = { from: doc.data, snap: snap.data }
    const coalesce = key !== undefined && key === this.lastKey && now - this.lastTime <= this.windowMs
      && this.at === this.entries.length - 1 && this.at > 0
    this.lastKey = key
    this.lastTime = now
    if (coalesce) { this.entries[this.at] = snap; return }
    this.entries.length = this.at + 1
    this.entries.push(snap)
    if (this.entries.length > CAP) this.entries.shift()
    this.at = this.entries.length - 1
  }

  /** Rewrites every entry (name and id belong to the document, not to one edit: saving or renaming isn't undone). */
  amend(f: (doc: Doc) => Doc): void {
    this.entries = this.entries.map(f)
    this.lastKey = undefined
  }

  undo(): Doc | undefined {
    if (!this.canUndo) return undefined
    return this.restore(--this.at)
  }

  redo(): Doc | undefined {
    if (!this.canRedo) return undefined
    return this.restore(++this.at)
  }

  // Hands out a clone, and remembers its table as the entry's own: the next push shares that entry's table
  // instead of cloning it once more (each undo + edit used to add a full copy of the table to the history).
  private restore(at: number): Doc {
    this.lastKey = undefined
    const entry = this.entries[at]
    const doc = structuredClone(entry)
    // Frozen like a pushed table: from now on it stands for the entry's, so it must not change in place either.
    if (import.meta.env.DEV && doc.data) freeze(doc.data)
    this.data = { from: doc.data, snap: entry.data }
    return doc
  }
}

// Same table apart from the 预览 row: every other field is the same value or reference.
const sameTable = (a: NonNullable<Doc['data']>, b: NonNullable<Doc['data']>) =>
  a.rows === b.rows && a.columns === b.columns && a.checked === b.checked && a.name === b.name && a.header === b.header

// Deep-freezes the table (dev only): an in-place edit then throws instead of silently corrupting the history.
const freeze = (d: NonNullable<Doc['data']>) => {
  for (const r of d.rows) Object.freeze(r)
  Object.freeze(d.rows)
  Object.freeze(d.columns)
  Object.freeze(d.checked)
  Object.freeze(d)
}
