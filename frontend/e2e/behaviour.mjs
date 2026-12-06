// Behaviour test: every row of docs/BEHAVIOUR_MATRIX.md that a browser can
// check — each feature through each of its entry points (toolbar button,
// keyboard shortcut in and outside the editor, Editor and Results sub-tabs)
// and in each state it can be in (connected or not, a query running, AEP or
// Direct). Check names start with the row's ID. Uses the same faked services
// as run.mjs (see harness.mjs), so it needs no credentials.
//
//   npm run build && npm run test:behaviour
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { makeChecker, sleep, startStack } from './harness.mjs'

const { check, fail, failures } = makeChecker()
// a section that throws is reported and the next one still runs
// ONLY=RUN,HIS runs just the sections whose names start with those IDs (when bisecting a failure)
const section = async (name, fn) => {
  if (process.env.ONLY && !process.env.ONLY.split(',').some(id => name.startsWith(id))) return
  console.log(`\n── ${name} ──`)
  try { await fn() } catch (err) { fail(new Error(`${name}: ${err.message}`)) }
}

let stack
try {
  stack = await startStack({ backendPort: 4131, sitePort: 4174 })
  const { site, pgPort, configPath, browser } = stack
  const page = await browser.newPage()
  await page.setViewport({ width: 1400, height: 900 })
  await browser.defaultBrowserContext().overridePermissions(site, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'aepqb-downloads-'))
  await (await page.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push(e.message.slice(0, 200)))

  // ── helpers ──
  const text = () => page.evaluate(() => document.body.innerText)
  const waitFor = (fn, arg, timeout = 10000) => page.waitForFunction(fn, { timeout }, arg).then(() => true, () => false)
  const waitText = (re, timeout = 10000) => waitFor((src) => new RegExp(src).test(document.body.innerText), re.source, timeout)
  const press = async (combo) => {
    const keys = combo.split('+')
    for (const k of keys.slice(0, -1)) await page.keyboard.down(k)
    await page.keyboard.press(keys.at(-1))
    for (const k of keys.slice(0, -1).reverse()) await page.keyboard.up(k)
  }
  // a visible, enabled button whose aria-label, title or text matches
  const button = (re) => page.evaluateHandle((src, flags) => {
    const r = new RegExp(src, flags)
    return [...document.querySelectorAll('button')].find(b => b.getClientRects().length && !b.disabled
      && [b.getAttribute('aria-label'), b.title, b.textContent.trim()].some(s => s && r.test(s))) || null
  }, re.source, re.flags)
  const click = async (re) => {
    const h = await button(re)
    const el = h.asElement()
    if (!el) throw new Error(`no enabled button ${re}`)
    await el.click()
  }
  const isDisabled = (re) => page.evaluate((src) => {
    const r = new RegExp(src)
    const b = [...document.querySelectorAll('button')].find(b => b.getClientRects().length && [b.getAttribute('aria-label'), b.title, b.textContent.trim()].some(s => s && r.test(s)))
    return b ? b.disabled : null
  }, re.source)
  const waitPill = (label, timeout = 10000) => waitFor((l) => [...document.querySelectorAll('header span, header div')].some(e => e.childElementCount === 0 && e.textContent.trim() === l), label, timeout)

  // query requests the page sends, in order: { endpoint, queries }
  const sent = []
  page.on('request', r => {
    if (r.method() === 'POST' && /\/api\/query(\/direct)?$/.test(r.url())) sent.push(JSON.parse(r.postData()).queries)
  })
  const idle = () => waitFor(() => !document.querySelector('button[aria-label="Query running…"]') && !document.querySelector('[role="dialog"] [role="status"]'), null, 15000)
  /** Runs `fn`; resolves to the queries of the request it sent (null when none within `ms`). */
  const sentBy = async (fn, ms = 4000) => {
    const n = sent.length
    await fn()
    for (let t = 0; t < ms && sent.length === n; t += 50) await sleep(50)
    const q = sent.length > n ? sent[n] : null
    await idle()
    return q
  }

  // editor
  const subTab = (name) => click(new RegExp(`^${name}`))
  const editorEl = () => page.evaluateHandle(() => [...document.querySelectorAll('.cm-content')].find(e => e.offsetParent))
  const focusEditor = async () => { await subTab('Query Editor'); await (await editorEl()).evaluate(e => e.focus()) }
  const setSql = async (sql) => {
    await subTab('Query Editor')
    await (await editorEl()).click()
    await press('Control+a')
    await page.keyboard.press('Delete')
    await page.keyboard.type(sql)
  }
  const editorText = () => page.evaluate(() => {
    const el = [...document.querySelectorAll('.cm-content')].find(e => e.closest('.hidden') === null || e.offsetParent)
    // (the placeholder of an empty editor is not text)
    return [...(el?.querySelectorAll('.cm-line') || [])].map(l => (l.querySelector('.cm-placeholder') ? '' : l.textContent)).join('\n')
  })
  const blur = () => page.evaluate(() => document.activeElement?.blur())
  const dblclick = (selector) => page.$eval(selector, e => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))

  // Run, through each entry point; `cursor` puts the editor's cursor or selection first
  const ENTRY = {
    'Ctrl+Enter in the editor':        async () => { await focusEditor(); await press('Control+Enter') },
    'Run button, Editor tab':          async () => { await subTab('Query Editor'); await click(/^Run query/) },
    'Run button, Results tab':         async () => { await subTab('Results'); await click(/^Run query/) },
    'Ctrl+Enter on the page, Results': async () => { await subTab('Results'); await blur(); await press('Control+Enter') },
  }
  const placeCursor = async (keys) => { await focusEditor(); for (const k of keys) await press(k); await blur() }

  // ── sign in (AEP) ──
  await page.goto(site, { waitUntil: 'networkidle0' })
  await (await page.$('input[type=file]')).uploadFile(configPath)
  await waitText(/Config verified/)
  await click(/^Load Sandboxes$/)
  await waitFor(() => document.querySelector('select')?.options.length > 1)
  await page.select('select', 'dev')
  await click(/^Connect$/)
  check('setup: AEP connected', await waitPill('Connected'))

  // ════ RUN ════
  await section('RUN — what Run executes, by entry point', async () => {
    await setSql('select 1 as s_one;\nselect 2 as s_two;')
    const cases = [
      ['RUN-1', 'cursor in the first statement', ['Control+Home'], ['select 1 as s_one;']],
      ['RUN-2', 'cursor in the second statement', ['Control+End'], ['select 2 as s_two;']],
      ['RUN-3', 'both statements selected', ['Control+a'], ['select 1 as s_one;', 'select 2 as s_two;']],
    ]
    for (const [id, what, keys, expected] of cases) {
      for (const [entry, run] of Object.entries(ENTRY)) {
        await placeCursor(keys)
        const q = await sentBy(run)
        check(`${id} ${what} — ${entry} runs ${expected.length === 1 ? 'that statement' : 'both, in order'}`, JSON.stringify(q) === JSON.stringify(expected), JSON.stringify(q))
      }
    }
    await setSql('select 7 as only_one')
    for (const [entry, run] of Object.entries(ENTRY)) {
      await placeCursor(['Control+Home'])
      const q = await sentBy(run)
      check(`RUN-4 one statement — ${entry} runs it`, JSON.stringify(q) === '["select 7 as only_one"]', JSON.stringify(q))
    }
  })

  await section('RUN — results of several statements', async () => {
    await setSql('select error_here;\nselect 2 as later;')
    await placeCursor(['Control+a'])
    await sentBy(ENTRY['Run button, Editor tab'])
    const t = await text()
    check('RUN-5 a failing statement does not stop the next; summary line and Success / Failed chips',
      /2 statements · 1 succeeded · 1 failed/i.test(t) && /failed/i.test(t) && /success/i.test(t), t.slice(0, 300))
    const badge = await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Results'))?.querySelector('span')?.textContent.trim())
    check('RUN-6 the Results badge counts the result sets', badge === '2 sets', badge)
  })

  await section('RUN — shortcuts inside a text field', async () => {
    await setSql('select 1 as  spaced')
    const search = 'input[placeholder="Search datasets…"]'
    await page.click(search)
    const q = await sentBy(() => press('Control+Enter'), 1500)
    await press('Control+Shift+F')
    await sleep(300)
    check('RUN-10 Ctrl+Enter and Ctrl+Shift+F in a text field (Dataset Explorer search) neither run nor format',
      q === null && await editorText() === 'select 1 as  spaced', `sent ${JSON.stringify(q)}, editor "${await editorText()}"`)
  })

  await section('RES — result states', async () => {
    const results = () => page.evaluate(() => [...document.querySelectorAll('main')].map(m => m.innerText).join(' '))
    await setSql('insert into t select 1')
    await sentBy(ENTRY['Run button, Editor tab'])
    const cmd = await results()
    check('RES-1 a statement without columns (INSERT) shows the command and the rows affected', /Query executed successfully/.test(cmd) && /INSERT · 3 rows affected/.test(cmd), cmd.slice(0, 300))

    await setSql('select 1 as before_drop;\nselect drop_connection;\nselect 3 as after_drop;')
    await placeCursor(['Control+a'])
    await sentBy(ENTRY['Run button, Editor tab'])
    const chips = await page.evaluate(() => [...document.querySelectorAll('section[aria-label^="Query "]')].map(e => e.getAttribute('aria-label')))
    const dropped = await results()
    check('RES-2 the connection drops mid-run: that statement fails and the ones after it are marked Skipped (Not executed)',
      /Success/.test(chips[0] || '') && /Failed/.test(chips[1] || '') && /Skipped/.test(chips[2] || '') && /Not executed/.test(dropped), `${JSON.stringify(chips)} ${dropped.slice(0, 200)}`)

    await setSql('select refuse_next')
    await sentBy(ENTRY['Run button, Editor tab'])
    await setSql('select 1')
    await sentBy(ENTRY['Run button, Editor tab'])
    const failed = await results()
    check('RES-3 a run that can\'t start (the database refuses the connection) shows Query failed with the reason',
      /Query failed/.test(failed) && /too many clients/.test(failed) && await waitPill('Connected'), failed.slice(0, 300))
  })

  // ════ EXPLAIN ════
  await section('EXP — Explain, by entry point', async () => {
    await setSql('select 1 as s_one;\nselect 2 as s_two;')
    for (const [id, where, keys, expected] of [
      ['EXP-1', 'Editor tab', ['Control+End'], ['EXPLAIN select 2 as s_two']],
      ['EXP-2', 'Results tab', ['Control+End'], ['EXPLAIN select 2 as s_two']],
      ['EXP-3', 'Editor tab, both selected', ['Control+a'], ['EXPLAIN select 1 as s_one', 'EXPLAIN select 2 as s_two']],
    ]) {
      await placeCursor(keys)
      await subTab(where.startsWith('Results') ? 'Results' : 'Query Editor')
      const before = await editorText()
      const q = await sentBy(() => click(/^Explain/))
      const shown = await waitFor(() => !!document.querySelector('[role="dialog"][aria-label="Explain plan"]'))
      await page.keyboard.press('Escape')
      const closed = await waitFor(() => !document.querySelector('[role="dialog"]'))
      check(`${id} Explain from the ${where} explains ${expected.length} statement(s), shows the plan, Esc closes it, the SQL is unchanged`,
        JSON.stringify(q) === JSON.stringify(expected) && shown && closed && await editorText() === before, JSON.stringify(q))
    }
  })

  // ════ FORMAT ════
  await section('FMT — Format, by entry point', async () => {
    const sql = 'select 1 as a, 2 as b from t where a = 1'
    const formatted = (s) => /\n/.test(s) && /SELECT/.test(s)
    // FMT-1 Ctrl+Shift+F in the editor, Ctrl+Z
    await setSql(sql)
    await press('Control+Shift+F')
    await waitFor(() => /SELECT/.test(document.querySelector('.cm-content')?.textContent || ''))
    const f1 = await editorText()
    await press('Control+z')
    check('FMT-1 Ctrl+Shift+F in the editor formats; Ctrl+Z undoes it', formatted(f1) && await editorText() === sql, JSON.stringify(f1))
    // FMT-2 toolbar, Editor tab
    await focusEditor(); await blur()
    await click(/^Format SQL/)
    await waitFor(() => /SELECT/.test(document.querySelector('.cm-content')?.textContent || ''))
    const f2 = await editorText()
    await press('Control+z')
    check('FMT-2 the Format button on the Editor tab formats; Ctrl+Z undoes it', formatted(f2) && await editorText() === sql, JSON.stringify(f2))
    // FMT-3 toolbar, Results tab
    await subTab('Results')
    await click(/^Format SQL/)
    await waitFor(() => /SELECT/.test(document.querySelector('.cm-content')?.textContent || ''))
    const f3 = await editorText()
    await press('Control+z')
    check('FMT-3 the Format button on the Results tab shows the editor, formatted; Ctrl+Z undoes it', formatted(f3) && await editorText() === sql, JSON.stringify(f3))
    // FMT-4 Ctrl+Shift+F outside the editor (the button announces this shortcut)
    await subTab('Results'); await blur()
    await press('Control+Shift+F')
    await waitFor(() => /SELECT/.test(document.querySelector('.cm-content')?.textContent || ''), null, 3000)
    const f4 = await editorText()
    check('FMT-4 Ctrl+Shift+F with the Results tab showing formats too (the Format button lists it as its shortcut)', formatted(f4), JSON.stringify(f4))
    if (formatted(f4)) await press('Control+z')
    // FMT-5 selection only
    await setSql('select 1 as a;\nselect 2 as b;')
    await placeCursor(['Control+Home', 'Shift+End'])
    await click(/^Format SQL/)
    await waitFor(() => /SELECT/.test(document.querySelector('.cm-content')?.textContent || ''))
    const f5 = await editorText()
    check('FMT-5 with a selection only the selection is formatted', /SELECT\n\s+1 AS a;/.test(f5) && /select 2 as b;$/.test(f5), JSON.stringify(f5))
    // FMT-6 empty
    await setSql(' ')
    await click(/^Format SQL/)
    check('FMT-6 an empty editor: the console says there is nothing to format', await waitText(/Nothing to format/))
  })

  // ════ HISTORY ════
  await section('HIS — query history', async () => {
    await setSql('select 11 as hist_one')
    await sentBy(ENTRY['Run button, Editor tab'])
    await setSql('select 12 as hist_two')
    await sentBy(ENTRY['Run button, Editor tab'])
    await setSql('select 13 as scratch')
    await click(/^Query history$/)
    const listed = await waitFor(() => [...document.querySelectorAll('button[title="Load into the active editor tab"]')].some(b => /hist_two/.test(b.textContent)))
    const n = sent.length
    await page.evaluate(() => [...document.querySelectorAll('button[title="Load into the active editor tab"]')].find(b => /hist_one/.test(b.textContent))?.click())
    // The editor component holds back a change from outside until typing pauses
    // (about 0.8 s after the last key here, which typed just before)
    await waitFor(() => [...document.querySelectorAll('.cm-content')].some(e => e.textContent === 'select 11 as hist_one'), null, 5000)
    const loaded = await editorText()
    check('HIS-1 a run appears in History; choosing it loads it into the editor without running it',
      listed && loaded === 'select 11 as hist_one' && sent.length === n && await waitText(/it has not been run/), `listed ${listed}, editor "${loaded}", requests ${sent.length - n}, logged ${/it has not been run/.test(await text())}, entries ${JSON.stringify(await page.$$eval('button[title="Load into the active editor tab"]', bs => bs.map(b => b.textContent.slice(0, 40))))}`)
    await click(/^Query history$/)
    await page.type('input[aria-label="Search query history"]', 'hist_two')
    const filtered = await page.evaluate(() => [...document.querySelectorAll('button[title="Load into the active editor tab"]')].map(b => b.textContent))
    check('HIS-2 History search filters the list', filtered.length === 1 && /hist_two/.test(filtered[0]), JSON.stringify(filtered))
    await page.click('button[aria-label="Remove from history"]')
    await page.$eval('input[aria-label="Search query history"]', e => { e.select() })
    await page.keyboard.press('Backspace')
    const afterRemove = await page.evaluate(() => [...document.querySelectorAll('button[title="Load into the active editor tab"]')].map(b => b.textContent).join('|'))
    check('HIS-3 Remove takes one entry off', !/hist_two/.test(afterRemove) && /hist_one/.test(afterRemove))
    await click(/^Clear history$/)
    // the confirm button follows "Clear all?" (the console has a Clear button of its own)
    await page.evaluate(() => [...document.querySelectorAll('span')].find(e => e.textContent.trim() === 'Clear all?')?.nextElementSibling?.click())
    const cleared = await waitFor(() => !document.querySelector('button[title="Load into the active editor tab"]'))
    check('HIS-4 Clear history (after confirming) empties the list, and the console says so', cleared && await waitText(/Query history cleared/))
    await page.keyboard.press('Escape')
  })

  // ════ TABS ════
  await section('TAB — query tabs', async () => {
    await setSql('select 21 as tab_one')
    await sentBy(ENTRY['Run button, Editor tab'])
    await click(/^Add query tab$/)
    const tabs = () => page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map(t => (t.getAttribute('aria-selected') === 'true' ? '*' : '') + t.textContent.trim()))
    let strip = await tabs()
    check('TAB-1 + adds a tab and selects it, with an empty editor', strip.length === 2 && strip[1].startsWith('*') && await editorText() === '', JSON.stringify(strip))
    await setSql('select 22 as tab_two')
    const q = await sentBy(ENTRY['Ctrl+Enter in the editor'])
    check('TAB-2 Run in a tab runs that tab\'s SQL only', JSON.stringify(q) === '["select 22 as tab_two"]', JSON.stringify(q))
    await page.evaluate(() => document.querySelectorAll('[role="tab"]')[0].click())
    await subTab('Query Editor')
    const kept = await editorText()
    await subTab('Results')
    check('TAB-3 switching back keeps the first tab\'s SQL and results', kept === 'select 21 as tab_one' && /1 row · 1 col/.test(await text()), kept)
    // keyboard
    await page.focus('[role="tab"][aria-selected="true"]')
    await page.keyboard.press('ArrowRight')
    strip = await tabs()
    check('TAB-4 Arrow keys move between tabs', strip[1].startsWith('*'), JSON.stringify(strip))
    // rename
    await page.keyboard.press('F2')
    await page.waitForSelector('input[aria-label="Tab name"]')
    await page.keyboard.type('Renamed')
    await page.keyboard.press('Enter')
    strip = await tabs()
    check('TAB-5 F2 renames a tab', strip[1].includes('Renamed'), JSON.stringify(strip))
    await dblclick('[role="tab"][aria-selected="true"]')
    await page.waitForSelector('input[aria-label="Tab name"]')
    await page.keyboard.type('Ignored')
    await page.keyboard.press('Escape')
    strip = await tabs()
    check('TAB-6 double-click opens rename; Esc keeps the old name', strip[1].includes('Renamed') && !strip.join().includes('Ignored'), JSON.stringify(strip))
    await dblclick('[role="tab"][aria-selected="true"]')
    await page.waitForSelector('input[aria-label="Tab name"]')
    await press('Control+a'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter')
    strip = await tabs()
    check('TAB-7 an empty name restores "Query N"', strip[1].includes('Query 2'), JSON.stringify(strip))
    // close
    await page.evaluate(() => document.querySelectorAll('[role="tab"]')[1].querySelector('button[title="Close tab"]').click())
    strip = await tabs()
    check('TAB-8 × closes a tab; the last tab has no ×', strip.length === 1 && !(await page.$('[role="tab"] button[title="Close tab"]')), JSON.stringify(strip))
    for (let i = 0; i < 9; i++) await click(/^Add query tab$/)
    strip = await tabs()
    check('TAB-9 at 10 tabs the + button is gone', strip.length === 10 && !(await button(/^Add query tab$/)).asElement(), `${strip.length} tabs`)
    for (let i = 0; i < 9; i++) await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].at(-1).querySelector('button[title="Close tab"]').click())
  })

  // ════ EXPLORER ════
  await section('XPL — Dataset Explorer', async () => {
    await page.type('input[placeholder="Search datasets…"]', 'orders')
    await sleep(300)
    const tree = await page.evaluate(() => document.querySelector('[role="tree"]')?.innerText || '')
    check('XPL-1 search shows only matching datasets', /dev_orders/.test(tree) && !/dev_customers/.test(tree))
    await page.focus('input[placeholder="Search datasets…"]')
    await page.keyboard.press('ArrowDown')
    const inTree = await page.evaluate(() => !!document.activeElement?.closest('[role="tree"]'))
    // walk to the dataset row and copy it with C
    for (let i = 0; i < 6; i++) {
      const sel = await page.evaluate(() => { const t = document.querySelector('[role="tree"]'); return document.getElementById(t?.getAttribute('aria-activedescendant'))?.textContent || '' })
      if (/dev_orders/.test(sel)) break
      await page.keyboard.press('ArrowDown')
    }
    await page.keyboard.press('ArrowRight')
    const expanded = await waitText(/order_id/)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('c')
    const toast = await waitText(/Copied/)
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
    check('XPL-2 ↓ from search enters the tree; → expands the dataset (schema loads); C copies its table name', inTree && expanded && toast && clip === 'dev_orders', `in tree ${inTree}, expanded ${expanded}, copied "${clip}"`)
    await page.evaluate(() => navigator.clipboard.writeText(''))
    await page.hover('[role="treeitem"][aria-level="1"]')
    await page.evaluate(() => [...document.querySelectorAll('button[aria-label="Copy table name"], button[title="Copy table name"]')][0]?.click())
    await sleep(300)
    check('XPL-3 the copy icon copies the table name', await page.evaluate(() => navigator.clipboard.readText()) === 'dev_orders')
    // array fields: the tree shows the plain name, the copied path addresses the first element
    const row = (name) => page.evaluateHandle((n) => [...document.querySelectorAll('[role="treeitem"]')]
      .find(r => [...r.querySelectorAll('span')].some(s => s.textContent === n)) || null, name)
    if (!(await row('order_id')).asElement()) await (await row('dev_orders')).asElement().click()
    await waitText(/order_id/)
    await (await row('lines')).asElement().click()
    const sku = await waitFor(() => [...document.querySelectorAll('[role="treeitem"] span')].some(s => s.textContent === 'sku'))
    const copyPath = async (p) => {
      await page.evaluate(() => navigator.clipboard.writeText(''))
      await page.evaluate((t) => document.querySelector(`button[title="${t}"]`)?.click(), `Copy ${p}`)
      await sleep(200)
      return page.evaluate(() => navigator.clipboard.readText())
    }
    const skuPath = await copyPath('lines[0].sku')
    const tagsPath = await copyPath('tags[0][0]')
    const tagsType = await page.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')]
      .find(r => [...r.querySelectorAll('span')].some(s => s.textContent === 'tags'))?.querySelector('span[title^="Type:"]')?.title)
    check('XPL-7 array fields: a field inside an array of objects copies as lines[0].sku; an array of arrays as tags[0][0], typed array<array<string>>',
      sku && skuPath === 'lines[0].sku' && tagsPath === 'tags[0][0]' && tagsType === 'Type: array<array<string>>', `sku ${sku}, "${skuPath}", "${tagsPath}", ${tagsType}`)
    await click(/^Collapse Dataset Explorer$/)
    const rail = await waitFor(() => !document.querySelector('input[placeholder="Search datasets…"]')?.getClientRects().length)
    await click(/^Expand Dataset Explorer$/)
    await sleep(400)
    const kept = await page.$eval('input[placeholder="Search datasets…"]', e => e.value)
    check('XPL-4 collapsing to the rail and expanding keeps the search', rail && kept === 'orders', `rail ${rail}, search "${kept}"`)
    await page.click('button[title="Clear search"]')
  })

  await section('XPL — groups, badges, search and keyboard', async () => {
    const rows = () => page.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')].map(r => r.textContent.trim()))
    const active = () => page.evaluate(() => {
      const t = document.querySelector('[role="tree"]')
      const el = document.getElementById(t?.getAttribute('aria-activedescendant'))
      return el ? { text: el.textContent.trim(), expanded: el.getAttribute('aria-expanded') } : null
    })
    // fold the dataset XPL-7 opened, so every row fits on screen
    if ((await rows()).some(t => t.startsWith('order_id'))) {
      await page.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')].find(r => r.textContent.trim().startsWith('dev_orders'))?.click())
      await sleep(200)
    }
    const r = await rows()
    const order = ['Profile Enabled', 'dev_orders', 'Non Profile Enabled', 'dev_customers', 'Profile Snapshots', 'E2E merge policy',
      'Profile-Snapshot-Export-e2e', 'System', 'Journeys', 'Segment Snapshot', 'Segmentdefinition-Snapshot-e2e']
    const at = order.map(o => r.findIndex(t => t.startsWith(o)))
    check('XPL-8 datasets sit in their groups, in order: Profile Enabled, Non Profile Enabled, Profile Snapshots (under the merge policy), System, Segment Snapshot',
      at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), JSON.stringify(r))
    const policy = r.find(t => t.startsWith('E2E merge policy')) || ''
    check('XPL-9 record counts are formatted, merge policies show their DEFAULT and EDGE ACTIVE badges',
      r.some(t => t === 'dev_orders1,234,567') && /Default/.test(policy) && /Edge Active/.test(policy), `${policy}; ${r.find(t => t.startsWith('dev_orders'))}`)

    await page.type('input[placeholder="Search datasets…"]', 'MERGE')
    await sleep(300)
    const s = await rows()
    const mark = await page.evaluate(() => [...document.querySelectorAll('[role="tree"] mark')].map(m => m.textContent))
    check('XPL-10 search matches merge policy names, case-insensitively: the policy\'s snapshots show, others don\'t; the match is highlighted and the group counts matches / total',
      s.some(t => t.startsWith('Profile-Snapshot-Export-e2e')) && !s.some(t => t.startsWith('dev_orders')) && mark.includes('merge') && s.some(t => t.startsWith('Profile Snapshots') && /1 \/ 1$/.test(t)),
      `${JSON.stringify(s)} marks ${JSON.stringify(mark)}`)
    await page.click('button[title="Clear search"]')
    await sleep(200)

    await page.focus('input[placeholder="Search datasets…"]')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End'); const end = await active()
    await page.keyboard.press('Home'); const home = await active()
    await page.keyboard.press('Enter'); const closed = await active(); const hidden = !(await rows()).some(t => t.startsWith('dev_orders'))
    await page.keyboard.press('Space'); const opened = await active()
    await page.keyboard.press('ArrowDown'); const child = await active()
    await page.keyboard.press('ArrowLeft'); const parent = await active()
    await page.keyboard.press('PageDown'); const paged = await active()
    check('XPL-11 tree keys: End / Home go to the last / first row; Enter collapses, Space expands; ← on a closed row jumps to its parent; PgDn moves down',
      /^Segmentdefinition-Snapshot-e2e/.test(end?.text) && /^Profile Enabled/.test(home?.text) && closed?.expanded === 'false' && hidden
        && opened?.expanded === 'true' && /^dev_orders/.test(child?.text) && /^Profile Enabled/.test(parent?.text) && !/^Profile Enabled/.test(paged?.text || 'Profile Enabled'),
      JSON.stringify({ end, home, closed, hidden, opened, child, parent, paged }))
  })

  // ════ AEP CONNECTION ════
  await section('CON — AEP connection states', async () => {
    const collapsed = !(await page.$('input[type=file] ~ *')) || !(await isDisabled(/^AEP API$/) === false)
    await click(/^Expand configuration$/)
    const locks = {
      mode: await isDisabled(/^Direct Connection$/),
      forget: await isDisabled(/^Forget$/),
      sandbox: await page.$eval('select', s => s.disabled),
    }
    check('CON-1 while connected: the card is collapsed; once expanded, the mode switch, Forget and the sandbox picker are locked',
      collapsed && locks.mode === true && locks.forget === true && locks.sandbox, JSON.stringify(locks))
    await click(/^Collapse configuration$/)
    await click(/^Disconnect$/)
    check('CON-2 Disconnect from the collapsed card disconnects', await waitPill('Not connected'))
    const runDisabled = await isDisabled(/^Run query/)
    await setSql('select 1')
    const q = await sentBy(async () => { await blur(); await press('Control+Enter') }, 1500)
    check('CON-3 not connected: Run is disabled and Ctrl+Enter says so instead of running', runDisabled === true && q === null && await waitText(/Not connected\. Please connect first/))
    const explainDisabled = await isDisabled(/^Explain/)
    check('CON-4 not connected: Explain is disabled', explainDisabled === true)
    await click(/^Connect$/)
    await waitPill('Connected')
    // let the Dataset Explorer finish reloading first: a request of its own after
    // the session ends would report it before Run does
    await page.waitForNetworkIdle({ idleTime: 300, timeout: 10000 })
    // the session ends on the server: the next query says so and the page resets
    await page.evaluate(() => fetch('/api/session', { method: 'DELETE' }))
    await sentBy(ENTRY['Run button, Editor tab'])
    check('CON-5 a session ended on the server: the next Run reports it and the page shows Not connected',
      await waitText(/Credential session expired/) && await waitPill('Not connected'))
    // bad configs, in a second browser tab (they don't change the session)
    const p2 = await browser.newPage()
    await p2.goto(site, { waitUntil: 'networkidle0' })
    const dir = path.dirname(configPath)
    const wrong = path.join(dir, 'wrong.json')
    fs.writeFileSync(wrong, JSON.stringify({ API_KEY: 'k', CLIENT_SECRET: 'wrong', SCOPES: 'openid', IMS_ORG: 'E2E@AdobeOrg' }))
    await (await p2.$('input[type=file]')).uploadFile(wrong)
    const rejected = await p2.waitForFunction(() => /Config rejected: Adobe IMS rejected the credentials/.test(document.body.innerText), { timeout: 10000 }).then(() => true, () => false)
    const broken = path.join(dir, 'broken.json')
    fs.writeFileSync(broken, '{ not json')
    await (await p2.$('input[type=file]')).uploadFile(broken)
    const parseError = await p2.waitForFunction(() => /Failed to parse config/.test(document.body.innerText), { timeout: 10000 }).then(() => true, () => false)
    check('CON-6 a config Adobe IMS rejects, and a file that isn\'t JSON, are refused with a message', rejected && parseError)
    await p2.close()
    await (await page.$('input[type=file]')).uploadFile(configPath)
    await waitText(/Config verified|Session renewed/)
  })

  // ════ DIRECT ════
  await section('DIR — Direct Connection', async () => {
    await click(/^Direct Connection$/)
    const connectString = `psql "sslmode=require host=127.0.0.1 port=${pgPort} dbname=dev:all user=e2e password=pw"`
    await page.type('input[placeholder^="Paste psql"]', connectString)
    await page.keyboard.press('Enter')
    const filled = await page.evaluate(() => [...document.querySelectorAll('input[type="text"]')].map(i => i.value).join('|'))
    check('DIR-1 Enter in the connect string box fills the fields', filled.includes('127.0.0.1') && filled.includes('dev:all') && filled.includes('e2e'), filled)
    // profiles
    await click(/^Save as new$/)
    await page.$eval('input[placeholder="Profile name"]', e => { e.select() }) // a name is suggested
    await page.keyboard.type('Local test')
    await click(/^Save profile$/)
    const saved = await page.evaluate(() => [...document.querySelectorAll('option')].some(o => o.textContent === 'Local test'))
    const userInput = 'input[placeholder="username"]'
    await page.$eval(userInput, e => { e.focus(); e.select() })
    await page.keyboard.type('someone_else')
    const updateEnabled = (await isDisabled(/^Update$/)) === false
    await page.select('#direct-profile', await page.$eval('#direct-profile', s => [...s.options].find(o => o.textContent === 'Local test').value))
    const pwd = await page.$eval('input[placeholder="••••••"]', e => e.value)
    const user = await page.$eval(userInput, e => e.value)
    check('DIR-2 Save as new keeps a profile; editing a field enables Update; choosing the profile fills the fields and clears a password typed for another user',
      saved && updateEnabled && user === 'e2e' && pwd === '', `saved ${saved}, update ${updateEnabled}, user ${user}, password cleared ${pwd === ''}`)
    await click(/^Rename$/)
    await page.$eval('input[placeholder="Profile name"]', e => { e.select() })
    await page.keyboard.type('Local renamed')
    await click(/^Rename$/)
    const renamed = await page.evaluate(() => [...document.querySelectorAll('option')].some(o => o.textContent === 'Local renamed'))
    await click(/^Delete$/)
    await click(/^Delete$/)
    const deleted = await page.evaluate(() => ![...document.querySelectorAll('option')].some(o => /Local/.test(o.textContent)))
    check('DIR-3 Rename and Delete (after confirming) change the saved profile', renamed && deleted, `renamed ${renamed}, deleted ${deleted}`)
    // refused login
    await page.$eval(userInput, e => { e.focus(); e.select() })
    await page.keyboard.type('reject')
    await click(/^Connect$/)
    check('DIR-4 refused credentials: Connection failed with the database\'s reason, pill Failed', await waitText(/Connection failed: .*password authentication failed/) && await waitPill('Failed'))
    await page.$eval(userInput, e => { e.focus(); e.select() })
    await page.keyboard.type('e2e')
    await click(/^Connect$/)
    await waitPill('Connected')
    await click(/^Expand configuration$/)
    const locked = await page.evaluate(() => ['input[placeholder="username"]', 'input[placeholder="dbname"]', 'input[placeholder="••••••"]'].every(s => document.querySelector(s)?.disabled))
    check('DIR-5 while connected the fields are locked', locked)
    await click(/^Collapse configuration$/)
  })

  await section('CAN — Cancel, by entry point (plain PostgreSQL: the statement is stopped)', async () => {
    const startSlow = async () => {
      await setSql('select slow')
      await subTab('Query Editor')
      await click(/^Run query/)
      return waitFor(() => !!document.querySelector('button[aria-label="Query running…"]'))
    }
    // RUN-7 a second Run while one runs is ignored
    let running = await startSlow()
    const n = sent.length
    await focusEditor(); await press('Control+Enter')
    await blur(); await press('Control+Enter')
    await sleep(800)
    check('RUN-7 a second Run (Ctrl+Enter in or outside the editor) while a query runs is ignored', running && sent.length === n, `${sent.length - n} extra request(s)`)
    await click(/^Cancel query$/)
    check('CAN-1 the toolbar Cancel stops the statement on the server', await waitText(/Cancelled on the server/, 15000))
    running = await startSlow()
    await subTab('Results')
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel query')?.click())
    check('CAN-2 Cancel query in the Results panel stops it too', running && await waitText(/Cancelled on the server/, 15000))
    running = await startSlow()
    await click(/^Disconnect$/)
    const stopped = await waitFor(() => !document.querySelector('button[aria-label="Query running…"]'), null, 15000)
    check('CAN-3 Disconnect while a query runs stops it and disconnects', running && stopped && await waitPill('Not connected'))
  })

  // ════ RESULTS GRID ════ (Direct)
  await section('GRD — results grid', async () => {
    await click(/^Connect$/)
    await waitPill('Connected')
    await setSql('select grid')
    await sentBy(ENTRY['Run button, Editor tab'])
    const pager = () => page.evaluate(() => [...document.querySelectorAll('span[aria-live="polite"]')].map(s => s.textContent).join('|'))
    const firstCol = () => page.evaluate(() => [...document.querySelectorAll('tbody tr')].map(r => r.querySelector('td')?.textContent))
    check('GRD-1 250 rows arrive, shown 100 to a page', /Showing rows 1–100 of 250/.test(await pager()), await pager())
    await click(/^Next page$/); const p2 = await pager()
    await click(/^Last page$/); const p3 = await pager()
    await click(/^First page$/); const p1 = await pager()
    check('GRD-2 Next / Last / First page', /101–200/.test(p2) && /201–250/.test(p3) && /1–100/.test(p1), `${p2} ${p3} ${p1}`)
    const header = (name) => page.evaluateHandle((n) => [...document.querySelectorAll('th button')].find(b => b.textContent.trim() === n), name)
    await (await header('id')).asElement().click()
    const asc = (await firstCol())[0]
    await (await header('id')).asElement().click()
    const desc = (await firstCol())[0]
    await (await header('id')).asElement().click()
    const none = (await firstCol())[0]
    check('GRD-3 a header click sorts ascending, then descending, then not at all', asc === '1' && desc === '250' && none === '1',
      `${asc} ${desc} ${none}; headers ${JSON.stringify(await page.$$eval('th button', bs => bs.map(b => b.textContent.trim())))}; first row ${JSON.stringify(await page.$$eval('tbody tr:first-child td', ts => ts.map(t => t.textContent.slice(0, 10))))}`)
    // filter grp = a
    await page.click('button[aria-label="Filter grp"]')
    await click(/^None$/)
    await page.evaluate(() => [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith('a'))?.querySelector('input').click())
    await click(/^Done$/)
    const filteredPager = await pager()
    const chip = !!(await page.$('button[aria-label="Remove filter on grp"]'))
    check('GRD-4 a value filter keeps the matching rows, shows a chip and "filtered from"', /84 rows of 250/.test(filteredPager) && chip, filteredPager)
    // hide note, sort id descending, then export / copy what is shown
    await click(/^Columns — /)
    await page.evaluate(() => [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'note')?.querySelector('input').click())
    await page.keyboard.press('Escape')
    await (await header('id')).asElement().click()
    await (await header('id')).asElement().click()
    for (const f of fs.readdirSync(downloads)) fs.rmSync(path.join(downloads, f))
    await click(/^Download CSV/)
    let csv = ''
    for (let t = 0; t < 50 && !csv; t++) { await sleep(100); const f = fs.readdirSync(downloads).find(n => n.endsWith('.csv')); if (f) csv = fs.readFileSync(path.join(downloads, f), 'utf8') }
    const lines = csv.replace(/^﻿/, '').trim().split(/\r\n/)
    check('GRD-5 Download CSV gives the rows as shown: visible columns, filtered, sorted', lines[0] === 'id,grp,long_text,doc' && lines.length === 85 && lines[1].startsWith('250,a,'), `${lines.length} lines, header ${lines[0]}, first ${lines[1]?.slice(0, 12)}`)
    await click(/^Copy 84 rows/)
    await sleep(300)
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/) // Windows' clipboard gives CRLF
    check('GRD-6 Copy gives the same rows, tab-delimited', copied[0] === 'id\tgrp\tlong_text\tdoc' && copied.length === 85 && copied[1].startsWith('250\ta\t'), `${copied.length} lines: ${JSON.stringify(copied.slice(0, 2).map(l => l.slice(0, 40)))}`)
    await page.click('button[aria-label="Remove filter on grp"]')
    // value viewer: click a long value, double-click a short one, JSON as a tree
    await page.click('button[aria-label^="View full value of long_text, row 1"]')
    const longShown = await waitFor(() => /long value long value long value long value long value \d+/.test(document.querySelector('[role="dialog"]')?.textContent || ''))
    await page.keyboard.press('Escape')
    await page.evaluate(() => { const td = document.querySelector('tbody tr td'); td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    const shortShown = await waitFor(() => /^Value of id, row 1/.test(document.querySelector('[role="dialog"]')?.getAttribute('aria-label') || ''))
    await page.keyboard.press('Escape')
    await page.click('button[aria-label^="View full value of doc, row 1"]')
    const tree = await waitFor(() => !!document.querySelector('[role="dialog"] [role="radiogroup"][aria-label="View as"]'))
    await page.keyboard.press('Escape')
    check('GRD-7 the value viewer opens from a click on a long value, a double-click on any value, and shows JSON as a tree; Esc closes it', longShown && shortShown && tree, `long ${longShown}, short ${shortShown}, tree ${tree}`)
    // resize by keyboard, reset; pin first column
    const width = () => page.evaluate(() => document.querySelector('table colgroup col')?.style.width)
    const w0 = await width()
    await page.focus('[aria-label="Resize id (arrow keys)"]')
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
    const w1 = await width()
    await click(/^Columns — /)
    await click(/Reset widths/)
    const w2 = await width()
    const pinnedBefore = await page.$$eval('.pinned-col', els => els.length)
    await page.evaluate(() => [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Pin first column')?.querySelector('input').click())
    const pinnedAfter = await page.$$eval('.pinned-col', els => els.length)
    await page.keyboard.press('Escape')
    check('GRD-8 ← / → on a column edge resize it, Reset widths undoes it; Pin first column toggles the pinned column',
      w1 !== w0 && /px$/.test(w1 || '') && w2 === w0 && pinnedBefore > 0 && pinnedAfter === 0, `widths ${w0} → ${w1} → ${w2}, pinned ${pinnedBefore} → ${pinnedAfter}`)

    // Contains… text filter
    await page.click('button[aria-label="Filter long_text"]')
    await page.type('input[aria-label="Show rows where long_text contains"]', 'VALUE 250')
    await click(/^Done$/)
    const containsRows = await firstCol()
    const containsPager = await pager()
    check('GRD-14 the Contains… filter keeps the rows whose text contains it, ignoring case', containsRows.length === 1 && containsRows[0] === '250' && /of 250/.test(containsPager), `${JSON.stringify(containsRows)} ${containsPager}`)
    await page.click('button[aria-label="Remove filter on long_text"]')

    // column picker: Show all (note was hidden for GRD-5)
    await click(/^Columns — /)
    const searchSmall = !!(await page.$('input[aria-label="Find a column"]'))
    await click(/^Show all$/)
    await page.keyboard.press('Escape')
    const headers = await page.$$eval('th button', bs => bs.map(b => b.textContent.trim()).filter(Boolean))

    // value viewer: expand / collapse all, the JSON text view, copy
    await page.click('button[aria-label^="View full value of doc, row 1"]')
    await waitFor(() => !!document.querySelector('[role="dialog"]'))
    const dialogText = () => page.evaluate(() => document.querySelector('[role="dialog"]')?.innerText || '')
    await click(/^Collapse all$/); const collapsedText = await dialogText()
    await click(/^Expand all$/); const expandedText = await dialogText()
    await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] [role="radio"]')].find(b => b.textContent.trim() === 'JSON')?.click())
    const raw = await page.evaluate(() => document.querySelector('[role="dialog"] pre')?.textContent || '')
    await page.evaluate(() => navigator.clipboard.writeText(''))
    await click(/^Copy value/)
    await sleep(300)
    const copiedValue = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') // Windows' clipboard gives CRLF
    await page.keyboard.press('Escape')
    check('GRD-16 the value viewer: Collapse all / Expand all fold the tree; JSON shows the formatted text; Copy copies it',
      !/"x"|\bx\b/.test(collapsedText.split('nested')[1] || '') && /x/.test(expandedText.split('nested')[1] || '') && /"nested": \{/.test(raw) && copiedValue === raw,
      `collapsed ${JSON.stringify(collapsedText.slice(-80))}, expanded ${JSON.stringify(expandedText.slice(-80))}, raw ${JSON.stringify(raw.slice(0, 60))}, copied same ${copiedValue === raw}`)

    // the column picker's search, on a result with more than 8 columns
    await setSql('select wide')
    await sentBy(ENTRY['Run button, Editor tab'])
    await click(/^Columns — /)
    await page.type('input[aria-label="Find a column"]', 'C1')
    const listed = await page.evaluate(() => [...document.querySelectorAll('label')]
      .filter(l => l.getClientRects().length && l.querySelector('input[type="checkbox"]')).map(l => l.textContent.trim()).filter(t => t !== 'Pin first column'))
    await page.keyboard.press('Escape')
    check('GRD-15 Show all brings back hidden columns; past 8 columns the picker has a search, which lists the matching ones (ignoring case)',
      headers.includes('note') && !searchSmall && JSON.stringify(listed) === '["c1","c10","c11","c12"]', `headers ${JSON.stringify(headers)}, search with 5 columns ${searchSmall}, listed ${JSON.stringify(listed)}`)
  })

  // ════ SANDBOX NAME TYPED BY HAND ════
  // A credential that may not list sandboxes (the fake one with CLIENT_SECRET
  // "nosandbox": refused Sandbox Management everywhere, Query Service and
  // Catalog in "prod"; allowed in "dev"), in a browser context of its own.
  await section('MAN — sandbox name typed by hand', async () => {
    const ctx = await browser.createBrowserContext()
    try {
      const p = await ctx.newPage()
      await p.setViewport({ width: 1400, height: 900 })
      p.on('pageerror', e => pageErrors.push(e.message.slice(0, 200)))
      const restrictedConfig = path.join(path.dirname(configPath), 'restricted.json')
      fs.writeFileSync(restrictedConfig, JSON.stringify({ API_KEY: 'e2e-client-id', CLIENT_SECRET: 'nosandbox', SCOPES: 'openid, AdobeID', IMS_ORG: 'E2E@AdobeOrg' }))
      const pWait = (fn, arg, timeout = 10000) => p.waitForFunction(fn, { timeout }, arg).then(() => true, () => false)
      const pText = (re, timeout) => pWait((src) => new RegExp(src).test(document.body.innerText), re.source, timeout)
      const pPill = (label) => pWait((l) => [...document.querySelectorAll('header span, header div')].some(e => e.childElementCount === 0 && e.textContent.trim() === l), label)
      const pButton = (label) => p.evaluateHandle((l) => [...document.querySelectorAll('button')].find(b => b.getClientRects().length
        && [b.getAttribute('aria-label'), b.title, b.textContent.trim()].includes(l)) || null, label)
      const pClick = async (label) => {
        const el = (await pButton(label)).asElement()
        if (!el) throw new Error(`no button "${label}"`)
        await el.click()
      }
      const field = '#aep-sandbox-name'
      const typeName = async (name) => {
        await p.click(field, { clickCount: 3 })
        await p.evaluate((f) => { const i = document.querySelector(f); i.select() }, field)
        await p.keyboard.press('Backspace')
        await p.type(field, name)
      }
      const state = () => p.evaluate((f) => {
        const i = document.querySelector(f)
        const connect = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Connect')
        return { field: !!i, value: i?.value, disabled: i?.disabled, select: !!document.querySelector('select'), connectDisabled: connect?.disabled ?? null,
          error: document.getElementById('aep-sandbox-name-error')?.textContent || '' }
      }, field)
      const logLines = () => p.evaluate(() => document.body.innerText)

      await p.goto(site, { waitUntil: 'networkidle0' })
      await (await p.$('input[type=file]')).uploadFile(restrictedConfig)
      await pText(/Config verified/)
      await pClick('Load Sandboxes')
      const refused = await pText(/not allowed to list sandboxes/)
      const hinted = await pText(/You can still connect by typing the sandbox name\./)
      const s1 = await state()
      check('MAN-1 Load Sandboxes refused (no View Sandboxes permission): the error stays, says the name can be typed, and a Sandbox name field replaces the picker',
        refused && hinted && s1.field && !s1.select && s1.connectDisabled === true, JSON.stringify({ refused, hinted, ...s1 }))

      await p.type(field, ' Dev')
      const s2 = await state()
      await typeName('dev_1')
      const s3 = await state()
      check('MAN-2 what is typed is lower-cased; a name with other characters shows the rule and Connect stays disabled',
        s2.value === 'dev' && s2.connectDisabled === false && s3.value === 'dev_1' && /lowercase letters, digits and hyphens/.test(s3.error) && s3.connectDisabled === true,
        JSON.stringify({ s2, s3 }))

      await typeName('nope')
      await pClick('Connect')
      const notFound = await pText(/Connection failed: Sandbox "nope" was not found in this organization/)
      const failedPill = await pPill('Failed')
      await typeName('prod')
      await pClick('Connect')
      const noQs = await pText(/Connection failed: User is missing required permissions to use Query Service API/)
      check('MAN-3 an unknown sandbox says it was not found; a sandbox the credential can\'t use says why', notFound && failedPill && noQs, JSON.stringify({ notFound, failedPill, noQs }))

      await typeName('dev')
      await p.keyboard.press('Enter')
      const connected = await pPill('Connected')
      const typedLog = await pText(/Connecting to sandbox "dev" \(entered by hand\)/)
      const tenantLog = await pText(/Tenant: \S+ \(from the Query Service host\)/)
      const tenantField = await p.evaluate(() => [...document.querySelectorAll('input[readonly]')].map(i => i.value))
      const explorer = await pText(/dev_orders/, 15000)
      check('MAN-4 Enter connects with the typed name: the console says it was typed, Tenant is filled from the Query Service host, the Dataset Explorer loads',
        connected && typedLog && tenantLog && tenantField.filter(Boolean).length === 2 && explorer, JSON.stringify({ connected, typedLog, tenantLog, tenantField: tenantField.map(Boolean), explorer }))

      // a query runs in the typed sandbox
      const editor = await p.evaluateHandle(() => [...document.querySelectorAll('.cm-content')].find(e => e.offsetParent))
      await editor.asElement().click()
      await p.keyboard.type('select 1')
      const runReq = p.waitForRequest(r => r.method() === 'POST' && /\/api\/query$/.test(r.url()), { timeout: 5000 }).catch(() => null)
      await p.keyboard.down('Control'); await p.keyboard.press('Enter'); await p.keyboard.up('Control')
      const req = await runReq
      const ran = await pText(/Query executed|Showing rows|1 row/)
      check('MAN-5 a query runs in the typed sandbox', !!req && JSON.parse(req.postData()).SANDBOX_NAME === 'dev' && ran, `sandbox ${req && JSON.parse(req.postData()).SANDBOX_NAME}, ran ${ran}`)

      await pClick('Expand configuration')
      const s4 = await state()
      const pick = await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Pick from list')?.disabled)
      check('MAN-6 while connected the name field and Pick from list are locked', s4.disabled === true && pick === true, JSON.stringify({ ...s4, pick }))

      await p.reload({ waitUntil: 'networkidle0' })
      const back = await pPill('Connected')
      const s5 = await state()
      check('MAN-7 a reload reconnects to the typed sandbox (the list is still refused)', back && s5.field && s5.value === 'dev', JSON.stringify({ back, ...s5 }))

      await (await p.$('input[type=file]')).uploadFile(restrictedConfig)
      const renewed = await pText(/Session renewed/)
      const kept = await pPill('Connected')
      const s6 = await state()
      check('MAN-8 re-uploading the same org\'s config keeps the typed sandbox and the connection', renewed && kept && s6.value === 'dev', JSON.stringify({ renewed, kept, ...s6 }))

      await pClick('Disconnect')
      await pPill('Not connected')
      const suggestions = await p.evaluate(() => [...document.querySelectorAll('#aep-recent-sandboxes option')].map(o => o.value))
      const listAttr = await p.$eval(field, i => i.getAttribute('list'))
      check('MAN-9 a typed name that connected is offered again (recent names for the organization)', JSON.stringify(suggestions) === '["dev"]' && listAttr === 'aep-recent-sandboxes', JSON.stringify({ suggestions, listAttr }))

      await pClick('Pick from list')
      await pText(/Load sandboxes failed/)
      await sleep(300)
      const s7 = await state()
      const again = await pText(/You can still connect by typing the sandbox name\./)
      check('MAN-10 Pick from list loads the list again; still refused, the name field stays', s7.field && !s7.select && again, JSON.stringify({ ...s7, again }))

      await pClick('Forget')
      await pText(/Credentials cleared/)
      const s8 = await state()
      check('MAN-11 Forget clears the typed sandbox and goes back to the picker', !s8.field && s8.select, JSON.stringify(s8))
      if (!(await logLines()).length) throw new Error('page empty')
    } finally {
      await ctx.close()
    }
  })

  // ════ SESSION EXPIRY ════
  // The countdown runs on the browser's clock, so moving that clock forward
  // reaches the warning and the end of the 1-hour session in seconds. A browser
  // context of its own keeps this session apart from the one above.
  await section('CON — session expiry (the browser clock moved forward)', async () => {
    const ctx = await browser.createBrowserContext()
    try {
      const p = await ctx.newPage()
      await p.setViewport({ width: 1400, height: 900 })
      p.on('pageerror', e => pageErrors.push(e.message.slice(0, 200)))
      // Date and Date.now() run `e2e.clockOffset` ms ahead (kept across reloads)
      await p.evaluateOnNewDocument(() => {
        const RealDate = Date
        const off = () => { try { return Number(sessionStorage.getItem('e2e.clockOffset')) || 0 } catch { return 0 } }
        class ShiftedDate extends RealDate {
          constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off()) }
          static now() { return RealDate.now() + off() }
        }
        window.Date = ShiftedDate
      })
      const setClock = (offset) => p.evaluate((ms) => sessionStorage.setItem('e2e.clockOffset', String(ms)), offset)
      const pWait = (fn, arg, timeout = 10000) => p.waitForFunction(fn, { timeout }, arg).then(() => true, () => false)
      const pText = (re, timeout) => pWait((src) => new RegExp(src).test(document.body.innerText), re.source, timeout)
      const pPill = (label) => pWait((l) => [...document.querySelectorAll('header span, header div')].some(e => e.childElementCount === 0 && e.textContent.trim() === l), label)
      const pClick = async (label) => {
        const el = (await p.evaluateHandle((l) => [...document.querySelectorAll('button')].find(b => b.getClientRects().length && !b.disabled && b.textContent.trim() === l) || null, label)).asElement()
        if (!el) throw new Error(`no button "${label}"`)
        await el.click()
      }
      const warning = () => p.evaluate(() => [...document.querySelectorAll('[role="alert"]')].some(a => /Session expires in/.test(a.textContent)))
      const expiresAt = () => p.evaluate(() => fetch('/api/session').then(r => r.json()).then(d => d.expiresAt))

      await p.goto(site, { waitUntil: 'networkidle0' })
      await (await p.$('input[type=file]')).uploadFile(configPath)
      await pText(/Config verified/)
      await pClick('Load Sandboxes')
      await pWait(() => document.querySelector('select')?.options.length > 1)
      await p.select('select', 'dev')
      await pClick('Connect')
      if (!await pPill('Connected')) throw new Error('did not connect')
      const first = await expiresAt()

      // 9½ minutes left
      await setClock(first - 570000 - Date.now())
      const shown = await pWait(() => [...document.querySelectorAll('[role="alert"]')].some(a => /Session expires in 9:/.test(a.textContent)))
      const timer = await p.evaluate(() => document.querySelector('[role="timer"]')?.textContent || '')
      const timerTone = () => p.evaluate(() => document.querySelector('[role="timer"]')?.className.match(/bg-(amber|rose|white)/)?.[1])
      const amber = await timerTone()
      await pClick('Dismiss')
      const dismissed = await pWait(() => ![...document.querySelectorAll('[role="alert"]')].some(a => /Session expires in/.test(a.textContent)))
      await p.reload({ waitUntil: 'networkidle0' })
      await pPill('Connected')
      await sleep(2500)
      const again = await warning()
      check('CON-15 10 minutes before the end the warning shows once: dismissed, it stays away after a reload',
        shown && /9:\d\d/.test(timer) && dismissed && !again, `shown ${shown}, timer "${timer}", dismissed ${dismissed}, after reload ${again}`)

      // the warning again (as in a new browser tab), then Renew session with the same config
      await p.evaluate(() => sessionStorage.removeItem('aepqe.sessionWarned'))
      await p.reload({ waitUntil: 'networkidle0' })
      await pPill('Connected')
      const back = await pWait(() => [...document.querySelectorAll('[role="alert"]')].some(a => /Session expires in/.test(a.textContent)))
      await setClock(0) // the renewed session starts now
      await sleep(1100)
      const [chooser] = await Promise.all([p.waitForFileChooser({ timeout: 5000 }), pClick('Renew session')])
      await chooser.accept([configPath])
      const renewed = await pText(/Session renewed/)
      const gone = !(await warning())
      const kept = await p.$eval('select', s => s.value) === 'dev' && await pPill('Connected')
      const second = await expiresAt()
      check('CON-15 Renew session uploads the config again: the warning goes, the sandbox and connection stay, the session is longer',
        back && renewed && gone && kept && second > first, `warning ${back}, renewed ${renewed}, gone ${gone}, kept ${kept}, later ${second > first}`)

      // the countdown's colour: plain, then amber in the last 10 minutes, red in the last 2
      const plain = await timerTone()
      await setClock(second - 90000 - Date.now())
      await sleep(1500)
      const red = await timerTone()
      check('CON-17 the countdown is plain, amber in the last 10 minutes and red in the last 2', plain === 'white' && amber === 'amber' && red === 'rose', `${plain} ${amber} ${red}`)

      // past the end, not renewed anywhere
      await setClock(second + 5000 - Date.now())
      const ended = await pText(/Credential session expired/)
      const reset = await pPill('Not connected')
      const timerGone = await pWait(() => !document.querySelector('[role="timer"]'))
      const runOff = await p.evaluate(() => [...document.querySelectorAll('button')].find(b => /^Run query/.test(b.getAttribute('aria-label') || b.title || ''))?.disabled)
      check('CON-14 the countdown ends without a renewal: the page resets and asks for the config',
        ended && reset && timerGone && runOff === true, `logged ${ended}, not connected ${reset}, timer gone ${timerGone}, Run disabled ${runOff}`)
    } finally {
      await ctx.close()
    }
  })

  // ════ THEME, CONSOLE ════
  await section('THM / LOG — theme and console', async () => {
    await page.click('[role="radio"][aria-label="Dark theme"]')
    const dark = await page.evaluate(() => document.documentElement.style.colorScheme)
    await page.reload({ waitUntil: 'networkidle0' })
    const afterReload = await page.evaluate(() => document.documentElement.style.colorScheme)
    await page.click('[role="radio"][aria-label="Light theme"]')
    const light = await page.evaluate(() => document.documentElement.style.colorScheme)
    check('THM-1 Dark applies, survives a reload; Light switches back', dark === 'dark' && afterReload === 'dark' && light === 'light', `${dark} ${afterReload} ${light}`)
    // System follows the OS, also when the OS setting changes while the page is open
    const scheme = () => page.evaluate(() => document.documentElement.style.colorScheme)
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
    await page.click('[role="radio"][data-theme-option="system"]')
    const sysDark = await scheme()
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
    await sleep(200)
    const sysLight = await scheme()
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
    await page.reload({ waitUntil: 'networkidle0' })
    const sysReload = await scheme()
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: '' }])
    await page.click('[role="radio"][aria-label="Light theme"]')
    check('THM-2 System follows the OS setting, as it changes and after a reload', sysDark === 'dark' && sysLight === 'light' && sysReload === 'dark', `${sysDark} ${sysLight} ${sysReload}`)
    await waitText(/Still connected|expired/)
    await click(/^Clear$/)
    const cleared = await waitFor(() => !/Still connected|expired/.test(document.body.innerText))
    check('LOG-1 Clear empties the console', cleared)
  })

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
} catch (err) {
  fail(err)
} finally {
  await stack?.stop()
}
console.log(failures() ? `\n${failures()} FAILED` : '\nall passed')
process.exit(failures() ? 1 : 0)
