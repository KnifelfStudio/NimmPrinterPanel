// Headless-Chrome harness for dev-only smoke checks of real canvas rendering (jsdom has none).
//   const b = await launch()
//   try { await b.open('/smoke.html'); const r = await b.evaluate(() => window.__result); await b.screenshot(path) }
//   finally { await b.close() }
// Starts the Vite dev server on a free port and the installed Chrome (CHROME_PATH overrides the macOS default).
// Page console errors and uncaught exceptions are collected in `errors`.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

// A 2 × 1 black-and-white PNG.
const PIXELS = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADklEQVR4nGNgYGD4//8/AAYBAv4CSivxAAAAAElFTkSuQmCC'

/** 添加元素 → 图片: the tile opens a file picker; picks a tiny PNG and waits for the element. */
export async function addPicture(page) {
  const file = path.join(os.tmpdir(), 'niim-smoke-pixel.png')
  fs.writeFileSync(file, Buffer.from(PIXELS, 'base64'))
  const count = () => window.__store.getState().doc.elements.length
  const before = await page.evaluate(count)
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('[data-tile=image]')])
  await chooser.accept([file])
  await page.waitForFunction((n) => window.__store.getState().doc.elements.length > n, {}, before)
}

export const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const root = fileURLToPath(new URL('..', import.meta.url))

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = s.address()
    s.close(() => resolve(port))
  })
})

export async function launch({ viewport = { width: 1200, height: 800, deviceScaleFactor: 1 } } = {}) {
  const port = await freePort()
  const server = await createServer({ root, logLevel: 'warn', server: { host: '127.0.0.1', port, strictPort: true } })
  let browser
  try {
    await server.listen()
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, defaultViewport: viewport })
    const page = await browser.newPage()
    const errors = []
    page.on('dialog', d => void d.accept()) // beforeunload on an unsaved label
    page.on('pageerror', e => errors.push(String(e)))
    page.on('console', m => {
      const url = m.location()?.url
      if (m.type() === 'error' && !url?.endsWith('/favicon.ico')) errors.push(url ? `${m.text()} (${url})` : m.text())
    })
    const base = `http://127.0.0.1:${port}`
    return {
      base, browser, page, errors,
      open: path => page.goto(new URL(path, base).href, { waitUntil: 'load' }),
      // A clean profile: the autosaved draft and the settings outlive a reload.
      wipe: async () => {
        await page.goto('about:blank')
        const cdp = await page.createCDPSession()
        await cdp.send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'indexeddb,local_storage' })
        await cdp.detach()
      },
      evaluate: (fn, ...args) => page.evaluate(fn, ...args),
      waitFor: (fn, ...args) => page.waitForFunction(fn, { timeout: 15000 }, ...args),
      screenshot: (path, opts = {}) => page.screenshot({ path, ...opts }),
      close: async () => {
        try { await browser.close() } finally { await server.close() }
      },
    }
  } catch (e) {
    await browser?.close()
    await server.close()
    throw e
  }
}
