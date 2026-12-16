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
    const snap = doc.data && doc.data === this.data?.from
      ? { ...structuredClone({ ...doc, data: undefined }), data: this.data.snap }
      : structuredClone(doc)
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
    this.lastKey = undefined
    return structuredClone(this.entries[--this.at])
  }

  redo(): Doc | undefined {
    if (!this.canRedo) return undefined
    this.lastKey = undefined
    return structuredClone(this.entries[++this.at])
  }
}

// Deep-freezes the table (dev only): an in-place edit then throws instead of silently corrupting the history.
const freeze = (d: NonNullable<Doc['data']>) => {
  for (const r of d.rows) Object.freeze(r)
  Object.freeze(d.rows)
  Object.freeze(d.columns)
  Object.freeze(d.checked)
  Object.freeze(d)
}
