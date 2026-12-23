import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TOKEN_FALLBACK } from './tokens'

describe('canvas token fallbacks', () => {
  const css = readFileSync(new URL('../ui/tokens.css', import.meta.url), 'utf8')
  it.each(Object.entries(TOKEN_FALLBACK))('%s matches tokens.css', (name, value) => {
    const m = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`))
    expect(m?.[1].toUpperCase()).toBe(value.toUpperCase())
  })
})
