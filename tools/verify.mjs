// Runs the built game in headless Chrome: checks gameplay through the real page, looks for WebGL
// errors, measures GPU frame time and saves screenshots. No npm dependencies.
// Usage: node tools/verify.mjs <output-folder>
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from './serve.mjs'

const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p))
const WIDTH = 1600
const HEIGHT = 900
const out = process.argv[2] ?? 'build/shots'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function launch(flags = []) {
  if (!CHROME) throw new Error('Chrome or Edge not found; set CHROME to its path.')
  const profile = await mkdtemp(join(tmpdir(), 'drive-verify-'))
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${WIDTH},${HEIGHT}`,
    '--ignore-gpu-blocklist', ...flags, 'about:blank'])
  const endpoint = await new Promise((resolve, reject) => {
    let log = ''
    child.stderr.on('data', (data) => {
      log += data
      const match = log.match(/ws:\/\/\S+/)
      if (match) resolve(match[0])
    })
    child.once('exit', () => reject(new Error(`Browser exited early:\n${log}`)))
  })
  const close = async () => {
    const gone = new Promise((resolve) => child.once('exit', resolve))
    child.kill()
    await gone
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  return { origin: new URL(endpoint).host, close }
}

/** A DevTools connection to one fresh tab. */
async function openPage(origin, url) {
  const target = await (await fetch(`http://${origin}/json/new?about:blank`, { method: 'PUT' })).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  const waiting = new Map()
  const problems = []
  let id = 0
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id)
      waiting.delete(message.id)
      message.error ? reject(new Error(message.error.message)) : resolve(message.result)
    } else if (message.method === 'Runtime.exceptionThrown') {
      problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    } else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
      problems.push(message.params.args.map((a) => a.description ?? a.value).join(' '))
    } else if (message.method === 'Log.entryAdded' && ['error', 'warning'].includes(message.params.entry.level)) {
      problems.push(message.params.entry.text)
    }
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable'].map((m) => send(m)))
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url })
  for (let i = 0; i < 300 && (await run('document.body?.dataset.phase ?? "loading"')) === 'loading' && !(await run('!!window.game')); i++) await sleep(50)
  if (!(await run('!!window.game'))) throw new Error(`Game did not start: ${problems.join('\n')}`)
  const state = () => run('({ phase: document.body.dataset.phase, score: Number(document.querySelector("[data-score]").textContent.replace(/,/g, "")) })')
  return {
    problems, run, state,
    /** Polls until the phase shows up, so a busy GPU only delays the check. */
    waitFor: async (phase) => {
      for (let i = 0; i < 100 && (await state()).phase !== phase; i++) await sleep(50)
      return state()
    },
    steps: (seconds) => run(`for (let i = 0; i < ${Math.round(seconds * 60)}; i++) game.frame(1 / 60)`),
    shot: async (name) => writeFile(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
    hold: (code) => send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: code }),
    release: (code) => send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: code }),
    speed: () => run('Number(document.querySelector("[data-speed]").textContent)'),
    key: async (code) => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, code, key: code })
    },
  }
}

const failures = []
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures.push(label)
}

/** Repeatable frames for comparing stages. */
async function screenshots(origin, base) {
  const page = await openPage(origin, `${base}/?step&seed=7`)
  await page.steps(1.5)
  await page.shot('street')
  await page.steps(2.2)
  await page.run('game.input(0)')
  await page.steps(0.2)
  await page.shot('lane-change')
  await page.run('game.input(6)')
  await page.steps(0.1)
  await page.shot('headlights-off')
  check('no WebGL errors', (await page.run('game.gl.getError()')) === 0)
  check('no page errors while stepping', page.problems.length === 0, page.problems.join(' | ').slice(0, 600))
}

/** Counts what one frame submits, to prove that repeated objects are instanced. */
async function drawCalls(origin, base) {
  const page = await openPage(origin, `${base}/?step&seed=7`)
  const { calls, instances } = await page.run(`(() => {
    const gl = game.gl, arrays = gl.drawArrays.bind(gl), instanced = gl.drawArraysInstanced.bind(gl)
    const total = { calls: 0, instances: 0 }
    gl.drawArrays = (...a) => { total.calls++; arrays(...a) }
    gl.drawArraysInstanced = (...a) => { total.calls++; total.instances += a[3]; instanced(...a) }
    game.frame(1 / 60)
    return total
  })()`)
  check('repeated objects are instanced', instances > calls * 15, `${instances} objects in ${calls} draw calls`)
}

/**
 * GPU cost of a frame; `readPixels` forces each batch to finish. Measures full resolution, then lets
 * the game react to those times as a 60 Hz display would show them, and measures again.
 */
async function timing(origin, base) {
  const page = await openPage(origin, `${base}/?step&seed=7`)
  const result = await page.run(`(() => {
    const gl = game.gl, pixel = new Uint8Array(4)
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const flush = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    const measure = () => {
      const samples = []
      for (let n = 0; n < 7; n++) {
        const start = performance.now()
        for (let i = 0; i < 12; i++) game.frame(1 / 240)
        flush()
        samples.push((performance.now() - start) / 12)
      }
      return samples.sort((a, b) => a - b)[3]
    }
    for (let i = 0; i < 30; i++) game.frame(1 / 60)
    flush()
    const full = measure()
    let settled = full
    for (let round = 0; round < 6 && settled > 16.6; round++) {
      for (let i = 0; i < 30; i++) game.frame(Math.ceil(settled / 16.67) / 60)
      settled = measure()
    }
    return { full, settled, gpu: gl.getParameter(info.UNMASKED_RENDERER_WEBGL).split(',')[1] }
  })()`)
  check('frame fits in 16.6 ms', result.settled < 16.6,
    `${result.full.toFixed(1)} ms at ${WIDTH}x${HEIGHT}, ${result.settled.toFixed(1)} ms at the adapted scale,${result.gpu}`)
}

/** Boost through the real page, clock and keyboard. */
async function boost(origin, base) {
  const page = await openPage(origin, `${base}/?seed=7`)
  // The display clock keeps running, so these waits stay well before the first possible crash.
  await page.hold('KeyW')
  await page.hold('ArrowUp')
  await page.release('KeyW')
  await sleep(1800)
  const fast = await page.speed()
  check('boost lasts until the last key is released', fast > 90, `${fast} km/h`)
  await page.run('dispatchEvent(new Event("blur"))')
  await sleep(1200)
  const slow = await page.speed()
  check('losing focus ends the boost', slow < fast - 8, `${slow} km/h`)
}

/** Plays through the real page with the real clock and keyboard. */
async function gameplay(origin, base) {
  const page = await openPage(origin, `${base}/?seed=7`)
  await sleep(700)
  const early = await page.state()
  check('the run starts and scores distance', early.phase === 'playing' && early.score > 0, JSON.stringify(early))
  await page.key('Escape')
  const paused = await page.waitFor('paused')
  await sleep(400)
  check('Escape pauses', paused.phase === 'paused' && (await page.state()).score === paused.score)
  await page.key('Escape')
  await page.key('KeyA')
  check('Escape resumes', (await page.waitFor('playing')).phase === 'playing')
  await page.key('KeyR')
  check('R does nothing during a run', (await page.state()).score >= paused.score)
  for (let i = 0; i < 400 && (await page.state()).phase !== 'over'; i++) await page.run('for (let i = 0; i < 10; i++) game.frame(1 / 60)')
  const over = await page.state()
  check('a collision ends the run', over.phase === 'over', JSON.stringify(over))
  await sleep(1000)
  await page.shot('game-over')
  await page.key('KeyR')
  const again = await page.waitFor('playing')
  check('R restarts', again.phase === 'playing' && again.score < over.score, JSON.stringify(again))
  check('no page errors during play', page.problems.length === 0, page.problems.join(' | ').slice(0, 600))
}

await mkdir(out, { recursive: true })
const server = await serve()
// On a laptop with two GPUs this times the dedicated one as well; elsewhere it repeats the first.
const dedicated = await launch(['--force_high_performance_gpu', '--use-angle=d3d11'])
try {
  await timing(dedicated.origin, `http://127.0.0.1:${server.address().port}`)
} finally {
  await dedicated.close()
}
const browser = await launch()
try {
  const base = `http://127.0.0.1:${server.address().port}`
  // Timing runs alone so the other pages do not compete for the GPU.
  await timing(browser.origin, base)
  await Promise.all([screenshots, drawCalls, gameplay].map((run) => run(browser.origin, base)))
  // Chrome stops the display clock of tabs behind the newest one, so real-time checks take turns.
  await boost(browser.origin, base)
} finally {
  await browser.close()
  server.close()
}
process.exit(failures.length ? 1 : 0)
