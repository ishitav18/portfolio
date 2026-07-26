// Regenerates the self-hosted case-study snapshots in public/case-studies.
// Run with: npm run capture-case-studies
//
// Why snapshots at all: the case studies live on Notion, which sends
// `x-frame-options: SAMEORIGIN` and `frame-ancestors 'self' …notion.com`, so
// those pages can never be shown in an iframe from this domain. Instead each
// page is captured full-length and served from public/, and the modal scrolls
// the image while linking out to the live original.
//
// Re-run this whenever a Notion page changes — the snapshots do not update
// themselves.
//
// Chrome is driven over the DevTools Protocol rather than the plain
// `--screenshot` flag because we need to emulate `prefers-color-scheme: light`
// (headless otherwise inherits the OS theme and captures the page in dark
// mode, and `--blink-settings=preferredColorScheme` renders a blank page).
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

const OUT_DIR = 'public/case-studies'
const WIDTH = 1400
const CHROME_BAR = 48 // px of Notion's own UI at the top of every capture
const PORT = 9333

const CHROME_CANDIDATES = [
  `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
]

const PAGES = [
  {
    name: 'ev-charging',
    url: 'https://night-piccolo-5b2.notion.site/Redesigning-an-EV-Charging-Ecosystem-3a2585cc45a58010b937fdb69e797112',
  },
  {
    name: 'cpo-admin',
    url: 'https://night-piccolo-5b2.notion.site/CPO-Admin-Hub-Operator-Apps-3a2585cc45a5803eb72ee841a44cf519',
  },
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const chromePath = CHROME_CANDIDATES.find((p) => p && existsQuiet(p))

function existsQuiet(p) {
  try {
    statSync(p)
    return true
  } catch {
    return false
  }
}

if (!chromePath) {
  console.error('Could not find Chrome. Add its path to CHROME_CANDIDATES.')
  process.exit(1)
}

const userDataDir = await mkdtemp(path.join(tmpdir(), 'case-study-capture-'))
const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  'about:blank',
])
chrome.stderr.on('data', () => {})

let wsUrl = null
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(500)
  try {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    wsUrl = targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null
  } catch {}
}
if (!wsUrl) {
  chrome.kill()
  throw new Error('Chrome DevTools endpoint never came up')
}

const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = rej
})

let msgId = 0
const pending = new Map()
const events = []
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
  } else if (m.method) {
    events.push(m.method)
  }
}
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++msgId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))
    .result?.value

await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setEmulatedMedia', {
  media: 'screen',
  features: [{ name: 'prefers-color-scheme', value: 'light' }],
})

await mkdir(OUT_DIR, { recursive: true })

for (const page of PAGES) {
  const metrics = (height) =>
    send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })

  await metrics(1000)
  events.length = 0
  await send('Page.navigate', { url: page.url })
  for (let i = 0; i < 60 && !events.includes('Page.loadEventFired'); i++) await sleep(500)
  await sleep(4000)

  // Notion scrolls an inner container, not the document, so the document's
  // scrollHeight only ever reports the viewport. Drive the real scroller so
  // every lazy image decodes before the capture.
  const height = await evaluate(`
    (async () => {
      const sc = document.querySelector('.notion-scroller')
        || [...document.querySelectorAll('div')]
             .filter(d => d.scrollHeight > d.clientHeight + 200)
             .sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
        || document.scrollingElement
      for (let y = 0; y < sc.scrollHeight; y += 800) {
        sc.scrollTop = y
        await new Promise(r => setTimeout(r, 220))
      }
      sc.scrollTop = 0
      await new Promise(r => setTimeout(r, 600))
      return sc.scrollHeight
    })()
  `)
  await sleep(2500)

  // Lay the whole document out at once so nothing stays virtualized.
  await metrics(Math.min(Math.ceil(height), 30000))
  await sleep(3000)

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  const raw = Buffer.from(shot.data, 'base64')

  // Crop Notion's chrome off the top and the blank tail off the bottom.
  const meta = await sharp(raw).metadata()
  const { data, info } = await sharp(raw).raw().toBuffer({ resolveWithObject: true })
  const ch = info.channels
  const bg = [data[0], data[1], data[2]]
  let lastRow = CHROME_BAR
  for (let y = info.height - 1; y > CHROME_BAR; y--) {
    let hit = false
    for (let x = 0; x < info.width; x += 3) {
      const i = (y * info.width + x) * ch
      if (
        Math.abs(data[i] - bg[0]) > 6 ||
        Math.abs(data[i + 1] - bg[1]) > 6 ||
        Math.abs(data[i + 2] - bg[2]) > 6
      ) {
        hit = true
        break
      }
    }
    if (hit) {
      lastRow = y
      break
    }
  }

  const out = path.join(OUT_DIR, `${page.name}.webp`)
  await sharp(raw)
    .extract({
      left: 0,
      top: CHROME_BAR,
      width: meta.width,
      height: Math.min(meta.height - CHROME_BAR, lastRow - CHROME_BAR + 64),
    })
    .webp({ quality: 82 })
    .toFile(out)

  console.log(`${page.name}: ${meta.width}x${height} -> ${out} (${(statSync(out).size / 1024).toFixed(0)}K)`)
}

ws.close()
chrome.kill()
// Windows keeps a lock on Chrome's crash-metrics file for a moment after the
// process dies; the temp profile is disposable, so never fail the run over it.
await sleep(1500)
try {
  await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
} catch {
  // left behind in the OS temp dir; harmless
}
