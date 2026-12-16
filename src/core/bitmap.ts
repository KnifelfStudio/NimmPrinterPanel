/** 1-bit bitmap, row-major, 1 byte per dot, 1 = black. */
export type Bitmap1 = { w: number; h: number; data: Uint8Array }

const blank = (w: number, h: number): Bitmap1 => ({ w, h, data: new Uint8Array(w * h) })

/** Luminance (Rec. 601, integer weights so grey 128 is exactly 128) < threshold -> black. Alpha composites over white. */
export function fromImageData(img: { width: number; height: number; data: Uint8ClampedArray }, threshold = 128): Bitmap1 {
  const b = blank(img.width, img.height)
  const d = img.data
  for (let i = 0; i < b.data.length; i++) {
    const [r, g, bl, a] = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]]
    const lum = (299 * r + 587 * g + 114 * bl) / 1000
    b.data[i] = (lum * a + 255 * (255 - a)) / 255 < threshold ? 1 : 0
  }
  return b
}

export function mirrorH(b: Bitmap1): Bitmap1 {
  const o = blank(b.w, b.h)
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) o.data[y * b.w + x] = b.data[y * b.w + b.w - 1 - x]
  return o
}

// Clockwise, per n1-protocol-facts.md §3: P(x', y') = D(x = y', y = H-1-x'); P is H wide × W tall.
function rotate90(b: Bitmap1): Bitmap1 {
  const o = blank(b.h, b.w)
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) o.data[y * o.w + x] = b.data[(b.h - 1 - x) * b.w + y]
  return o
}

/** Clockwise rotation. 90 turns a 横向 design into the print bitmap (facts §3). */
export function rotate(b: Bitmap1, deg: 0 | 90 | 180 | 270): Bitmap1 {
  let o: Bitmap1 = { ...b, data: b.data.slice() }
  for (let i = 0; i < deg / 90; i++) o = rotate90(o) // ponytail: 270 = 3 passes; fine at label sizes
  return o
}

/**
 * Fits a PRINT bitmap (already rotated, facts §3) to the head: the cross-feed axis is x, so the result is
 * `headDots` wide and keeps `b.h` (the feed axis / label length) unchanged.
 * 1. Centre: crop when wider, pad with white when narrower. On an odd difference the source centre lands on
 *    the floor side: the extra cropped dot comes off the +x end, the extra padded dot goes on the -x end.
 * 2. Shift by `offsetDots` (calibration, rounded to whole dots): + moves ink toward +x. White fill, no clamping:
 *    ink pushed past an edge is lost. The feed-axis (y) part of the calibration offset is not handled here.
 */
export function fitToHead(b: Bitmap1, headDots: number, offsetDots: number): Bitmap1 {
  const o = blank(Math.max(0, Math.floor(headDots) || 0), b.h)
  const shift = (Math.round(offsetDots) || 0) - Math.floor((b.w - o.w) / 2) // dst x = src x + shift
  for (let y = 0; y < o.h; y++)
    for (let x = 0; x < o.w; x++) {
      const sx = x - shift
      if (sx >= 0 && sx < b.w) o.data[y * o.w + x] = b.data[y * b.w + sx]
    }
  return o
}

/**
 * Shifts a PRINT bitmap along the feed axis (y, rows) by `dy` dots, rounded: + moves ink to later rows.
 * Same size, white fill, ink pushed past an end is lost. The feed-axis half of the calibration offset.
 */
export function shiftRows(b: Bitmap1, dy: number): Bitmap1 {
  const s = Math.round(dy) || 0
  const o = blank(b.w, b.h)
  const n = b.h - Math.abs(s)
  if (n > 0) o.data.set(b.data.subarray(Math.max(0, -s) * b.w, (Math.max(0, -s) + n) * b.w), Math.max(0, s) * b.w)
  return o
}

/** Rows of 1bpp bytes, row 0 first, MSB-first (dot x -> byte x>>3, mask 0x80>>(x&7)), ceil(w/8) bytes, trailing bits 0. */
export function toPacked(b: Bitmap1): Uint8Array[] {
  return Array.from({ length: b.h }, (_, y) => {
    const row = new Uint8Array(Math.ceil(b.w / 8))
    for (let x = 0; x < b.w; x++) if (b.data[y * b.w + x]) row[x >> 3] |= 0x80 >> (x & 7)
    return row
  })
}

/**
 * An image as 1 bit, at its own size (the caller resamples to the element's dots first: dithering then scaling
 * destroys the pattern, UI spec 16.2). Alpha composites over white. 'threshold': luminance < `threshold` is black.
 * 'dither': Floyd–Steinberg, with `threshold` as a brightness bias (128 = none, higher = darker). `invert` = 反色.
 */
export function monochrome(
  img: { width: number; height: number; data: Uint8ClampedArray },
  mode: 'dither' | 'threshold', threshold: number, invert: boolean,
): Bitmap1 {
  const { width: w, height: h, data: d } = img
  const lum = new Float32Array(w * h)
  for (let i = 0; i < lum.length; i++) {
    const a = d[i * 4 + 3]
    const l = (299 * d[i * 4] + 587 * d[i * 4 + 1] + 114 * d[i * 4 + 2]) / 1000
    lum[i] = (l * a + 255 * (255 - a)) / 255
  }
  const out = blank(w, h)
  const dither = mode === 'dither'
  if (dither) for (let i = 0; i < lum.length; i++) lum[i] -= threshold - 128
  const cut = dither ? 128 : threshold
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const black = lum[i] < cut
      out.data[i] = black !== invert ? 1 : 0
      if (!dither) continue
      const err = lum[i] - (black ? 0 : 255)
      if (x + 1 < w) lum[i + 1] += (err * 7) / 16
      if (y + 1 === h) continue
      if (x > 0) lum[i + w - 1] += (err * 3) / 16
      lum[i + w] += (err * 5) / 16
      if (x + 1 < w) lum[i + w + 1] += err / 16
    }
  }
  return out
}
