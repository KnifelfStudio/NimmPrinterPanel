import { expect, it } from 'vitest'
import { ago } from './download'

it('ago', () => {
  const now = 1_000_000_000_000
  const min = 60_000
  expect([0, 5, 130, 3 * 24 * 60].map((m) => ago(now - m * min, now))).toEqual(['刚刚', '5 分钟前', '2 小时前', '3 天前'])
  expect(ago(now - 60 * 24 * 60 * min, now)).toMatch(/\d{4}\/\d+\/\d+/)
})
