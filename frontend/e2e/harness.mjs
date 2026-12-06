// Shared set-up for the browser tests (run.mjs, behaviour.mjs): the production
// build served by `vite preview` (with the production security headers), the
// backend with faked Adobe APIs and a fake PostgreSQL server
// (backend/test/helpers/e2e-server.js), and headless Chrome or Edge. Nothing
// leaves the machine and no credentials are needed.
import puppeteer from 'puppeteer-core'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const BROWSERS = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

/** check(name, ok, detail) prints PASS / FAIL; on GitHub Actions a failure is also an annotation. */
export function makeChecker() {
  let failures = 0
  const annotate = (text) => { if (process.env.GITHUB_ACTIONS) console.log(`::error::${String(text).slice(0, 2000).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`) }
  const check = (name, ok, detail = '') => {
    if (!ok) { failures++; annotate(`FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`)
  }
  const fail = (err) => { failures++; annotate(`FAIL ${err.stack || err.message}`); console.log(`FAIL  ${err.message}`) }
  return { check, fail, failures: () => failures }
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms))

/** Start a child process; resolves once `ready(output so far)` is true. */
function start(name, cmd, args, opts, ready) {
  const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name} did not start:\n${out}`)), 30000)
    const onData = (d) => {
      out += d
      if (ready(out)) { clearTimeout(timer); resolve({ child, output: () => out }) }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${name} exited (${code}):\n${out}`)) })
  })
}

/**
 * Starts the backend, the preview server and the browser.
 * Returns { site, pgPort, configPath, browser, stop }; stop() ends them all.
 * Processes started before a failure are stopped through `children` by the caller's stop().
 */
export async function startStack({ backendPort, sitePort }) {
  const children = []
  let browser
  const stop = async () => {
    await browser?.close()
    for (const c of children) c.kill()
  }
  try {
    if (!fs.existsSync(path.join(FRONTEND, 'dist', 'index.html'))) throw new Error('No build found: run `npm run build` first.')
    const executablePath = BROWSERS.find(p => p && fs.existsSync(p))
    if (!executablePath) throw new Error('No Chrome, Chromium or Edge found: set CHROME_PATH.')

    const backend = await start('backend', process.execPath, [path.join(FRONTEND, '..', 'backend', 'test', 'helpers', 'e2e-server.js')],
      { env: { ...process.env, PORT: String(backendPort) } }, (out) => /ready \d+/.test(out))
    children.push(backend.child)
    const pgPort = /ready (\d+)/.exec(backend.output())[1]

    const preview = await start('vite preview', process.execPath,
      [path.join(FRONTEND, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(sitePort), '--strictPort'],
      { cwd: FRONTEND, env: { ...process.env, API_PROXY_TARGET: `http://127.0.0.1:${backendPort}` } }, (out) => out.includes(String(sitePort)))
    children.push(preview.child)

    const configPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aepqb-e2e-')), 'config.json')
    fs.writeFileSync(configPath, JSON.stringify({ API_KEY: 'e2e-client-id', CLIENT_SECRET: 'e2e-client-secret', SCOPES: 'openid, AdobeID', IMS_ORG: 'E2E@AdobeOrg' }))

    browser = await puppeteer.launch({ executablePath, headless: true, args: process.env.CI ? ['--no-sandbox'] : [] })
    return { site: `http://127.0.0.1:${sitePort}`, pgPort, configPath, browser, stop }
  } catch (err) {
    await stop()
    throw err
  }
}
