// Browser test: drives the production build (vite preview, with the production
// security headers) in headless Chrome or Edge, against the backend with faked
// Adobe APIs and a fake PostgreSQL server (backend/test/helpers/e2e-server.js),
// so it needs no credentials and reaches nothing outside the machine.
//
//   npm run build && npm run test:e2e
//
// The browser is found at CHROME_PATH, else at the usual Chrome / Chromium /
// Edge install paths. Needs the backend's packages installed (cd backend && npm ci)
// and openssl (for the fake server's certificate).
import puppeteer from 'puppeteer-core'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND_PORT = 4130
const SITE_PORT = 4173
const SITE = `http://127.0.0.1:${SITE_PORT}`

const BROWSERS = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

let failures = 0
// on GitHub Actions a failure is also written as an annotation, shown on the run's page
const annotate = (text) => { if (process.env.GITHUB_ACTIONS) console.log(`::error::${String(text).slice(0, 2000).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`) }
const check = (name, ok, detail = '') => {
  if (!ok) { failures++; annotate(`FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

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

const children = []
let browser
try {
  if (!fs.existsSync(path.join(FRONTEND, 'dist', 'index.html'))) throw new Error('No build found: run `npm run build` first.')
  const executablePath = BROWSERS.find(p => p && fs.existsSync(p))
  if (!executablePath) throw new Error('No Chrome, Chromium or Edge found: set CHROME_PATH.')

  const backend = await start('backend', process.execPath, [path.join(FRONTEND, '..', 'backend', 'test', 'helpers', 'e2e-server.js')],
    { env: { ...process.env, PORT: String(BACKEND_PORT) } }, (out) => /ready \d+/.test(out))
  children.push(backend.child)
  const pgPort = /ready (\d+)/.exec(backend.output())[1]

  const preview = await start('vite preview', process.execPath,
    [path.join(FRONTEND, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(SITE_PORT), '--strictPort'],
    { cwd: FRONTEND, env: { ...process.env, API_PROXY_TARGET: `http://127.0.0.1:${BACKEND_PORT}` } }, (out) => out.includes(String(SITE_PORT)))
  children.push(preview.child)

  const configPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aepqb-e2e-')), 'config.json')
  fs.writeFileSync(configPath, JSON.stringify({ API_KEY: 'e2e-client-id', CLIENT_SECRET: 'e2e-client-secret', SCOPES: 'openid, AdobeID', IMS_ORG: 'E2E@AdobeOrg' }))
  const password = 'e2e-direct-password'
  const connectString = `psql "sslmode=require host=127.0.0.1 port=${pgPort} dbname=dev:all user=e2e password=${password}"`

  browser = await puppeteer.launch({ executablePath, headless: true, args: process.env.CI ? ['--no-sandbox'] : [] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1400, height: 900 }) // wide enough for the Dataset Explorer panel
  const consoleErrors = []
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)) })
  page.on('pageerror', e => consoleErrors.push(`pageerror: ${e.message.slice(0, 200)}`))
  const chunks = new Set()
  page.on('response', r => { const m = /assets\/(\w+)-/.exec(r.url()); if (m) chunks.add(m[1]) })
  await page.evaluateOnNewDocument(() => {
    document.addEventListener('securitypolicyviolation', e => {
      const list = JSON.parse(sessionStorage.getItem('__csp') || '[]')
      list.push(`${e.violatedDirective} ${e.blockedURI}`)
      sessionStorage.setItem('__csp', JSON.stringify(list))
    })
  })

  const text = () => page.evaluate(() => document.body.innerText)
  const waitText = (re, timeout = 15000) => page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), { timeout }, re.source).then(() => true, () => false)
  const clickButton = (label) => page.evaluate((label) => {
    const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label && !b.disabled)
    if (b) b.click()
    return !!b
  }, label)
  const PILLS = ['Connected', 'Not connected', 'Connecting…', 'Failed']
  const pill = () => page.evaluate((labels) => labels.find(l => [...document.querySelectorAll('span,div')].some(e => e.childElementCount === 0 && e.textContent.trim() === l)), PILLS)
  const waitPill = (label, timeout = 15000) => page.waitForFunction((l) => [...document.querySelectorAll('span,div')].some(e => e.childElementCount === 0 && e.textContent.trim() === l), { timeout }, label).then(() => true, () => false)
  const clickText = (label) => page.evaluate((label) => {
    const el = [...document.querySelectorAll('body *')].find(e => e.childElementCount === 0 && e.textContent.trim() === label)
    el?.click()
    return !!el
  }, label)
  const selectSandbox = async (name) => {
    await clickButton('Disconnect')
    await waitPill('Not connected', 5000)
    await page.select('select', name)
    await clickButton('Connect')
    return waitPill('Connected')
  }
  // sign in with another org's config from another browser tab (the cookie is shared)
  const signInElsewhere = async (org) => {
    const p = await browser.newPage()
    await p.goto(SITE, { waitUntil: 'networkidle0' })
    const status = await p.evaluate(async (org) => (await fetch('/api/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ API_KEY: 'e2e-client-id', CLIENT_SECRET: 'e2e-client-secret', SCOPES: 'openid', IMS_ORG: org }),
    })).status, org)
    await p.close()
    return status
  }
  const orgField = () => page.evaluate(() => document.querySelector('input[readonly]')?.value)
  const reconnectAep = async () => {
    await (await page.$('input[type=file]')).uploadFile(configPath)
    await page.waitForFunction(() => document.querySelector('input[readonly]')?.value === 'E2E@AdobeOrg', { timeout: 15000 }).catch(() => {})
    await clickButton('Load Sandboxes')
    await page.waitForFunction(() => document.querySelector('select')?.options.length > 1, { timeout: 15000 }).catch(() => {})
    await page.select('select', 'dev')
    await clickButton('Connect')
    return waitPill('Connected')
  }
  const directStatus = () => page.evaluate(async () => (await fetch('/api/connect/direct')).status)
  // replace the active editor's SQL
  const typeSql = async (p, sql) => {
    // after a run the pane shows its results: back to the editor first
    await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Query Editor'))?.click())
    await p.waitForSelector('.cm-content', { timeout: 5000 })
    // the active query tab's editor (the other tabs' editors are hidden)
    await (await p.evaluateHandle(() => [...document.querySelectorAll('.cm-content')].find(e => e.offsetParent))).click()
    await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control')
    await p.keyboard.type(sql)
  }
  const editorText = (p) => p.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map(l => l.textContent).join('\n'))
  const tabStrip = (p) => p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map(t => (t.getAttribute('aria-selected') === 'true' ? '*' : '') + t.textContent.trim()).join(' | '))

  // ── page load under the production headers ──
  const res = await page.goto(SITE, { waitUntil: 'networkidle0' })
  const h = res.headers()
  check('page served with CSP, X-Frame-Options, nosniff', /script-src 'self'/.test(h['content-security-policy'] || '') && h['x-frame-options'] === 'DENY' && h['x-content-type-options'] === 'nosniff')
  check('theme set before first paint by theme-init.js', await page.evaluate(() => !!document.documentElement.style.colorScheme))
  check('app renders, not connected', /AEP Query/.test(await text()) && (await pill()) === 'Not connected')

  // ── AEP: upload, load sandboxes, connect ──
  await (await page.$('input[type=file]')).uploadFile(configPath)
  check('config upload verified', await waitText(/Config verified/))
  await clickButton('Load Sandboxes')
  const loaded = await page.waitForFunction(() => document.querySelector('select')?.options.length > 1, { timeout: 15000 }).then(() => true, () => false)
  check('sandboxes load', loaded)
  await page.select('select', 'dev')
  await clickButton('Connect')
  check('AEP connect', await waitPill('Connected'))
  await sleep(1000)
  check('Dataset Explorer chunk loads under the CSP', chunks.has('DatasetExplorer'), [...chunks].join(','))

  // ── reload restores the AEP connection ──
  await page.reload({ waitUntil: 'networkidle0' })
  check('after reload: AEP connection restored', await waitPill('Connected') && /Connecting to sandbox "dev"/.test(await text()))
  check('after reload: the sandbox is still selected', await page.evaluate(() => document.querySelector('select')?.value) === 'dev')

  // ── Dataset Explorer ──
  check('Dataset Explorer lists the sandbox datasets', await waitText(/3 datasets/) && /dev_orders/.test(await text()) && /dev_customers/.test(await text()))
  check('Dataset Explorer groups the profile snapshot under its merge policy, expanded', await waitText(/E2E merge policy/) && /Profile-Snapshot-Export-e2e/.test(await text()))
  await clickText('dev_orders')
  check('opening a dataset loads its schema fields', await waitText(/order_id/))
  const refreshed = await page.evaluate(() => { const b = document.querySelector('button[title="Refresh datasets"]'); b?.click(); return !!b })
  check('Refresh reloads the datasets and keeps the open schema', refreshed && await waitText(/3 datasets/) && await waitText(/order_id/))
  check('switching sandbox shows only that sandbox datasets', await selectSandbox('prod') && await waitText(/prod_orders/) && !/dev_orders/.test(await text()))
  check('switching back shows the first sandbox datasets and open schema again', await selectSandbox('dev') && await waitText(/dev_orders/) && !/prod_orders/.test(await text()) && await waitText(/order_id/))

  // ── format, then run from the editor ──
  await page.click('.cm-content')
  await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control')
  await page.keyboard.type('select 1 as one, 2 as two')
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyF'); await page.keyboard.up('Shift'); await page.keyboard.up('Control')
  await page.waitForFunction(() => (document.querySelector('.cm-content')?.innerText || '').split('\n').length > 1, { timeout: 10000 }).catch(() => {})
  const formatted = await page.evaluate(() => document.querySelector('.cm-content')?.innerText || '')
  check('Format works (formatter chunk loads under the CSP)', chunks.has('sqlFormat') && formatted.split('\n').length > 1 && /SELECT/.test(formatted), [...chunks].join(','))
  const queryResponse = page.waitForResponse(r => r.url().endsWith('/api/query'), { timeout: 15000 })
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  const q = await queryResponse
  check('the query runs (Ctrl+Enter)', q.status() === 200 && /"type":"done"/.test(await q.text()))
  check('the results grid shows the row', await waitText(/1 row · 1 col/))

  // ── a dialog keeps the keyboard: Tab stays inside, Ctrl+Enter runs nothing behind it ──
  await page.evaluate(() => document.querySelector('button[aria-label^="Explain"]')?.click())
  await page.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 5000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('[aria-modal="true"] [role="status"]'), { timeout: 10000 }).catch(() => {})
  const insideDialog = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    insideDialog.push(await page.evaluate(() => !!document.activeElement?.closest('[aria-modal="true"]')))
  }
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift')
  insideDialog.push(await page.evaluate(() => !!document.activeElement?.closest('[aria-modal="true"]')))
  check('a dialog keeps keyboard focus: Tab and Shift+Tab stay inside it', insideDialog.length === 7 && insideDialog.every(Boolean), JSON.stringify(insideDialog))
  let ranUnderDialog = false
  const onQuery = (r) => { if (r.url().endsWith('/api/query')) ranUnderDialog = true }
  page.on('request', onQuery)
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  await sleep(800)
  page.off('request', onQuery)
  await page.keyboard.press('Escape')
  const dialogClosed = await page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 5000 }).then(() => true, () => false)
  check('Ctrl+Enter inside a dialog does not run the query behind it', !ranUnderDialog && dialogClosed)

  // ── another browser tab signs in with another org: this one stops, then shows that session ──
  const otherSignIn = await signInElsewhere('OTHER@AdobeOrg')
  await typeSql(page, 'select 1 as x')
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  check('AEP: another org signed in from another browser tab — this tab is disconnected and shows that org',
    otherSignIn === 200 && await waitText(/another organization was uploaded in another browser tab/) && await waitPill('Not connected', 5000) && await waitText(/session is now for OTHER@AdobeOrg/))
  // back to this tab's own org for the rest of the test
  check('AEP: signing in again in this tab reconnects', await reconnectAep())

  // ── the session renewed in another browser tab: this tab's countdown follows it ──
  const sessionNow = () => page.evaluate(async () => (await fetch('/api/session')).json())
  const before = await sessionNow()
  await sleep(4000)
  const renewed = await signInElsewhere('E2E@AdobeOrg') // same org: a renewal
  const after = await sessionNow()
  // move this tab's clock to between the old expiry and the renewed one
  await page.evaluate((shift) => { window.__realNow = Date.now; Date.now = () => window.__realNow() + shift }, (before.expiresAt + after.expiresAt) / 2 - Date.now())
  const followed = await waitText(/session was renewed in another browser tab/, 5000)
  await page.evaluate(() => { Date.now = window.__realNow })
  check('AEP: when the countdown ends, a session renewed in another browser tab keeps this tab connected',
    renewed === 200 && after.expiresAt > before.expiresAt && followed && (await pill()) === 'Connected')

  // ── another org signed in elsewhere while this tab is NOT connected ──
  await clickButton('Disconnect')
  await waitPill('Not connected', 5000)
  await signInElsewhere('OTHER@AdobeOrg')
  // the same notice is already in the console from the check above: wait for a new one, and for the field
  const nowForOther = () => page.evaluate(() => (document.body.innerText.match(/session is now for OTHER@AdobeOrg/g) || []).length)
  const noticesBefore = await nowForOther()
  await clickButton('Load Sandboxes')
  const pickedUp = await page.waitForFunction((n) => (document.body.innerText.match(/session is now for OTHER@AdobeOrg/g) || []).length > n
    && document.querySelector('input[readonly]')?.value === 'OTHER@AdobeOrg', { timeout: 15000 }, noticesBefore).then(() => true, () => false)
  check('AEP: a tab that is not connected picks up another org signed in elsewhere, instead of refusing every request',
    pickedUp && !/Could not load sandboxes/.test(await text()), `org field: ${await orgField()}`)
  check('AEP: signing in again after that reconnects', await reconnectAep())

  // ── Re-upload Config: the same org keeps the connection and a running query; another org ends them ──
  await typeSql(page, 'select slow')
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  const slowRunning = await page.waitForSelector('button[aria-label="Cancel query"]', { timeout: 10000 }).then(() => true, () => false)
  await (await page.$('input[type=file]')).uploadFile(configPath)
  const sameOrgRenewed = await waitText(/Session renewed/)
  check('AEP: re-uploading the same org\'s config keeps the connection, the sandbox and the running query',
    slowRunning && sameOrgRenewed && (await pill()) === 'Connected' && await page.evaluate(() => document.querySelector('select')?.value) === 'dev' && !!(await page.$('button[aria-label="Cancel query"]')),
    `running ${slowRunning}, renewed ${sameOrgRenewed}, pill ${await pill()}`)
  await page.click('button[aria-label="Cancel query"]')
  await waitText(/Query cancelled|cancelled on the server/i)
  const otherOrgConfig = path.join(path.dirname(configPath), 'other-org.json')
  fs.writeFileSync(otherOrgConfig, JSON.stringify({ API_KEY: 'e2e-client-id', CLIENT_SECRET: 'e2e-client-secret', SCOPES: 'openid', IMS_ORG: 'Other@AdobeOrg' }))
  await (await page.$('input[type=file]')).uploadFile(otherOrgConfig)
  check('AEP: re-uploading another org\'s config disconnects, and says so',
    await waitText(/the new config is for another organization/) && await waitPill('Not connected', 5000) && await orgField() === 'Other@AdobeOrg')
  check('AEP: signing in with the first config again reconnects', await reconnectAep())

  // ── Forget ends the AEP session, copies included ──
  const sessionCookie = (await page.cookies(`${SITE}/api`)).find(c => c.name === 'aep_session')
  await clickButton('Disconnect')
  check('AEP disconnect', await waitPill('Not connected', 5000))
  // Forget and Upload wait while sandboxes load (the list would arrive for a session that is gone)
  const cdp = await page.createCDPSession()
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/sandboxes', requestStage: 'Response' }] })
  cdp.on('Fetch.requestPaused', ({ requestId }) => setTimeout(() => cdp.send('Fetch.continueRequest', { requestId }).catch(() => {}), 1500))
  await clickButton('Load Sandboxes')
  await sleep(300)
  const lockedWhileLoading = await page.evaluate(() => {
    const btn = (label) => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label)
    return btn('Forget')?.disabled === true && btn('Re-upload Config')?.disabled === true
  })
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Load Sandboxes'), { timeout: 10000 }).catch(() => {})
  await cdp.send('Fetch.disable'); await cdp.detach()
  check('Forget and Upload are locked while sandboxes load', lockedWhileLoading)
  await clickButton('Forget')
  await sleep(500)
  const copyStatus = await fetch(`${SITE}/api/session`, { headers: { Cookie: `aep_session=${sessionCookie?.value}` } }).then(r => r.status)
  check('Forget ends the session: a copy of the cookie is refused', !!sessionCookie && copyStatus === 401, `status ${copyStatus}`)

  // ── Direct: connect, reload, Disconnect ──
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Direct Connection').click())
  await page.type('input[placeholder^="Paste psql"], textarea[placeholder^="Paste psql"]', connectString)
  await clickButton('Fill Fields')
  check('the connect string fills the fields; the password is not logged', /filled host, port, dbName, user, password/.test(await text()) && !(await text()).includes(password))
  // a slow Connect: the mode switch stays locked until it finishes
  await page.setRequestInterception(true)
  const delayConnect = (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/connect/direct')) setTimeout(() => r.continue(), 1500)
    else r.continue()
  }
  page.on('request', delayConnect)
  await clickButton('Connect')
  await sleep(300)
  const modeLocked = await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'AEP API')?.disabled === true)
  check('Direct connect', await waitPill('Connected'))
  page.off('request', delayConnect)
  await page.setRequestInterception(false)
  check('the AEP API / Direct switch is locked while Connect is in progress', modeLocked && /Connected · 127\.0\.0\.1/.test(await text()))
  await page.reload({ waitUntil: 'networkidle0' })
  check('after reload: Direct mode and connection restored', await waitPill('Connected') && /restored after reload/.test(await text()))

  // a slow network: the clear-cookie request reaches the server late, and
  // Connect is clicked while it is still on its way
  await page.setRequestInterception(true)
  const delayDelete = (r) => {
    if (r.method() === 'DELETE' && r.url().endsWith('/api/connect/direct')) setTimeout(() => r.continue(), 2500)
    else r.continue()
  }
  page.on('request', delayDelete)
  await clickButton('Disconnect')
  await waitPill('Not connected', 5000)
  await clickButton('Connect')
  const reconnected = await waitPill('Connected')
  await sleep(3500)
  page.off('request', delayDelete)
  await page.setRequestInterception(false)
  const statusAfterRace = await directStatus()
  check('Connect right after Disconnect keeps the new connection', reconnected && statusAfterRace === 200, `reconnected ${reconnected}, cookie check ${statusAfterRace}`)

  // ── date and time values are shown exactly as the database wrote them ──
  await typeSql(page, 'select dates')
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  check('dates and timestamps show as the database wrote them (microseconds, no time-zone shift)',
    await waitText(/2024-01-01 10:00:00\.123456\b/) && !/T\d\d:\d\d:\d\d\.\d{3}Z/.test(await text()))

  // ── Query Service errors: location and SQLSTATE come from the message ──
  const runSql = async (sql) => {
    await typeSql(page, sql)
    await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  }
  await runSql('select qs_syntax')
  const located = await waitText(/Failed at line 1, column 8/)
  await clickButton('Show in editor')
  const marked = await page.waitForFunction(() => document.querySelector('.cm-sqlError')?.textContent === 'qs_syntax', { timeout: 5000 }).then(() => true, () => false)
  check('a Query Service syntax error ("line 1:8" in the message) is located, and Show in editor marks the token', located && marked)
  await runSql('select * from no_such_table')
  check('an unknown table (code 58000, real code in the message) shows SQLSTATE 42P01, and no place taken from the reformatted query',
    await waitText(/Statement failed/) && !/Failed at line/.test(await text()) && await waitText(/SQLSTATE 42P01/) && !/SQLSTATE 58000/.test(await text()))
  await runSql('select huge_failure')
  const clippedShown = await waitText(/Show more \(3,\d{3} characters\)/) && !/END_OF_MESSAGE/.test(await text())
  await clickButton(await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Show more'))?.textContent.trim()))
  const fullShown = await waitText(/END_OF_MESSAGE/) && await waitText(/Show less/)
  check('a very long error message is cut short, and Show more shows all of it', clippedShown && fullShown, `clipped ${clippedShown}, full ${fullShown}`)

  // ── with the Results tab showing, Run and Format still work on the editor as left ──
  await typeSql(page, 'select 1 as first_one;\nselect 2 as second_one;') // the cursor ends in the second statement
  const isQueryRequest = (r) => /\/api\/query(\/direct)?$/.test(r.url())
  let sent = page.waitForRequest(isQueryRequest, { timeout: 15000 })
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  const fromEditor = JSON.parse((await sent).postData()).queries
  await waitText(/1 row · 1 col/)
  sent = page.waitForRequest(isQueryRequest, { timeout: 15000 })
  await page.click('button[aria-label^="Run query"]')
  const fromResults = JSON.parse((await sent).postData()).queries
  check('Run from the Results tab runs the statement under the cursor, as from the editor (not every statement)',
    fromEditor.length === 1 && /second_one/.test(fromEditor[0]) && JSON.stringify(fromResults) === JSON.stringify(fromEditor), `${JSON.stringify(fromEditor)} then ${JSON.stringify(fromResults)}`)
  await waitText(/1 row · 1 col/)
  const beforeFormat = await editorText(page)
  await page.click('button[aria-label^="Format SQL"]')
  await page.waitForFunction((t) => [...document.querySelectorAll('.cm-content .cm-line')].map(l => l.textContent).join('\n') !== t, { timeout: 10000 }, beforeFormat).catch(() => {})
  const afterFormat = await editorText(page)
  await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control')
  check('Format from the Results tab shows the editor, and Ctrl+Z undoes it', afterFormat !== beforeFormat && /SELECT/.test(afterFormat) && await editorText(page) === beforeFormat,
    `${JSON.stringify(beforeFormat)} → ${JSON.stringify(afterFormat)} → ${JSON.stringify(await editorText(page))}`)

  // ── another browser tab connects elsewhere: this one stops instead of running there ──
  const other = await browser.newPage()
  await other.goto(SITE, { waitUntil: 'networkidle0' })
  const otherConnect = await other.evaluate(async (body) => (await fetch('/api/connect/direct', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).status, { host: '127.0.0.1', port: String(pgPort), dbName: 'other', user: 'e2e', password })
  await other.close()
  await typeSql(page, 'select 1 as x')
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  check('a connection changed in another browser tab is refused here, and this tab shows it is disconnected',
    otherConnect === 200 && await waitText(/changed in another browser tab/) && await waitPill('Not connected', 5000))
  await clickButton('Connect')
  check('Connect in this tab takes the connection back', await waitPill('Connected'))

  // ── closing a query tab with a running query cancels it, statement included ──
  const cancelBodies = []
  const onCancel = (r) => { if (r.url().endsWith('/api/query/cancel')) cancelBodies.push(r.postData() || '') }
  page.on('request', onCancel)
  await page.evaluate(() => document.querySelector('button[title="Add query tab"]')?.click())
  await typeSql(page, 'select slow')
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control')
  await waitText(/Executing query, please wait/)
  await sleep(500)
  await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].at(-1).querySelector('[title="Close tab"]')?.click())
  await sleep(1000)
  page.off('request', onCancel)
  const sentStatement = cancelBodies.some(b => { try { return JSON.parse(b).statement === 'select slow' } catch { return false } })
  check('closing a query tab while its query runs cancels it, with the running statement', sentStatement, cancelBodies.join(' | '))

  const directCookie = (await page.cookies(`${SITE}/api`)).find(c => c.name === 'aep_direct')
  await clickButton('Disconnect')
  const pillOk = await waitPill('Not connected', 5000)
  await sleep(500)
  check('Direct disconnect clears the cookie', pillOk && (await directStatus()) === 401)
  const directCopy = await fetch(`${SITE}/api/connect/direct`, { headers: { Cookie: `aep_direct=${directCookie?.value}` } }).then(r => r.status)
  check('Disconnect ends the connection: a copy of the cookie is refused', !!directCookie && directCopy === 401, `status ${directCopy}`)
  await page.reload({ waitUntil: 'networkidle0' })
  check('after reload while disconnected: stays disconnected, in Direct mode', (await pill()) === 'Not connected' && /Fill Fields/.test(await text()))

  // ── framing is refused ──
  const framer = await browser.newPage()
  await framer.setContent(`<iframe src="${SITE}" width="400" height="300"></iframe>`)
  await sleep(1500)
  const framed = await framer.frames()[1]?.evaluate(() => document.body?.innerText || '').catch(() => '')
  check('the app refuses to load inside another site\'s frame', !/AEP Query/.test(framed || ''))

  // ── storage blocked (site data disabled): the app still renders ──
  const blocked = await browser.newPage()
  const blockedErrors = []
  blocked.on('pageerror', e => blockedErrors.push(e.message))
  await blocked.evaluateOnNewDocument(() => {
    for (const name of ['sessionStorage', 'localStorage']) {
      Object.defineProperty(window, name, { get() { throw new DOMException('blocked', 'SecurityError') } })
    }
  })
  await blocked.goto(SITE, { waitUntil: 'networkidle0' })
  await sleep(500)
  const blockedText = await blocked.evaluate(() => document.body.innerText)
  check('with browser storage blocked the app still renders', /AEP Query/.test(blockedText) && blockedErrors.length === 0, blockedErrors.join(' | '))
  await blocked.close()

  // ── query tabs with the app open in two browser tabs ──
  const tabA = await browser.newPage()
  await tabA.goto(SITE, { waitUntil: 'networkidle0' })
  await tabA.evaluate(() => localStorage.removeItem('aepqe.tabs.v1'))
  await tabA.reload({ waitUntil: 'networkidle0' })
  await typeSql(tabA, 'select 1 as first_version'); await sleep(1000)
  const tabB = await browser.newPage() // opened, then left idle
  await tabB.goto(SITE, { waitUntil: 'networkidle0' })
  await tabA.bringToFront()
  await typeSql(tabA, 'select 2 as typed_later'); await sleep(1000)
  await tabA.close({ runBeforeUnload: true }); await sleep(300)
  await tabB.close({ runBeforeUnload: true }); await sleep(300) // the idle one closes last
  const tabC = await browser.newPage()
  await tabC.setViewport({ width: 1400, height: 900 })
  await tabC.goto(SITE, { waitUntil: 'networkidle0' })
  const kept = await editorText(tabC)
  check('an idle second browser tab does not overwrite SQL saved by the first', /typed_later/.test(kept), JSON.stringify(kept))
  // closing a background query tab keeps the one you are in
  for (let i = 0; i < 3; i++) await tabC.evaluate(() => document.querySelector('button[title="Add query tab"]')?.click())
  await tabC.evaluate(() => document.querySelectorAll('[role="tab"]')[0].click())
  await tabC.evaluate(() => [...document.querySelectorAll('[role="tab"]')].at(-1).querySelector('[title="Close tab"]')?.click())
  await sleep(300)
  const strip = await tabStrip(tabC)
  check('closing a background query tab keeps the current tab selected', strip.startsWith('*Query 1') && !strip.includes('Query 4'), strip)
  await tabC.close({ runBeforeUnload: true }); await sleep(300)
  // a query tab added in one browser tab survives another browser tab saving its own edits
  const tabD = await browser.newPage()
  await tabD.goto(SITE, { waitUntil: 'networkidle0' })
  const tabE = await browser.newPage()
  await tabE.goto(SITE, { waitUntil: 'networkidle0' })
  await tabE.evaluate(() => document.querySelector('button[title="Add query tab"]')?.click())
  await typeSql(tabE, 'select 9 as only_in_e'); await sleep(1000)
  await tabE.close({ runBeforeUnload: true }); await sleep(300)
  await tabD.bringToFront()
  await typeSql(tabD, 'select 1 as edited_in_d'); await sleep(1000)
  const savedTabs = await tabD.evaluate(() => JSON.parse(localStorage.getItem('aepqe.tabs.v1')).tabs.map(t => t.sql))
  await tabD.close()
  // over the limit of saved tabs: the tabs this browser tab shows are kept, and it says what was left out
  const tabG = await browser.newPage()
  await tabG.goto(SITE, { waitUntil: 'networkidle0' })
  await tabG.evaluate(() => localStorage.removeItem('aepqe.tabs.v1'))
  await tabG.reload({ waitUntil: 'networkidle0' })
  const tabH = await browser.newPage()
  await tabH.goto(SITE, { waitUntil: 'networkidle0' })
  await tabG.bringToFront()
  for (let i = 0; i < 9; i++) await tabG.evaluate(() => document.querySelector('button[title="Add query tab"]')?.click())
  await sleep(500)
  await tabH.bringToFront()
  await tabH.evaluate(() => document.querySelector('button[title="Add query tab"]')?.click())
  await typeSql(tabH, 'select 7 as only_in_h'); await sleep(1000)
  const overLimit = await tabH.evaluate(() => JSON.parse(localStorage.getItem('aepqe.tabs.v1')).tabs.map(t => t.sql))
  const overLimitNote = await tabH.evaluate(() => /Only 10 query tabs are saved: \d+ tabs? open in another browser tab (was|were) left out/.test(document.body.innerText))
  check('over the limit of 10 saved tabs, the ones open in this browser tab are kept and the rest are named in the console',
    overLimit.length === 10 && overLimit.some(s => /only_in_h/.test(s)) && overLimitNote, `${overLimit.length} saved, note: ${overLimitNote}`)
  await tabG.close(); await tabH.close()
  // ── profiles, history and theme with the app open in two browser tabs ──
  const tabF = await browser.newPage()
  await tabF.goto(SITE, { waitUntil: 'networkidle0' })
  // a query run in another browser tab shows in this tab's History panel
  await tabF.evaluate(() => {
    const all = JSON.parse(localStorage.getItem('aepqe.history.v1') || '{}')
    for (const t of Object.keys(all)) all[t].unshift({ id: 'other-tab', query: 'select 42 as from_other_tab', executedAt: Date.now(), duration: 1, rowCount: 1, status: 'success' })
    localStorage.setItem('aepqe.history.v1', JSON.stringify(all))
  })
  await page.bringToFront()
  await sleep(300)
  await page.evaluate(() => document.querySelector('button[aria-label="Query history"]')?.click())
  check('the History panel shows a query run in another browser tab', await waitText(/from_other_tab/, 5000))
  await page.keyboard.press('Escape')
  const saveProfile = async (p, host, name) => {
    await p.bringToFront()
    await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Direct Connection')?.click())
    const hostInput = await p.waitForSelector('input[placeholder^="e.g. foo"]', { timeout: 10000 })
    await hostInput.click({ clickCount: 3 }); await hostInput.type(host)
    await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save as new')?.click())
    const nameInput = await p.waitForSelector('input#direct-profile')
    await nameInput.click()
    await p.keyboard.down('Control'); await p.keyboard.press('KeyA'); await p.keyboard.up('Control')
    await nameInput.type(name)
    await p.keyboard.press('Enter')
    await p.waitForFunction((n) => (JSON.parse(localStorage.getItem('aepqe.profiles.v1') || '[]')).some(x => x.name === n), { timeout: 10000 }, name).catch(() => {})
  }
  await saveProfile(page, 'a.example', 'profile_from_first_tab')
  await saveProfile(tabF, 'b.example', 'profile_from_second_tab')
  await page.bringToFront()
  await page.waitForFunction(() => [...document.querySelectorAll('#direct-profile option')].some(o => o.textContent === 'profile_from_second_tab'), { timeout: 10000 }).catch(() => {})
  const profileNames = await page.evaluate(() => JSON.parse(localStorage.getItem('aepqe.profiles.v1')).map(p => p.name))
  const firstTabOptions = await page.evaluate(() => [...document.querySelectorAll('#direct-profile option')].map(o => o.textContent))
  check('profiles saved in two browser tabs are all kept, and each tab lists them',
    profileNames.includes('profile_from_first_tab') && profileNames.includes('profile_from_second_tab') && firstTabOptions.includes('profile_from_second_tab'), JSON.stringify(profileNames))
  // the theme follows a change made in another browser tab
  const darkBefore = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await tabF.evaluate((dark) => document.querySelector(`[data-theme-option="${dark ? 'light' : 'dark'}"]`)?.click(), darkBefore)
  await page.bringToFront()
  await page.waitForFunction((d) => document.documentElement.classList.contains('dark') !== d, { timeout: 10000 }, darkBefore).catch(() => {})
  const darkAfter = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await tabF.evaluate(() => document.querySelector('[data-theme-option="system"]')?.click())
  await tabF.close()
  check('the theme follows a change made in another browser tab', darkAfter !== darkBefore)

  check('a query tab added in another browser tab is kept when this one saves', savedTabs.some(s => /only_in_e/.test(s)) && savedTabs.some(s => /edited_in_d/.test(s)), JSON.stringify(savedTabs))

  // ── a newer build deployed while the page was open ──
  // The page's on-demand files are gone (404) and the site serves another entry
  // script: Format and the Dataset Explorer say so; the page keeps working.
  const stale = await browser.newPage()
  await stale.goto(SITE, { waitUntil: 'networkidle0' })
  await stale.evaluate(() => sessionStorage.setItem('aep_conn', JSON.stringify({ mode: 'direct' })))
  await stale.reload({ waitUntil: 'networkidle0' })
  await stale.setRequestInterception(true)
  stale.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (/^\/assets\/(DatasetExplorer|sqlFormat)-/.test(path)) return r.respond({ status: 404, contentType: 'text/plain', body: 'Not found' })
    if (path === '/' && r.resourceType() === 'fetch') {
      return r.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><script type="module" src="/assets/index-NEWBUILD.js"></script>' })
    }
    return r.continue()
  })
  await typeSql(stale, 'select 1')
  await stale.evaluate(() => document.querySelector('button[aria-label^="Format SQL"]')?.click())
  const formatNotice = await stale.waitForFunction(() => /newer version of the app was deployed/.test(document.body.innerText), { timeout: 10000 }).then(() => true, () => false)
  check('Format after a new deploy says a newer version is live, instead of blaming the connection', formatNotice)
  await stale.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'AEP API')?.click())
  const explorerNotice = await stale.waitForFunction(() => document.querySelector('aside[aria-label="Dataset Explorer"] [role="alert"]')?.textContent.includes('newer version'), { timeout: 10000 }).then(() => true, () => false)
  const pageAlive = await stale.evaluate(() => !/Something went wrong/.test(document.body.innerText) && !!document.querySelector('.cm-content'))
  check('the Dataset Explorer after a new deploy says so in its panel; the rest of the page keeps working', explorerNotice && pageAlive)
  await stale.close()

  // the explorer's file failed to load on a network error: "Try again" loads it without a reload
  const flaky = await browser.newPage()
  await flaky.goto(SITE, { waitUntil: 'networkidle0' })
  await flaky.evaluate(() => sessionStorage.setItem('aep_conn', JSON.stringify({ mode: 'direct' })))
  await flaky.reload({ waitUntil: 'networkidle0' })
  let offline = true
  await flaky.setRequestInterception(true)
  flaky.on('request', (r) => {
    if (offline && /^\/assets\/DatasetExplorer-/.test(new URL(r.url()).pathname)) return r.abort('internetdisconnected')
    return r.continue()
  })
  await flaky.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'AEP API')?.click())
  const offered = await flaky.waitForFunction(() => /check your connection and try again/.test(document.querySelector('aside[aria-label="Dataset Explorer"] [role="alert"]')?.textContent || '')
    && [...document.querySelectorAll('aside[aria-label="Dataset Explorer"] button')].some(b => b.textContent.trim() === 'Try again'), { timeout: 10000 }).then(() => true, () => false)
  offline = false
  await flaky.evaluate(() => [...document.querySelectorAll('aside[aria-label="Dataset Explorer"] button')].find(b => b.textContent.trim() === 'Try again')?.click())
  const recovered = await flaky.waitForFunction(() => !!document.querySelector('aside[aria-label="Dataset Explorer"] h2') && !document.querySelector('aside[aria-label="Dataset Explorer"] [role="alert"]'), { timeout: 10000 }).then(() => true, () => false)
  check('after a network error the Dataset Explorer offers Try again, which loads it without reloading the page', offered && recovered, `offered: ${offered}, loaded: ${recovered}`)
  await flaky.close()

  const csp = await page.evaluate(() => JSON.parse(sessionStorage.getItem('__csp') || '[]'))
  check('no Content-Security-Policy violations', csp.length === 0, csp.join(' | '))
  // 401s are expected: the reload probes and the checks after Disconnect
  const errors = consoleErrors.filter(e => !/status of 401|Failed to load resource/.test(e))
  check('no unexpected console errors', errors.length === 0, errors.join(' | '))
} catch (err) {
  failures++
  annotate(`FAIL ${err.stack || err.message}`)
  console.log(`FAIL  ${err.message}`)
} finally {
  await browser?.close()
  for (const c of children) c.kill()
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
