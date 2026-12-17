// 边框样式 (decorative frames): a 矩形 whose `border` is not 'none' prints one of these patterns instead of a plain
// stroke. Every style is drawn here, procedurally, straight into a 1-bit bitmap the size of the element box: the
// same dots go to the screen and to the printer, at any label size, with no anti-aliased grey for the threshold to
// eat. Feature sizes scale with the element's 线宽 (strokeDots) and are kept ≥ 1 dot apart so they survive the
// thermal head.
import type { El } from '../model/types'
import type { Bitmap1 } from './bitmap'

type P = readonly [number, number]

// ---------------------------------------------------------------------------------------------------------------
// Raster: a pixel is inked when its centre (i + .5, j + .5) is inside the shape. `v` is the ink: 1 black, 0 erase.

class Ink {
  readonly data: Uint8Array
  v: 0 | 1 = 1
  constructor(readonly w: number, readonly h: number) { this.data = new Uint8Array(w * h) }

  private area(x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean) {
    const i0 = Math.max(0, Math.floor(x0)), i1 = Math.min(this.w - 1, Math.ceil(x1))
    const j0 = Math.max(0, Math.floor(y0)), j1 = Math.min(this.h - 1, Math.ceil(y1))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) if (inside(i + 0.5, j + 0.5)) this.data[j * this.w + i] = this.v
    }
  }

  rect(x: number, y: number, w: number, h: number) {
    this.area(x, y, x + w, y + h, (px, py) => px >= x && px <= x + w && py >= y && py <= y + h)
  }

  disc([cx, cy]: P, r: number) {
    r = Math.max(r, 0.6)
    this.area(cx - r, cy - r, cx + r, cy + r, (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r)
  }

  /** A capsule `t` wide from a to b: a thick line with round ends. */
  seg([ax, ay]: P, [bx, by]: P, t: number) {
    const r = Math.max(t / 2, 0.6)
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    this.area(Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r, (x, y) => {
      const k = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0
      return (x - ax - k * dx) ** 2 + (y - ay - k * dy) ** 2 <= r * r
    })
  }

  line(pts: readonly P[], t: number, closed = false) {
    for (let i = 1; i < pts.length; i++) this.seg(pts[i - 1], pts[i], t)
    if (closed && pts.length > 2) this.seg(pts[pts.length - 1], pts[0], t)
  }

  /** Even-odd fill of a polygon. */
  fill(pts: readonly P[]) {
    if (pts.length < 3) return
    const ys = pts.map((p) => p[1])
    const j0 = Math.max(0, Math.floor(Math.min(...ys))), j1 = Math.min(this.h - 1, Math.ceil(Math.max(...ys)))
    for (let j = j0; j <= j1; j++) {
      const y = j + 0.5
      const xs: number[] = []
      for (let k = 0; k < pts.length; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[(k + 1) % pts.length]
        if ((ay <= y) !== (by <= y)) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil(xs[k] - 0.5)), i1 = Math.min(this.w - 1, Math.floor(xs[k + 1] - 0.5))
        for (let i = i0; i <= i1; i++) this.data[j * this.w + i] = this.v
      }
    }
  }

  /** A rectangle outline `t` thick whose outer edge is (x, y, w, h). */
  frame(x: number, y: number, w: number, h: number, t: number) {
    if (w <= 0 || h <= 0) return
    t = Math.min(t, w / 2, h / 2)
    this.rect(x, y, w, t)
    this.rect(x, y + h - t, w, t)
    this.rect(x, y, t, h)
    this.rect(x + w - t, y, t, h)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Local drawing: a painter whose (u, v) are u along a direction `d` and v across it (v > 0 = into the label).

type Pen = {
  at: (u: number, v: number) => P
  disc: (u: number, v: number, r: number) => void
  ring: (u: number, v: number, r: number, t: number) => void
  oval: (u: number, v: number, ru: number, rv: number, t: number | 'fill', turn?: number) => void
  seg: (u1: number, v1: number, u2: number, v2: number, t: number) => void
  line: (pts: readonly P[], t: number, closed?: boolean) => void
  fill: (pts: readonly P[]) => void
  ink: Ink
}

function pen(ink: Ink, [ox, oy]: P, [dx, dy]: P): Pen {
  const at = (u: number, v: number): P => [ox + u * dx - v * dy, oy + u * dy + v * dx]
  const map = (pts: readonly P[]) => pts.map(([u, v]) => at(u, v))
  const oval = (u: number, v: number, ru: number, rv: number, t: number | 'fill', turn = 0) => {
    const n = Math.max(12, Math.ceil((ru + rv) * 2))
    const c = Math.cos(turn), s = Math.sin(turn)
    const pts = Array.from({ length: n }, (_, k): P => {
      const a = (k / n) * 2 * Math.PI
      const x = ru * Math.cos(a), y = rv * Math.sin(a)
      return [u + x * c - y * s, v + x * s + y * c]
    })
    if (t === 'fill') ink.fill(map(pts))
    else ink.line(map(pts), t, true)
  }
  return {
    at, ink,
    disc: (u, v, r) => ink.disc(at(u, v), r),
    ring: (u, v, r, t) => oval(u, v, r, r, t),
    oval,
    seg: (u1, v1, u2, v2, t) => ink.seg(at(u1, v1), at(u2, v2), t),
    line: (pts, t, closed) => ink.line(map(pts), t, closed),
    fill: (pts) => ink.fill(map(pts)),
  }
}

const arc = (cu: number, cv: number, r: number, a0: number, a1: number): P[] => {
  const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * r))
  return Array.from({ length: n + 1 }, (_, k): P => {
    const a = a0 + ((a1 - a0) * k) / n
    return [cu + r * Math.cos(a), cv + r * Math.sin(a)]
  })
}

// ---------------------------------------------------------------------------------------------------------------
// The ring path: a rounded rectangle `c` in from the box edge with corner radius `r`, walked clockwise from the
// top-left. at(s) gives the point at arc length s and its unit tangent; the inward normal is (-ty, tx).

type Frame = { x: number; y: number; tx: number; ty: number }
type Ring = { len: number; at: (s: number) => Frame }

function ring(W: number, H: number, c: number, r: number): Ring {
  c = Math.max(0, Math.min(c, W / 2, H / 2))
  r = Math.max(0, Math.min(r, W / 2 - c, H / 2 - c))
  const x0 = c, y0 = c, x1 = W - c, y1 = H - c
  const lx = Math.max(0, x1 - x0 - 2 * r), ly = Math.max(0, y1 - y0 - 2 * r)
  const q = (Math.PI / 2) * r
  type Piece = [number, (d: number) => Frame]
  const corner = (cx: number, cy: number, a0: number): Piece => [q, (d) => {
    const a = a0 + (r ? d / r : 0)
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), tx: -Math.sin(a), ty: Math.cos(a) }
  }]
  const pieces: Piece[] = [
    [lx, (d) => ({ x: x0 + r + d, y: y0, tx: 1, ty: 0 })],
    corner(x1 - r, y0 + r, -Math.PI / 2),
    [ly, (d) => ({ x: x1, y: y0 + r + d, tx: 0, ty: 1 })],
    corner(x1 - r, y1 - r, 0),
    [lx, (d) => ({ x: x1 - r - d, y: y1, tx: -1, ty: 0 })],
    corner(x0 + r, y1 - r, Math.PI / 2),
    [ly, (d) => ({ x: x0, y: y1 - r - d, tx: 0, ty: -1 })],
    corner(x0 + r, y0 + r, Math.PI),
  ]
  const len = pieces.reduce((a, [l]) => a + l, 0)
  return {
    len,
    at(s) {
      s = len ? ((s % len) + len) % len : 0
      for (const [l, f] of pieces) {
        if (s <= l) return f(s)
        s -= l
      }
      return pieces[0][1](0)
    },
  }
}

/** A whole number of repeats closest to `period` around the ring, so the pattern closes without a seam. */
const repeats = (g: Ring, period: number) => {
  const n = Math.max(1, Math.round(g.len / Math.max(1, period)))
  return { n, p: g.len / n }
}

/** A pen at arc length s, facing along the ring. */
const penAt = (ink: Ink, g: Ring, s: number) => {
  const f = g.at(s)
  return pen(ink, [f.x, f.y], [f.tx, f.ty])
}

/** Draws `motif` at the middle of every repeat (`phase` 0 = at the repeat's start). */
function along(ink: Ink, g: Ring, period: number, motif: (q: Pen, k: number, p: number) => void, phase = 0.5) {
  const { n, p } = repeats(g, period)
  for (let k = 0; k < n; k++) motif(penAt(ink, g, (k + phase) * p), k, p)
}

/**
 * A closed curve around the ring, offset across it by `off(x)` dots, x = arc length in repeats (0..n). Optional
 * `slide(x)` moves the sample along the ring (in dots), for curves that double back (loops).
 */
function curve(ink: Ink, g: Ring, period: number, t: number, off: (x: number) => number, slide?: (x: number) => number) {
  const { n, p } = repeats(g, period)
  const steps = Math.max(8, Math.ceil(g.len / 0.75))
  const pts: P[] = []
  for (let k = 0; k < steps; k++) {
    const x = (k / steps) * n
    const s = x * p + (slide?.(x) ?? 0)
    const f = g.at(s)
    const o = off(x)
    pts.push([f.x - o * f.ty, f.y + o * f.tx])
  }
  ink.line(pts, t, true)
}

/**
 * Axis-aligned cells of size `s` around the box edge, one in each corner and the rest spread evenly between, about
 * `period` apart: `cell` gets each centre. For square motifs that must not turn at the corners.
 */
function grid(W: number, H: number, s: number, period: number, cell: (c: P) => void) {
  const h = s / 2
  const spread = (len: number) => {
    const n = Math.max(1, Math.round((len - s) / period))
    return Array.from({ length: n + 1 }, (_, k) => h + (k * (len - s)) / n)
  }
  const xs = spread(W), ys = spread(H)
  for (const x of xs) { cell([x, h]); cell([x, H - h]) }
  for (const y of ys.slice(1, -1)) { cell([h, y]); cell([W - h, y]) }
}

/** The ring itself as a line. */
const ringLine = (ink: Ink, g: Ring, t: number) => curve(ink, g, g.len, t, () => 0)

// ---------------------------------------------------------------------------------------------------------------
// Motifs, centred on (0, 0) in pen space, about `s` dots across; v > 0 points into the label.

const TAU = 2 * Math.PI

function flower(q: Pen, s: number, petals = 5, hole = true) {
  const pr = s * 0.22, d = s * 0.26
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * TAU - Math.PI / 2
    q.disc(d * Math.cos(a), d * Math.sin(a), pr)
  }
  q.disc(0, 0, d)
  if (hole) {
    q.ink.v = 0
    q.disc(0, 0, Math.max(1, s * 0.09))
    q.ink.v = 1
  }
}

function daisy(q: Pen, s: number, t: number) {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    q.oval(s * 0.3 * Math.cos(a), s * 0.3 * Math.sin(a), s * 0.2, Math.max(1, t * 0.6), 'fill', a)
  }
  q.ink.v = 0
  q.disc(0, 0, s * 0.17)
  q.ink.v = 1
  q.disc(0, 0, s * 0.1)
}

function sakura(q: Pen, s: number) {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU - Math.PI / 2
    q.oval(s * 0.24 * Math.cos(a), s * 0.24 * Math.sin(a), s * 0.21, s * 0.15, 'fill', a)
  }
  q.ink.v = 0
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU - Math.PI / 2
    q.disc(s * 0.5 * Math.cos(a), s * 0.5 * Math.sin(a), Math.max(0.8, s * 0.07))
  }
  q.disc(0, 0, Math.max(1, s * 0.08))
  q.ink.v = 1
}

const heartPts = (s: number): P[] => Array.from({ length: 48 }, (_, k): P => {
  const a = (k / 48) * TAU
  // The classic heart curve, tip towards +v (into the label), ~1 unit wide before scaling.
  const x = 16 * Math.sin(a) ** 3
  const y = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))
  return [(x / 34) * s, (y / 34) * s + s * 0.05]
})

const starPts = (s: number, points = 5, inner = 0.42): P[] => Array.from({ length: points * 2 }, (_, k): P => {
  const a = (k / (points * 2)) * TAU - Math.PI / 2
  const r = (k % 2 ? inner : 1) * s * 0.5
  return [r * Math.cos(a), r * Math.sin(a)]
})

const leafPts = (len: number, wid: number): P[] => {
  // A lens: two circular arcs meeting at the tips (±len/2, 0).
  const h = len / 2, b = wid / 2
  const R = (h * h + b * b) / (2 * b)
  const a = Math.asin(h / R)
  return [...arc(0, R - b, R, -Math.PI / 2 - a, -Math.PI / 2 + a), ...arc(0, b - R, R, Math.PI / 2 - a, Math.PI / 2 + a)]
}

const turn = (pts: readonly P[], a: number, du = 0, dv = 0): P[] =>
  pts.map(([u, v]) => [du + u * Math.cos(a) - v * Math.sin(a), dv + u * Math.sin(a) + v * Math.cos(a)])

// ---------------------------------------------------------------------------------------------------------------
// The styles.

/** What a style's draw gets: the box, the stroke `t`, motif size `S` (both whole dots). */
type Ctx = { W: number; H: number; t: number; S: number; ink: Ink }

export type BorderFamily = 'line' | 'curve' | 'lace' | 'floral'
export const BORDER_FAMILIES: readonly (readonly [BorderFamily, string])[] = [
  ['line', '线条'], ['curve', '曲线'], ['lace', '蕾丝'], ['floral', '花边'],
]

type Style = {
  id: string; name: string; family: BorderFamily
  /** How far in from the box edge the ink can reach, in dots (the 边框's hollow starts there). */
  band: (c: { t: number; S: number }) => number
  draw: (c: Ctx) => void
}

const gap = (t: number) => Math.max(2, t)
const full = ({ S }: { S: number }) => S
const outline = ({ W, H, ink }: Ctx, inset: number, t: number) => ink.frame(inset, inset, W - 2 * inset, H - 2 * inset, t)

// A lace edge: scallops (semicircles bulging out to the box edge) on a baseline `c` in from the edge.
function lace(x: Ctx, opts: { rho?: number; inner?: boolean } = {}) {
  const { W, H, S, t, ink } = x
  const rho = opts.rho ?? S * 0.42
  const c = rho + t / 2
  const g = ring(W, H, c, S * 0.6)
  if (opts.inner !== false) ringLine(ink, ring(W, H, S - t / 2, S * 0.2), t)
  return { g, rho, c }
}
const scallops = (ink: Ink, g: Ring, rho: number, t: number) =>
  along(ink, g, rho * 2, (q) => q.line(arc(0, 0, rho, Math.PI, TAU), t))

const STYLES: Style[] = [
  // 线条 ----------------------------------------------------------------------------------------------------------
  { id: 'none', name: '普通', family: 'line', band: ({ t }) => t, draw: (x) => outline(x, 0, x.t) },
  { id: 'double', name: '双线', family: 'line', band: ({ t }) => 2 * t + gap(t),
    draw: (x) => { outline(x, 0, x.t); outline(x, x.t + gap(x.t), x.t) } },
  { id: 'triple', name: '三线', family: 'line', band: ({ t }) => 3 * t + 2 * gap(t),
    draw: (x) => { for (let i = 0; i < 3; i++) outline(x, i * (x.t + gap(x.t)), x.t) } },
  { id: 'thickThin', name: '外粗内细', family: 'line', band: ({ t }) => 3 * t + gap(t),
    draw: (x) => { outline(x, 0, 2 * x.t); outline(x, 2 * x.t + gap(x.t), x.t) } },
  { id: 'thinThick', name: '外细内粗', family: 'line', band: ({ t }) => 3 * t + gap(t),
    draw: (x) => { outline(x, 0, x.t); outline(x, x.t + gap(x.t), 2 * x.t) } },
  { id: 'dotted', name: '圆点', family: 'line', band: ({ t }) => 2 * Math.max(1.5, t) + 1,
    draw: ({ W, H, t, ink }) => {
      const r = Math.max(1.5, t)
      along(ink, ring(W, H, r + 0.5, r), r * 3.2, (q) => q.disc(0, 0, r))
    } },
  { id: 'dashDot', name: '点划线', family: 'line', band: ({ t }) => 2 * t,
    draw: ({ W, H, t, ink }) => along(ink, ring(W, H, t, t), 6 * t + 8, (q, _, p) => {
      q.seg(-p * 0.3, 0, p * 0.1, 0, t)
      q.disc(p * 0.35, 0, t * 0.6 + 0.4)
    }) },
  { id: 'stitch', name: '缝线', family: 'line', band: ({ t }) => 3 * t + gap(t),
    draw: (x) => {
      const { W, H, t, ink } = x
      outline(x, 0, t)
      const c = t + gap(t) + t / 2
      along(ink, ring(W, H, c, 0), 3 * t + 4, (q, _, p) => q.seg(-p * 0.25, 0, p * 0.25, 0, t))
    } },
  { id: 'corners', name: '角标', family: 'line', band: ({ t }) => t,
    draw: ({ W, H, t, ink }) => {
      const a = Math.max(3 * t, Math.round(Math.min(W, H) / 4))
      for (const [x, y, sx, sy] of [[0, 0, 1, 1], [W, 0, -1, 1], [W, H, -1, -1], [0, H, 1, -1]]) {
        ink.rect(sx > 0 ? x : x - a, sy > 0 ? y : y - t, a, t)
        ink.rect(sx > 0 ? x : x - t, sy > 0 ? y : y - a, t, a)
      }
    } },
  { id: 'cornerCut', name: '切角', family: 'line', band: ({ t, S }) => Math.max(t, S * 0.6),
    draw: ({ W, H, t, S, ink }) => {
      const h = t / 2, k = Math.min(S * 0.8, W / 3, H / 3)
      ink.line([[k, h], [W - k, h], [W - h, k], [W - h, H - k], [W - k, H - h], [k, H - h], [h, H - k], [h, k]], t, true)
    } },
  { id: 'scoop', name: '凹角', family: 'line', band: ({ t, S }) => Math.max(t, S * 0.7),
    draw: ({ W, H, t, S, ink }) => {
      const h = t / 2, k = Math.min(S * 0.8, W / 3, H / 3)
      ink.line([
        ...arc(h, h, k, Math.PI / 2, 0), ...arc(W - h, h, k, Math.PI, Math.PI / 2),
        ...arc(W - h, H - h, k, -Math.PI / 2, -Math.PI), ...arc(h, H - h, k, 0, -Math.PI / 2),
      ], t, true)
    } },
  { id: 'shadow', name: '投影', family: 'line', band: ({ t }) => 3 * t + 1,
    draw: ({ W, H, t, ink }) => {
      const d = 2 * t + 1
      ink.frame(0, 0, W - d, H - d, t)
      ink.rect(d, H - d, W - d, d)
      ink.rect(W - d, d, d, H - d)
    } },
  { id: 'stamp', name: '邮票齿孔', family: 'line', band: ({ S }) => Math.round(S * 0.45),
    draw: ({ W, H, S, ink }) => {
      const b = Math.max(3, Math.round(S * 0.45))
      ink.frame(0, 0, W, H, b)
      ink.v = 0
      const r = Math.max(1.2, b * 0.42)
      for (const [x0, y0, dx, dy, L] of [[0, 0, 1, 0, W], [W, 0, 0, 1, H], [W, H, -1, 0, W], [0, H, 0, -1, H]]) {
        const n = Math.max(1, Math.round(L / (r * 3)))
        for (let k = 1; k < n; k++) ink.disc([x0 + (dx * k * L) / n, y0 + (dy * k * L) / n], r)
      }
      ink.v = 1
    } },
  { id: 'crenel', name: '城垛', family: 'line', band: ({ S }) => S * 0.6,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.25 - t / 4
      curve(ink, ring(W, H, S * 0.3, S * 0.3), S, t, (x) => ((x % 1) < 0.5 ? -a : a))
    } },
  { id: 'huizi', name: '回字纹', family: 'line', band: full,
    draw: ({ W, H, t, S, ink }) => grid(W, H, S, S * 1.15, ([cx, cy]) => {
      const q = pen(ink, [cx, cy], [1, 0])
      const h = S / 2 - t / 2
      q.line([[-h, -h], [h, -h], [h, h], [-h, h]], t, true)
      const m = Math.max(1, S * 0.14)
      q.fill([[-m, -m], [m, -m], [m, m], [-m, m]])
    }) },
  { id: 'zigzag', name: '锯齿', family: 'line', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S / 2 - t / 2 - 0.5
      curve(ink, ring(W, H, S / 2, a + t), S * 0.9, t, (x) => a * (1 - 4 * Math.abs((x % 1) - 0.5)))
    } },
  { id: 'chevron', name: '双锯齿', family: 'line', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.2
      for (const c of [S * 0.3, S * 0.7]) {
        curve(ink, ring(W, H, c, S * 0.5), S * 0.7, t, (x) => a * (1 - 4 * Math.abs((x % 1) - 0.5)))
      }
    } },
  { id: 'beads', name: '串珠', family: 'line', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const g = ring(W, H, S / 2, S / 2)
      ringLine(ink, g, Math.max(1, t - 1))
      along(ink, g, S * 0.9, (q) => q.disc(0, 0, S * 0.26))
    } },

  // 曲线 ----------------------------------------------------------------------------------------------------------
  { id: 'wave', name: '波浪', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S / 2 - t / 2 - 0.5
      curve(ink, ring(W, H, S / 2, a + t), S * 1.6, t, (x) => a * Math.sin(TAU * x))
    } },
  { id: 'waveSmall', name: '细波纹', family: 'curve', band: ({ S }) => S * 0.6,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.3 - t / 2 - 0.5
      curve(ink, ring(W, H, S * 0.3, a + t), S * 0.8, t, (x) => a * Math.sin(TAU * x))
    } },
  { id: 'waveDouble', name: '双波浪', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.16
      for (const c of [S * 0.27, S * 0.73]) curve(ink, ring(W, H, c, S * 0.5), S * 1.4, t, (x) => a * Math.sin(TAU * x))
    } },
  { id: 'waveCross', name: '麻花', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S / 2 - t / 2 - 0.5
      const g = ring(W, H, S / 2, a + t)
      curve(ink, g, S * 1.8, t, (x) => a * Math.sin(TAU * x))
      curve(ink, g, S * 1.8, t, (x) => -a * Math.sin(TAU * x))
    } },
  { id: 'waveLine', name: '波浪直线', family: 'curve', band: full,
    draw: (x) => {
      const { W, H, t, S, ink } = x
      outline(x, 0, t)
      const top = t + gap(t), a = Math.max(0, (S - top) / 2 - t / 2 - 0.5)
      curve(ink, ring(W, H, top + (S - top) / 2, S / 2), S * 1.2, t, (v) => a * Math.sin(TAU * v))
    } },
  { id: 'waveDots', name: '波浪圆点', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.2
      const g = ring(W, H, S * 0.62, S * 0.62)
      curve(ink, g, S * 1.5, t, (x) => a * Math.sin(TAU * x))
      // Above each inward bulge: the curve sits at +a there, leaving room towards the edge.
      along(ink, g, S * 1.5, (q) => q.disc(0, -S * 0.36, Math.max(1.5, S * 0.13)), 0.25)
    } },
  { id: 'loops', name: '圈圈', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const b = S / 2 - t / 2 - 0.5
      curve(ink, ring(W, H, S / 2, S / 2), S * 1.1, t, (x) => -b * Math.cos(TAU * x), (x) => -b * 0.9 * Math.sin(TAU * x))
    } },
  { id: 'rope', name: '绳纹', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), Math.max(t + 3, S * 0.4), (q, _, p) => {
      const h = S / 2 - t / 2 - 0.5
      q.line([[-p * 0.9, h], [-p * 0.2, h * 0.3], [p * 0.2, -h * 0.3], [p * 0.9, -h]], t)
    }) },
  { id: 'chain', name: '锁链', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 0.8, (q, k, p) => {
      if (k % 2 === 0) q.oval(0, 0, p * 0.62, S / 2 - t / 2 - 0.5, t)
      else q.seg(-p * 0.55, 0, p * 0.55, 0, t)
    }) },
  { id: 'arches', name: '拱门', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const g = ring(W, H, t / 2, t)
      ringLine(ink, g, t)
      const r = S / 2 - t / 2
      along(ink, g, 2 * r, (q) => q.line(arc(0, 0, r, 0, Math.PI), t))
    } },
  { id: 'scroll', name: '卷草纹', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const g = ring(W, H, t / 2, t)
      ringLine(ink, g, t)
      along(ink, g, S * 1.2, (q) => {
        const R = S / 2 - t / 2 - 0.5, turns = 1.6
        const n = 60
        q.line(Array.from({ length: n + 1 }, (_, k): P => {
          const a = (k / n) * turns * TAU
          const r = R * (1 - k / n) + t * 0.3
          return [-r * Math.sin(a), S / 2 - r * Math.cos(a)]
        }), t)
      })
    } },
  { id: 'cloud', name: '祥云', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => {
      // Big and small bumps in turn on a baseline; each big one holds a curl.
      const R = S * 0.48 - t / 2, r = R * 0.6
      const g = ring(W, H, R + t / 2, S * 0.5)
      along(ink, g, R + r, (q, k) => {
        const rad = k % 2 ? r : R
        q.line(arc(0, 0, rad, Math.PI, TAU), t)
        if (!(k % 2) && R > 3 * t) q.line(arc(0, -rad * 0.1, rad * 0.45, Math.PI * 0.9, TAU), Math.max(1, t - 1))
      })
      ringLine(ink, ring(W, H, S - t / 2, S * 0.2), t)
    } },
  { id: 'bubbles', name: '泡泡', family: 'curve', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 0.75, (q, k) => {
      if (k % 2) q.ring(0, 0, S * 0.18, Math.max(1, t - 1))
      else q.ring(0, 0, S / 2 - t / 2 - 0.5, t)
    }) },

  // 蕾丝 ----------------------------------------------------------------------------------------------------------
  { id: 'scallop', name: '扇贝', family: 'lace', band: full,
    draw: (x) => { const { g, rho } = lace(x); scallops(x.ink, g, rho, x.t) } },
  { id: 'scallopDot', name: '扇贝圆点', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => q.disc(0, -rho * 0.38, Math.max(1.2, rho * 0.22)))
    } },
  { id: 'scallopDouble', name: '双层扇贝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => q.line(arc(0, 0, rho * 0.5, Math.PI, TAU), Math.max(1, x.t - 1)))
    } },
  { id: 'picot', name: '珠边', family: 'lace', band: full,
    draw: (x) => {
      const rd = Math.max(1.2, x.S * 0.09)
      const { g, rho } = lace(x, { rho: x.S * 0.42 - rd - 0.5 })
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => q.disc(0, -rho - rd, rd))
    } },
  { id: 'eyelet', name: '孔眼蕾丝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => q.ring(0, -rho * 0.42, rho * 0.3, Math.max(1, x.t - 1)))
    } },
  { id: 'fan', name: '扇形蕾丝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => {
        for (const a of [Math.PI * 1.25, Math.PI * 1.5, Math.PI * 1.75]) q.seg(0, 0, rho * Math.cos(a), rho * Math.sin(a), Math.max(1, x.t - 1))
      })
    } },
  { id: 'pointed', name: '尖角蕾丝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      along(x.ink, g, rho * 2, (q) => {
        // Two arcs of radius 2ρ from the opposite feet meet in a point above the middle.
        const R = 2 * rho, a = Math.acos(0.5)
        q.line([...arc(rho, 0, R, Math.PI, Math.PI + a), ...arc(-rho, 0, R, TAU - a, TAU)], x.t)
        q.disc(0, -rho * 0.45, Math.max(1.2, rho * 0.18))
      })
    } },
  { id: 'doily', name: '杯垫蕾丝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      along(x.ink, g, rho * 1.6, (q, k) => {
        if (k % 2) q.disc(0, -rho * 0.2, Math.max(1.2, rho * 0.22))
        else q.ring(0, -rho * 0.2, rho * 0.75, x.t)
      })
    } },
  { id: 'pearl', name: '珍珠边', family: 'lace', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const r = S / 2 - t / 2
      along(ink, ring(W, H, S / 2, S / 2), 2 * r + t, (q) => {
        q.ring(0, 0, r, t)
        q.disc(-r * 0.3, -r * 0.3, Math.max(1, r * 0.2))
      })
    } },
  { id: 'ruffle', name: '荷叶边', family: 'lace', band: full,
    draw: (x) => {
      const { W, H, t, S, ink } = x
      const rho = S * 0.3
      for (const [c, ph] of [[rho + t / 2, 0.5], [S - t / 2 - 1, 0]] as const) {
        along(ink, ring(W, H, c, S * 0.6), rho * 2, (q) => q.line(arc(0, 0, rho, Math.PI, TAU), t), ph)
      }
    } },
  { id: 'crochet', name: '钩针蕾丝', family: 'lace', band: full,
    draw: (x) => {
      const { g, rho } = lace(x)
      scallops(x.ink, g, rho, x.t)
      along(x.ink, g, rho * 2, (q) => q.line(arc(0, 0, rho * 0.4, 0, Math.PI), Math.max(1, x.t - 1)), 0)
    } },
  { id: 'net', name: '网眼蕾丝', family: 'lace', band: ({ S }) => S * 1.3,
    draw: (x) => {
      const { W, H, t, S, ink } = x
      const { g, rho, c } = lace(x, { inner: false })
      scallops(ink, g, rho, t)
      const inner = S * 1.3 - t / 2
      ringLine(ink, ring(W, H, inner, S * 0.2), t)
      const a = (inner - c) / 2 - t / 2
      curve(ink, ring(W, H, (c + inner) / 2, S * 0.4), rho * 2, Math.max(1, t - 1), (v) => a * (1 - 4 * Math.abs((v % 1) - 0.5)))
    } },
  { id: 'fringe', name: '流苏', family: 'lace', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const g = ring(W, H, S * 0.75, S * 0.3)
      ringLine(ink, g, t)
      along(ink, g, 2 * t + 2, (q) => q.seg(0, 0, 0, -S * 0.75 + t / 2 + 0.5, Math.max(1, t - 1)))
    } },

  // 花边 ----------------------------------------------------------------------------------------------------------
  { id: 'flowers', name: '小花', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.25, (q) => {
      flower(q, S)
      q.disc(-S * 0.62, 0, Math.max(1, S * 0.07))
    }) },
  { id: 'daisy', name: '雏菊', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.15, (q) => daisy(q, S, t)) },
  { id: 'sakura', name: '樱花', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.2, (q) => sakura(q, S)) },
  { id: 'flowerVine', name: '花藤', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.18
      const g = ring(W, H, S / 2, S / 2)
      curve(ink, g, S * 2, Math.max(1, t - 1), (x) => a * Math.sin(TAU * x))
      along(ink, g, S * 2, (q, _, p) => {
        q.oval(0, -a * 0.2, S * 0.25, S * 0.12, 'fill', -0.5)
        q.oval(p / 2, a * 0.2, S * 0.25, S * 0.12, 'fill', 0.5)
      }, 0)
      along(ink, g, S * 2, (q) => flower(pen(q.ink, q.at(0, -a), [1, 0]), S * 0.6, 5, false), 0.75)
    } },
  { id: 'leaves', name: '叶子', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const g = ring(W, H, S / 2, S / 2)
      ringLine(ink, g, Math.max(1, t - 1))
      along(ink, g, S * 0.8, (q, k) => {
        const side = k % 2 ? 1 : -1
        q.fill(turn(leafPts(S * 0.62, S * 0.3), side * 0.7, 0, side * S * 0.2))
      })
    } },
  { id: 'vine', name: '藤蔓', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => {
      const a = S * 0.18
      const g = ring(W, H, S / 2, S / 2)
      curve(ink, g, S * 1.4, Math.max(1, t - 1), (x) => a * Math.sin(TAU * x))
      along(ink, g, S * 1.4, (q, _, p) => {
        q.fill(turn(leafPts(S * 0.5, S * 0.24), -1.1, 0, -S * 0.22))
        q.fill(turn(leafPts(S * 0.5, S * 0.24), 1.1, p / 2, S * 0.22))
      }, 0.25)
    } },
  { id: 'hearts', name: '爱心', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.15, (q) => q.fill(heartPts(S * 0.95))) },
  { id: 'heartsLine', name: '空心爱心', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.15,
      (q) => q.line(heartPts(S * 0.95 - t), t, true)) },
  { id: 'stars', name: '星星', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.1, (q) => q.fill(starPts(S))) },
  { id: 'starsLine', name: '空心星', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.1,
      (q) => q.line(starPts(S - t, 5, 0.48), t, true)) },
  { id: 'clover', name: '四叶草', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.2, (q) => {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU
        q.disc(S * 0.21 * Math.cos(a), S * 0.21 * Math.sin(a), S * 0.19)
      }
      // A white cross splits the blob into four leaves; the stem runs out of the gap.
      ink.v = 0
      const h = S * 0.45
      q.seg(-h, -h, h, h, 1)
      q.seg(-h, h, h, -h, 1)
      ink.v = 1
      q.seg(S * 0.1, S * 0.1, S * 0.42, S * 0.42, Math.max(1, t - 1))
    }) },
  { id: 'snowflake', name: '雪花', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 1.25, (q) => {
      const R = S / 2 - t / 2, w = Math.max(1, t - 1)
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU
        const [c, s] = [Math.cos(a), Math.sin(a)]
        q.seg(0, 0, R * c, R * s, w)
        const m = R * 0.6, b = R * 0.3
        for (const d of [-0.7, 0.7]) q.seg(m * c, m * s, m * c + b * Math.cos(a + d), m * s + b * Math.sin(a + d), w)
      }
    }) },
  { id: 'diamonds', name: '菱形', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 0.9, (q, k) => {
      const h = k % 2 ? S * 0.22 : S / 2
      const w = k % 2 ? S * 0.15 : S * 0.32
      q.fill([[0, -h], [w, 0], [0, h], [-w, 0]])
    }) },
  { id: 'polka', name: '波点', family: 'floral', band: full,
    draw: ({ W, H, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 0.7, (q, k) => q.disc(0, 0, k % 2 ? S * 0.15 : S * 0.32)) },
  { id: 'crossStitch', name: '十字绣', family: 'floral', band: full,
    draw: ({ W, H, t, S, ink }) => along(ink, ring(W, H, S / 2, S / 2), S * 0.85, (q) => {
      const h = S * 0.3
      q.seg(-h, -h, h, h, t)
      q.seg(-h, h, h, -h, t)
    }) },
  { id: 'cornerFlower', name: '角花', family: 'floral', band: ({ S }) => S * 1.3,
    draw: (x) => {
      const { W, H, t, S, ink } = x
      outline(x, S * 0.55, t)
      outline(x, S * 0.55 + t + gap(t), Math.max(1, t - 1))
      const k = S * 0.65
      for (const [cx, cy] of [[k, k], [W - k, k], [W - k, H - k], [k, H - k]]) {
        const q = pen(ink, [cx, cy], [1, 0])
        ink.v = 0
        q.disc(0, 0, S * 0.62)
        ink.v = 1
        flower(q, S * 1.2)
      }
    } },
  { id: 'cornerHeart', name: '角心', family: 'floral', band: ({ S }) => S * 1.2,
    draw: (x) => {
      const { W, H, t, S, ink } = x
      outline(x, S * 0.5, Math.max(1, t - 1))
      const k = S * 0.6
      for (const [cx, cy, a] of [[k, k, -Math.PI * 0.75], [W - k, k, -Math.PI * 0.25], [W - k, H - k, Math.PI * 0.25], [k, H - k, Math.PI * 0.75]]) {
        // Tip of the heart pointing into the label, along the corner's diagonal.
        const q = pen(ink, [cx, cy], [Math.cos(a + Math.PI / 2), Math.sin(a + Math.PI / 2)])
        ink.v = 0
        q.disc(0, 0, S * 0.6)
        ink.v = 1
        q.fill(heartPts(S * 1.1).map(([u, v]): P => [u, -v]))
      }
    } },
]

/** The decorative styles, without 'none' (a plain 矩形). */
export const BORDERS: readonly { id: string; name: string; family: BorderFamily }[] =
  STYLES.filter((s) => s.id !== 'none').map(({ id, name, family }) => ({ id, name, family }))
export const BORDER_IDS: readonly string[] = STYLES.map((s) => s.id)
const BY_ID = new Map(STYLES.map((s) => [s.id, s]))

export const borderName = (id: string) => BY_ID.get(id)?.name ?? ''
export const isBorder = (id: string | undefined): boolean => !!id && id !== 'none' && BY_ID.has(id)

/** A 矩形 or 圆角 that draws a 边框样式 (its 线型, 填充 and 圆角 then don't apply). */
export const bordered = (e: El): boolean =>
  e.type === 'shape' && (e.shape === 'rect' || e.shape === 'round') && isBorder(e.border)

/** The stroke and motif size a style is drawn with in a w×h box at `strokeDots`. */
export function borderMetrics(w: number, h: number, strokeDots: number) {
  const t = Math.max(1, Math.round(strokeDots) || 1)
  const S = Math.max(4, Math.min(4 * t + 8, Math.floor(Math.min(w, h) / 3)))
  return { t, S }
}

/**
 * How far the style's ink can reach in from the box edge, in whole dots (never more than half the box). One dot
 * over the drawn depth: a line's round end can ink the next pixel centre.
 */
export function borderBand(id: string, w: number, h: number, strokeDots: number): number {
  const s = BY_ID.get(id) ?? BY_ID.get('none')!
  return Math.min(Math.ceil(s.band(borderMetrics(w, h, strokeDots))) + 1, Math.floor(Math.min(w, h) / 2))
}

/** Draws style `id` filling a w×h box: 1 = ink. Unknown ids draw a plain outline. */
export function renderBorder(id: string, w: number, h: number, strokeDots: number): Bitmap1 {
  w = Math.max(0, Math.round(w) || 0)
  h = Math.max(0, Math.round(h) || 0)
  const ink = new Ink(w, h)
  if (w && h) (BY_ID.get(id) ?? BY_ID.get('none')!).draw({ W: w, H: h, ...borderMetrics(w, h, strokeDots), ink })
  return { w, h, data: ink.data }
}
