/** A byte pipe to the printer. Implementations: serial.ts (Web Serial), ble.ts (Web Bluetooth), test fakes. */
export interface Transport {
  kind: 'serial' | 'ble'
  open(): Promise<void>
  close(): Promise<void>
  /** Writes are delivered in call order. Rejects once the link is gone. */
  write(d: Uint8Array): Promise<void>
  /** Raw chunks as they arrive: packets may be split or merged. Returns an unsubscribe. */
  onData(cb: (d: Uint8Array) => void): () => void
  /** Fires once when the link ends: unplugged, out of range, read error, or close(). Returns an unsubscribe. */
  onClose(cb: () => void): () => void
}

/** Shared listener plumbing for the real transports. */
export class Listeners {
  data = new Set<(d: Uint8Array) => void>()
  close = new Set<() => void>()
  closed = false
  onData = (cb: (d: Uint8Array) => void) => { this.data.add(cb); return () => { this.data.delete(cb) } }
  onClose = (cb: () => void) => { this.close.add(cb); return () => { this.close.delete(cb) } }
  emit = (d: Uint8Array) => this.data.forEach(cb => cb(d))
  end = () => { if (!this.closed) { this.closed = true; this.close.forEach(cb => cb()) } }
}
