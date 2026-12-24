/**
 * Design tokens for canvas drawing. Canvas 2D can't use var(), so read the custom property from tokens.css at
 * draw time; the fallbacks (kept equal to tokens.css by tokens.test.ts) cover tests and the first paint before the
 * stylesheet applies.
 */
export const TOKEN_FALLBACK = {
  '--canvas': '#ECEEF1',
  '--guide': '#0EA5E9',
  '--danger': '#C92A2A',
  '--warn': '#D97706',
  '--warn-text': '#A35A05',
  '--checker': '#F3F4F6',
  '--text-2': '#4E5969',
  '--text-3': '#626D7B',
  '--border-strong': '#C9CDD4',
  '--accent-soft': '#FDECEC',
} as const

export type Token = keyof typeof TOKEN_FALLBACK

const cache = new Map<Token, string>()

export function tok(name: Token): string {
  const hit = cache.get(name)
  if (hit) return hit
  const v = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (v) cache.set(name, v) // only cache a real read, so a draw before the stylesheet loads doesn't pin the fallback
  return v || TOKEN_FALLBACK[name]
}
