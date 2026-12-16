/** Saves `blob` to the downloads folder as `name`.json. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[\\/:*?"<>|]/g, '_') || 'n1'}.json` })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** "3 天前": how long ago a template was saved (UI spec 5.2). */
export function ago(then: number, now = Date.now()): string {
  const min = Math.floor((now - then) / 60_000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  if (min < 24 * 60) return `${Math.floor(min / 60)} 小时前`
  const days = Math.floor(min / (24 * 60))
  return days < 30 ? `${days} 天前` : new Date(then).toLocaleDateString('zh-CN')
}
