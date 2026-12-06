# Open items

Last review: 2026-12-06, after the open-item fixes
(see [IMPROVEMENTS.md §6.2](IMPROVEMENTS.md#62-open-item-fixes-2026-12-06)).

No open bugs or security issues; one accepted trade-off is left. Items 1–11 were deployed in
`6082d4b` and `5e9d003`, items 12–15 in `a8cb02f`, all checked on the live site; items 16–18
in `144d5cc` / `6ae9e81`; items 19–20 in `87ea638`; items 21–23 in `bf934f5`; item 24 in `2feb877`; items 25–32 came
from a full read of the whole codebase after that, deployed in `debd4e6`; items 33–40 came from a
second full read after `debd4e6`, deployed in `9e024fd`; items 41–43 came from the review after
that, deployed in `e3086b4`; items 44–46 came from a full read after `e3086b4`, deployed in
`6213251`; items 47–49 came from the review after that, deployed in `cc4b2e8`; items 50–52 came
from the review after that, deployed in `d4b9ea6`; items 53–55 came from a full read after that, deployed in
`28c8a55`; the review after that found no bugs (see "Review after `28c8a55`" below); items 56–58
came from a browser walk-through of the live site with real credentials after `74e61e8`, deployed
in `c056c0d` / `8abb93f`; items 59–63 came from a full read and walk-through after that, deployed
in `9f45876`; items 64–65 came from reading the files that read had left out, deployed in
`953fd15`; item 66 came from the full read after that, deployed in `bc988c5`; item 67 came from the
review after that, deployed in `3e2e58e`; items 68–69 came from building the behaviour matrix
([BEHAVIOUR_MATRIX.md](BEHAVIOUR_MATRIX.md)) after that, deployed in `362eda8`; the review after
that found no bugs and automated five more rows of the matrix, and so did the one after `dc4fa9a`,
which added 11 rows for README promises the matrix had missed (see its last sections). Item 70
is a requested change: typing the sandbox name when the credential can't list sandboxes.

| # | Item | Kind | Effort | Status |
|---|------|------|--------|--------|
| 1 | Unused `@vercel/node` dev dependency causes audit warnings | Housekeeping | S | **Done** |
| 2 | Confirm Vercel's function time limit matches the query time limits | Configuration | — | **Done** — 300 s confirmed |
| 3 | Tabs and query history stay in browser storage after **Forget** | Privacy | S | **Won't do** — decided 2026-12-06 |
| 4 | A failed Cancel can show other people's SQL in the console | Privacy | S | **Done** |
| 5 | A copied session cookie keeps working until it expires | Security | M | **Done** |
| 6 | Very large runs can hold many rows in browser memory | Robustness | S | **Done** |
| 7 | The browser tests aren't in CI | Testing | M | **Done** — passing on GitHub |
| 8 | Vercel deploys even when CI fails | Process | S | **Done** — Deployment Checks |
| 9 | Check `/api/*` still works on the first deployment without `backend/vercel.json` | Deployment | — | **Done** |
| 10 | Ending sessions adds one Redis call per API request | Performance (trade-off) | — | Accepted |
| 11 | Frontend lint warnings in older code | Code quality | S | **Done** |
| 12 | SQL over 100 KB failed with a bare "HTTP 413" | Functionality | S | **Done** |
| 13 | A Direct query without a JSON body crashed the route (500) | Robustness | S | **Done** |
| 14 | Bad requests and unknown `/api` paths got HTML error pages | API consistency | S | **Done** |
| 15 | `X-Powered-By: Express` sent on every response | Security hygiene | S | **Done** |
| 16 | Some IPv6 forms of private addresses passed the Direct Connection check | Security (defense in depth) | S | **Done** |
| 17 | Nested block comments split statements in the wrong place on plain PostgreSQL | Functionality | S | **Done** |
| 18 | An unreachable Redis logged one error per request | Operations | S | **Done** |
| 19 | Format refused Query Service SQL with `/*` inside a comment | Functionality | S | **Done** |
| 20 | `.gitignore` missed common names for credential files | Hygiene | S | **Done** |
| 21 | A malformed session cookie gave 500 on every session route, Forget included | Robustness | S | **Done** |
| 22 | The page went blank when the browser blocked site storage; no error boundary | Robustness | S | **Done** |
| 23 | Three AEP routes didn't check the sandbox name | API consistency | S | **Done** |
| 24 | **Copy** put query data on the clipboard without formula protection | Security | S | **Done** |
| 25 | Dates and timestamps shown wrong: microseconds lost, and the wrong day on a server outside UTC | Data accuracy | S | **Done** |
| 26 | Two open app tabs overwrote each other's saved SQL | Data loss | M | **Done** |
| 27 | Closing a background query tab switched to another tab | Functionality | S | **Done** |
| 28 | Connecting in one browser tab silently moved another tab's queries to that connection | Safety | M | **Done** |
| 29 | Connection fields stayed editable while Connect was in progress | Functionality | S | **Done** |
| 30 | Re-uploading another org's config while connected left queries running | Functionality | S | **Done** |
| 31 | The console kept every line, slowing long sessions | Performance | S | **Done** |
| 32 | A statement-timeout cancel could stop the next statement | Robustness | S | **Done** |
| 33 | A tab not connected got stuck after another browser tab signed in to another org | Functionality | S | **Done** |
| 34 | Switching mode while Connect was in progress marked the new mode connected | Safety | S | **Done** |
| 35 | A query tab added in one browser tab was lost when another browser tab saved | Data loss | M | **Done** |
| 36 | Forget or Upload while sandboxes loaded showed the old org's list | Functionality | S | **Done** |
| 37 | Closing a query tab didn't cancel a running Query Service `INSERT INTO` / CTAS | Functionality | S | **Done** |
| 38 | Calls to Adobe's APIs had no time limit | Robustness | S | **Done** |
| 39 | A session renewed in another browser tab still expired in this one | Functionality | S | **Done** |
| 40 | Copy in the results grid failed silently on plain http | Functionality | S | **Done** |
| 41 | Saved Direct profiles were lost with the app open in two browser tabs | Data loss | S | **Done** |
| 42 | The History panel didn't show queries run in another browser tab | Functionality | S | **Done** |
| 43 | A theme change in one browser tab didn't reach the others | Cosmetic | S | **Done** |
| 44 | The sign-in rate limit counted sign-ins that succeeded | Functionality | S | **Done** |
| 45 | Load Sandboxes read only the first page (200) of the sandbox list | Functionality | S | **Done** |
| 46 | Two browser tabs could save profiles under the same name | Data | S | **Done** |
| 47 | Tab moved focus out of a dialog to the page behind it | Accessibility | S | **Done** |
| 48 | Ctrl+Enter inside a dialog ran the query behind it | Functionality | S | **Done** |
| 49 | IMPROVEMENTS.md §2.4 described the rate limit as it was before the shared store | Docs | S | **Done** |
| 50 | After a deploy, an open page blamed the connection when Format or the Dataset Explorer failed to load, and the explorer took the whole page down | Functionality | S | **Done** |
| 51 | `backend/.env.example` said every credential check counts towards the rate limit | Docs | S | **Done** |
| 52 | `.gitignore` missed `.env.*` files other than `.env.local` and `.env.production` | Security | S | **Done** |
| 53 | A sign-in taken off the rate-limit counter after its window ended left a counter at -1 with no expiry | Security | S | **Done** |
| 54 | Past 10 query tabs across two browser tabs, the ones a browser tab added itself were left out of the saved copy | Data | S | **Done** |
| 55 | After a network error the Dataset Explorer could only be brought back by reloading the page | Functionality | S | **Done** |
| 56 | With Query Service, a SQL error was never located: no line and column, no **Show in editor**, no mark in the editor | Functionality | S | **Done** |
| 57 | Unknown tables and columns were reported as SQLSTATE 58000, a server failure (HTTP 500), instead of an error in the SQL | Functionality | S | **Done** |
| 58 | A very long error message (Query Service can echo the whole statement) filled the result panel and the console | Usability | S | **Done** |
| 59 | The real SQLSTATE was read from the first "SQLSTATE: …" in a message, which could be the user's SQL echoed back | Functionality | S | **Done** |
| 60 | Any "line L:C" in an error message was taken for a place, e.g. a user's own RAISE EXCEPTION text on plain PostgreSQL | Functionality | S | **Done** |
| 61 | Query Service sends `binary` columns as NULL; nothing said so | Docs | S | **Done** |
| 62 | An error panel left expanded with Show more stayed expanded for the next long message | Usability | S | **Done** |
| 63 | Query history that browser storage held in a damaged form stopped every later history save | Robustness | S | **Done** |
| 64 | Sorting put bigints past 2^53 (and long decimals) out of order when they differed only in their last digits | Functionality | S | **Done** |
| 65 | A postgres:// URI with an IPv6 address filled the host as `[::1]`, which Connect refused | Functionality | S | **Done** |
| 66 | Run, Ctrl+Enter or Explain with the Results tab showing ran every statement in the editor, not the one under the cursor | Functionality | S | **Done** |
| 67 | Re-uploading the same org's config while connected disconnected the tab and cancelled its running queries without saying so | Functionality | S | **Done** |
| 68 | Ctrl+Shift+F did nothing outside the editor, although the Format button gives it as its shortcut | Functionality | S | **Done** |
| 69 | A short JSON value in a text column didn't open with a click, as a JSON cell does | Functionality | S | **Done** |
| 70 | A credential without the View Sandboxes permission couldn't connect at all: the sandbox name can now be typed | Functionality (requested change) | M | **Done** |

---

## Resolved

### 1. Unused dev dependencies

`@vercel/node` and the legacy `backend/vercel.json` it belonged to are removed: Vercel
deploys from the root `vercel.json` (`services`). The remaining audit findings came from
`nodemon` (through `minimatch`), so `npm run dev` now uses Node's built-in
`node --watch` instead. `npm audit` reports **0 vulnerabilities** in both apps, including
dev dependencies.

### 2. Vercel's function time limit

Project → Settings → Functions shows a default maximum duration of **300 s**, the value
`QUERY_STATEMENT_TIMEOUT` (240 s) and `QUERY_RUN_TIMEOUT` (280 s) assume. If it is ever
lowered, set both a little below the new limit and redeploy.

### 3. Tabs and query history after Forget

Not changed, by decision: tabs and history stay in `localStorage` after **Forget**.

### 4. Other people's SQL in the Cancel diagnostics

When Cancel can't find the running query through the Query Service API, the response now
lists only the state and client of the recent queries it saw, never their SQL.

### 5. Copied session cookies

Each session cookie now carries a random session id. **Forget**, Direct **Disconnect** and
signing in again (a new config upload, or Direct **Connect**) list the old id as ended until
the cookie would have expired, and a listed id is refused like an expired cookie. A copy
of the cookie taken elsewhere stops working at the same moment.

- The list lives in the Upstash Redis database that already holds the rate-limit counters
  (keys `aepqb:ended:{id}`, which expire with the cookie), so every server instance sees it.
  Without Redis, each instance keeps its own list.
- If Redis can't be reached, sessions are let through and the error is logged, as the
  rate limits do.
- Cookies issued before this change have no id and are refused, so everyone signs in again
  once after the deploy.

### 6. Rows held in browser memory

`QUERY_MAX_RUN_ROWS` (default 50,000; `0` turns it off) caps the rows one run returns
across all its result sets. A result set cut short by it is marked `truncated` and
`runLimit`, and the results show *"Run row limit reached"* instead of the per-result-set
message. Each result set is still capped at `QUERY_MAX_ROWS` (10,000).

### 7. Browser tests in CI

`frontend/e2e/run.mjs` (`npm run build && npm run test:e2e`) drives the production build in
headless Chrome or Edge, against the backend with Adobe's APIs faked and the fake
PostgreSQL server (`backend/test/helpers/e2e-server.js`). It needs no credentials. Its 30
checks cover:

- headers and the Content-Security-Policy, with no violations or console errors
- AEP upload, Load Sandboxes and Connect
- the Dataset Explorer: datasets, merge-policy groups, schemas, Refresh, switching sandboxes
- Format and running a query
- both connections surviving a reload
- **Forget** and **Disconnect** ending the session, so a copied cookie is refused
- Connect right after Disconnect on a slow network
- the app refusing to load inside another site's frame

CI runs it as the *Browser test* job; it passes locally (Edge on Windows) and on GitHub's
runner (preinstalled Chrome, `--no-sandbox`).

### 8. Deploys don't wait for CI

Resolved in Vercel → Project → Settings → **Deployment Checks**: *Backend lint and tests*,
*Frontend lint, tests and build* and *Browser test* are required for production. Vercel
still builds every push, but promotes it to production only once those checks pass.

The README's deployment steps include this setting.

### 9. First deployment without `backend/vercel.json`

The legacy file (`builds` with `@vercel/node`, and a catch-all route) is gone. The root
`vercel.json` defines the backend service and its entry point. Checked on the live site after
the deploy: `GET /api/config` answers, and the full live API check (AEP sign-in, sandboxes,
queries, Explain, Dataset Explorer, Direct Connection, policy blocks) and the browser test pass.
A copy of the session cookie is refused after Forget, after signing in again and after Disconnect.

### 11. Frontend lint warnings

`npm run lint` now reports no warnings:

- the unused `sqlHighlightStyle` array in `SqlEditor.jsx` is deleted
- the editor's keymap looks up each editor's Run and Format handlers in a map updated by
  an effect, rather than being handed a ref during render
- `DatasetExplorer.jsx` reads the current sandbox's cached datasets, schemas and merge
  policies straight from its store as it renders, instead of copying them into state in an
  effect when the sandbox changes. The load status is tied to the sandbox and reload it
  belongs to, so a new load shows as loading without the effect resetting it first. New merge
  policies are expanded when their datasets arrive, not in an effect
- `public/theme-init.js` uses `catch {}`

The browser test now also covers the Dataset Explorer: the dataset list, the merge-policy
group, opening a schema, Refresh, and switching sandboxes and back.

### 12–15. API error handling

Found in the review after `5e9d003`, checked on the live site, and fixed in `backend/server.js`:

- **12.** Request bodies were limited to Express's default 100 KB, so a long query (large
  `IN` lists, many statements) was refused before reaching the route, and the editor showed
  only *"HTTP 413"*. The limit is now 1 MB, and a larger body gets a readable error:
  *"The request is too large (over 1mb) — run the SQL in smaller parts."*
- **13.** `POST /api/query/direct` without a JSON body threw an error and returned a 500. It
  is now refused with *"Query cannot be empty."* The app always sends JSON, so only
  hand-made requests could reach this.
- **14.** Malformed JSON, oversized bodies and unknown `/api` paths got Express's HTML error
  page. They now get the API's JSON (`{ error, code }`: `BAD_JSON`, `TOO_LARGE`,
  `NOT_FOUND`). Unexpected errors return a generic JSON 500 and are logged with the error's
  name and code only, never its message. Those requests now also pass through the request
  log and get the API's security headers, because both now run before the body is read.
- **15.** The `X-Powered-By` header is switched off.

Backend tests cover each case (69 in all).

### 16–18. Review after `a8cb02f`

- **16.** Direct Connection refuses hosts that resolve to a private or local address. The
  IPv4-mapped IPv6 form was already caught, but NAT64 (`64:ff9b::7f00:1`), IPv4-compatible
  (`::127.0.0.1`), 6to4 and Teredo addresses can also wrap a private IPv4 address, and some
  reserved ranges (`fec0::/10`, `100::/64`, documentation ranges) were missing. All are refused
  now. Only Adobe's own hosts are allowed by default, so this mattered only if
  `DIRECT_ALLOWED_HOSTS` were widened.
- **17.** Block comments are read differently by the two kinds of target:
  - PostgreSQL lets them nest (`/* a /* b */ c */`).
  - Query Service ends one at the first `*/`. A live check found this: `/* a /* b */` is a
    whole comment there, and the nested form is a syntax error.

  The editor used to apply Query Service's rule everywhere, so on a plain-PostgreSQL Direct
  Connection a `;` inside a nested comment split the statement. The splitter now nests block
  comments only when Run or Explain targets plain PostgreSQL. AEP mode and Direct hosts on
  `adobe.io` keep Query Service's rule. The check that decides whether Query Service's API can
  cancel a statement always uses Query Service's rule.

  The first version of this fix (`144d5cc`) nested comments for every target. Testing it on
  the live site against Query Service showed that was wrong, and it was corrected the same
  day.
- **18.** While Redis is unreachable, the ended-session check logs once a minute, with a count of
  the failures in between, instead of once per request.

Tests: 71 backend, 36 frontend.

### 19–20. Review after `6ae9e81`

- **19.** Format uses sql-formatter, which reads block comments the PostgreSQL way (nested). On
  Query Service SQL such as `select 1 /* x /* y */; select 2`, it took the comment for unclosed.
  The safety check left the SQL untouched, so nothing was damaged, but such SQL couldn't be
  formatted. For Query Service targets, a comment holding another `/*` is now swapped for a
  placeholder comment while formatting and put back afterwards. The safety check reads
  comments the target's way too. On a plain-PostgreSQL Direct Connection, comments nest as
  before.
- **20.** `.gitignore` now also covers `config_*.json` and `.local-test/`, so a config file
  saved under another name can't be committed by accident.

Tests: 71 backend, 38 frontend.

---

### 21–23. Review after `87ea638`

- **21.** A session cookie whose value isn't valid URL-encoding (`aep_session=%E0%A4%A`, for
  example) made the cookie reader throw. Every route that reads the cookie answered 500,
  including Forget, Disconnect and signing in again, so the cookie couldn't be replaced until
  it expired (1 hour for AEP, 8 hours for Direct). Such a value now counts as no cookie: the
  routes answer 401 as for a missing session, and Forget or signing in replaces it.
- **22.** Three `sessionStorage` calls in `App.jsx` weren't guarded. When the browser blocks
  site data, reading storage throws, and the page loaded blank. All storage access now goes
  through the guarded helpers in `storage.js`. A top-level error boundary now catches any
  other error while rendering: it shows "Something went wrong" with a Reload button instead
  of a blank page, and logs the error only to the browser console.
- **23.** `/api/query`, `/api/datasets` and `/api/schema` passed a missing or non-text
  `SANDBOX_NAME` on to Adobe, which answered with an unclear error. They now answer 400 before
  calling Adobe, with the same check as `/api/connect` (text, not blank, at most 255
  characters).

Also checked: backslashes in string literals. Format reads `\'` inside `'…'` as an escaped
quote and the statement splitter doesn't. On live Query Service, `'a\'b'` and `'a\'` both fail
and `'a\\'` works, so the two never disagree on SQL that Query Service accepts.

Tests: 73 backend, 38 frontend; the browser test (31 checks) loads the app with storage blocked.

---

### 24. Review after `bf934f5`

- **24.** **Copy** puts the shown rows on the clipboard as tab-separated text, for pasting into a
  spreadsheet. Unlike **Download CSV**, it didn't neutralize cells starting with `=`, `+`, `-`
  or `@`, and Excel and Google Sheets read pasted text as if it were typed. A dataset field
  holding `=HYPERLINK(…)` or `=IMPORTXML(…)` would therefore run as a formula when pasted.
  Copy now uses the same rule as the CSV download: such text is prefixed with `'`, and plain
  numbers such as `-5` are unchanged.

Also checked: the query engine (run row cap, cursor fallback, timeouts, skip and cancel
handling), history and tab storage limits, the live security headers, and cross-site
requests (no CORS headers for a foreign origin; `SameSite=Strict` cookies).

Tests: 73 backend, 39 frontend.

---

### 25–32. Full review after `2feb877`

Every backend and frontend source file was read in full (about 7,000 lines), then the
app was checked for error paths, races, several browser tabs, storage, security and limits.

- **25.** The backend let the PostgreSQL driver turn date and time values into JavaScript
  dates. Live Query Service showed `timestamp '2024-01-01 10:00:00.123456'` as
  `2024-01-01T10:00:00.123Z` (microseconds lost) and `date '2024-01-01'` as
  `2024-01-01T00:00:00.000Z`. A backend running outside UTC shifted them: in India's time
  zone the date became 2023-12-31. Dates, times, timestamps (with and without time zone),
  intervals and arrays of them now arrive exactly as the database writes them, in the grid,
  Copy, CSV and JSON. Checked on live Query Service through a backend in India's time zone.
- **26.** Each browser tab of the app saved its whole tab list, including when it closed, so
  an idle tab closed last replaced SQL typed in another. A browser tab now saves only when
  something changed in it, and keeps the saved SQL of query tabs it hasn't edited.
- **27.** Closing a background query tab moved the selection to the closed tab's position
  (closing Query 4 while in Query 1 opened Query 3). The current tab now stays selected.
- **28.** The connection lives in cookies shared by every browser tab, and the query routes
  read only the cookie. After Connect in tab B, tab A still showed its own connection but
  ran its queries on B's: another database, or another org's credentials with A's sandbox
  name (and A's Dataset Explorer could store that org's datasets under A's org). Requests
  now name the connection the page shows (`expect` for Direct, `expectOrg` for AEP); when
  the cookie holds another, the server answers `409 CONNECTION_CHANGED` without running
  anything, and the tab shows itself disconnected. In AEP mode it then shows the org the
  session now holds.
- **29.** The Direct fields, profiles and connect string, and the AEP sandbox list, stayed
  editable while Connect was in progress, so the page could show a different target from
  the one connected. They are locked until Connect finishes.
- **30.** Re-uploading a config for another org while connected reset the connection but let
  running queries finish and show their results. They are now cancelled.
- **31.** The console kept every line and re-rendered all of them for each new one. It now
  keeps the newest 1,000.
- **32.** When a statement finished just as its timeout fired, the timeout's cancel signal
  (sent on a separate connection) could reach the server during the next statement and stop
  it, ending the run. The run now waits until that signal has been delivered, plus 250 ms,
  before starting the next statement; PostgreSQL ignores it on an idle connection. This
  timing can't be reproduced reliably, so it has no test.

Tests: 76 backend, 39 frontend; the browser test (38 checks) covers date values, a
connection changed in another browser tab (Direct and AEP), two browser tabs saving SQL,
and closing a background query tab.

### 33–40. Second full review after `debd4e6`

Every source file was read again (backend, frontend, configuration, CI), then error paths,
races, several browser tabs, storage, security and limits were checked. Items 33–36 were
reproduced in a browser against the browser test's fake backend before fixing.

- **33.** The "connection changed in another browser tab" signal was acted on only by a
  connected tab. A tab that had a config uploaded but wasn't connected kept showing the
  old org, and every Load Sandboxes or Connect was refused with that message until the
  config was uploaded again. In AEP mode the signal is now handled whether or not the tab is
  connected: the tab shows the org the session now holds, and the refused request doesn't
  also report an error of its own.
- **34.** The AEP API / Direct Connection switch was locked only while connected. Switched
  during Connect, the old Connect then marked the new mode "Connected" without connecting
  it; started in AEP mode, queries could then run on whatever Direct connection the cookie
  held. The switch is locked while connecting, and a Connect made obsolete (by a mode switch,
  or another org signing in) is ignored when it finishes.
- **35.** Item 26 kept the SQL of existing query tabs, but each browser tab still saved its
  whole list of tabs: a tab added (and typed in) in browser tab B was dropped when browser
  tab A saved. Each browser tab now applies only its own changes to the saved copy: tabs it
  added are appended, tabs it closed removed, its renames and edits applied, and tabs added
  or closed elsewhere left as they are.
- **36.** Forget, or uploading another config, while Load Sandboxes was in flight let the old
  org's sandboxes and tenant appear afterwards — with no session, or under the new org.
  Forget and Upload are locked while sandboxes load (and Load Sandboxes while a config is
  being verified), and a list that arrives for a session that has since been reset is ignored.
- **37.** Closing a query tab sent a cancel without the running statement, so the Query
  Service API cancel was skipped ("No statement given") and an `INSERT INTO` / `CREATE
  TABLE AS` kept running. The statement is now sent, as Cancel and Disconnect already did.
- **38.** None of the 11 calls to Adobe's APIs had a time limit, so a hung endpoint kept
  Connect or Load Sandboxes spinning (fields locked) until the host stopped the function at
  300 s. Each call now gives up after 30 s with *Adobe's API did not answer within 30 s*.
- **39.** The session countdown used this browser tab's copy of the expiry. After a renewal
  in another browser tab (same org) this tab still warned, then reset itself as expired.
  The warning and the reset now first ask the server; a renewed session is picked up.
- **40.** Copy in the results grid and the value viewer used `navigator.clipboard` only,
  which browsers offer just on https and localhost, so on plain http it failed with an error
  in the browser console only. It now falls back to the copy method the Dataset Explorer
  already had (shared in `clipboard.js`) and says in the console when copying isn't allowed.

Tests: 77 backend (every Adobe call has the time limit; a timeout reads as one), 39 frontend;
the browser test (45 checks) adds: a session renewed in another browser tab, an idle tab
picking up another org, Forget and Upload locked while sandboxes load, the mode switch locked
while connecting, closing a query tab cancels with its statement, and a query tab added in
another browser tab kept. #38 was also checked against the real Adobe APIs; #40 needs a
plain-http page, which the browser test doesn't serve.

### 41–43. Review after `9e024fd`

The 16 files changed in `9e024fd` were read again, `npm audit` was run (0 vulnerabilities in
both apps), and every value kept in browser storage was checked with the app open in two
browser tabs. Query tabs were covered by items 26 and 35; three other values were read once,
when the page opened:

- **41.** Saved Direct profiles: each browser tab saved its whole list, so a profile saved in
  one tab was erased when another tab saved or deleted one (reproduced). A change now applies
  only itself (added, edited, renamed or deleted profile) to the list saved at that moment,
  and every tab re-reads the list when another tab changes it.
- **42.** The History panel showed queries run in another browser tab only after the sandbox or
  host changed (nothing was lost: the next run here read storage afresh). It now re-reads
  history when another tab changes it.
- **43.** A theme chosen in one browser tab reached the others only on reload. They now follow.

All three listen for the browser's `storage` event, which tells a page that another tab of
the same site changed `localStorage`.

Tests: 77 backend, 43 frontend (profile changes merged onto the saved list); the browser test
(48 checks) adds profiles saved in two browser tabs, history from another browser tab, and the
theme following another browser tab.

### 44–46. Full read after `e3086b4`

Every backend and frontend source file was read again, with `vercel.json`, the Vite config and
`index.html`. `npm audit` reports 0 vulnerabilities in both apps, and the live site sends
HSTS, the Content-Security-Policy and `X-Frame-Options` on the page and `no-store` on the API.

- **44.** `POST /api/session` and `POST /api/connect/direct` allowed 20 attempts per 15
  minutes per address, and a sign-in that succeeded counted as one. Many offices share one
  public address, so 20 ordinary sign-ins there locked everyone out for up to 15 minutes, and
  so could one person reconnecting often. The limit is there to stop credentials being
  guessed, so only refused attempts (an answer of 400 or above) now count; a success is taken
  off the counter again, in the shared Redis store too.
- **45.** Adobe's sandbox list comes in pages of at most 200 (checked against the live API, which
  links to the next page). Load Sandboxes read only the first, so an org with more than 200
  sandboxes would have missed the rest without notice. Pages are now read until one comes
  back short.
- **46.** The "name already taken" check only sees the profiles this tab shows. With item 41's
  merge, a profile saved in another browser tab under the same name was kept beside it, so
  the list showed two identical names. A profile added or renamed here whose name was taken
  meanwhile is now saved as "name (2)", and the console says so.

Tests: 80 backend (refused attempts only; a success taken off the shared counter; sandbox list
across three pages), 45 frontend (name clashes in the profile merge); the browser test's 48
checks pass.

### 47–49. Review after `6213251`

The changes in `6213251` were read again, with how the rate limiter takes a success back off
(errors from the store are logged, not raised; a success only cancels its own count, so
refused attempts still stop at 20 a window) and the sandbox paging's stopping rules.

- **47.** The cell value viewer and the Explain plan dialog dim the page and are marked as
  modal, but Tab past their last button moved focus to the page behind them, where it couldn't
  be seen. Tab and Shift+Tab now cycle through the dialog's own controls.
- **48.** The page-wide Ctrl+Enter shortcut skipped text fields but not dialogs, so pressing it
  while reading a value or a plan ran the query behind the dialog. It now does nothing while
  a dialog is open.
- **49.** IMPROVEMENTS.md §2.4 still said the rate limit was kept in memory per instance; it
  now describes the shared store and that only refused attempts count.

Tests: 80 backend, 45 frontend; the browser test (50 checks) adds Tab and Shift+Tab staying
inside the Explain dialog and Ctrl+Enter there not sending a query. Both checks fail on the
code before the fix.

### 50–52. Review after `cc4b2e8`

The dialog changes in `cc4b2e8` were read again, with what happens to a page that stays open
while a new version is deployed (each deploy replaces the files the app loads on first use).

- **50.** The Dataset Explorer and the SQL formatter load their code the first time they are
  used. A page opened before a deploy can no longer fetch those files: Format then said to
  check the connection, and switching to AEP replaced the whole page with "Something went
  wrong". The app now checks whether the site serves a newer version. If so, Format says a
  newer version was deployed and to reload, and the explorer panel says the same with a
  Reload button while the rest of the page keeps working. A real network error still gets
  the connection message.
- **51.** `backend/.env.example` still said 20 credential checks per 15 minutes; it now says
  only refused checks count.
- **52.** `.gitignore` listed `.env`, `.env.local` and `.env.production` only, so a file such
  as `.env.staging` could be committed. It now ignores `.env.*` except `.env.example`.

Tests: 80 backend, 45 frontend; the browser test (52 checks) adds Format and the Dataset
Explorer on a page whose build was replaced by a deploy. Both checks fail on the code before
the fix.

### 53–55. Full read after `d4b9ea6`

The whole codebase was read again: backend, frontend, configuration, CI and docs.

- **53.** Since #44 a sign-in that succeeds is taken back off its rate-limit counter. When the
  15-minute window ended while Adobe checked the credentials, the counter had already expired,
  and taking one off created it again at -1 with no expiry: one extra attempt for that address,
  and a key kept in Redis for good. The take-back is now one script on the Redis server that
  deletes the counter once it reaches 0, so a counter always has an expiry.
- **54.** At most 10 query tabs are saved. A browser tab saving its changes added its own new
  tabs after the saved ones and then kept the first 10, so with another browser tab's tabs
  filling the saved copy, its own new tabs (and their SQL) were not saved and were gone after a
  reload, without a word. Now the tabs open in the browser tab that saves are kept, tabs saved
  only by another browser tab give way (newest first), and the console says how many were left
  out. That browser tab still shows them and saves them again when it next changes.
- **55.** If the Dataset Explorer's code failed to load on a network error, the panel offered
  only Reload, which clears results on screen and stops running queries. It now offers Try
  again, which loads it without reloading the page; after a deploy Reload is still the way.

Tests: 82 backend (a take-back after the window ended leaves no counter; one of several
attempts taken back keeps the rest), 45 frontend; the browser test (54 checks) adds the tab
limit across two browser tabs and Try again in the Dataset Explorer. The new checks fail on
the code before the fix.

### Review after `28c8a55`

No bugs found. The follow-up work:

- **Dependencies** brought up to date within their version ranges in both apps (express 5.3,
  axios 1.22, React 19.3.1, CodeMirror, Vite 8.4, @vitejs/plugin-react 6.3, oxlint 1.96 and
  others); `npm audit` reports no vulnerabilities.
- **New lint warnings.** oxlint 1.96 adds React rules that flagged `App.jsx`: a ref read while
  rendering, a state update inside an effect and two functions used before their declaration.
  The saved connection and the Direct fields are now read once as initial state, and the
  restore-on-load effect sits after the functions it calls. Lint is clean again.
- **A browser-test check that depended on timing.** "A tab that is not connected picks up
  another org" waited for a console notice that an earlier check had already printed, then
  read the Organization field at once. With the new build it read the field a moment too
  early. It now waits for a new notice and for the field itself.

Tests: 82 backend, 45 frontend; the browser test's 54 checks pass.

### 56–58. Browser walk-through of the live site after `74e61e8`

The live site was driven in a browser (Playwright) with real credentials: AEP and Direct
Connection, queries, errors, paging, sorting, downloads, copy, Format, Explain, history, query
tabs across a reload, Cancel, the Dataset Explorer, themes and a phone-width layout. Everything
worked except error reporting:

- **56.** The app locates a SQL error from the standard PostgreSQL `position` field, which Query
  Service never sends: for a syntax error it writes the place in the message instead, as
  `line 2:3` (column from 1). So a failed statement never showed its line and column, **Show in
  editor** never appeared and nothing was marked in the editor. The fake PostgreSQL server used
  by the tests sends `position`, so the tests passed. The backend now reads `line L:C` from the
  message when the field is missing and turns it into a position in the statement; a place
  outside the statement is ignored. Unknown tables, columns and functions say `line 3 pos 2`
  instead, but checked live that counts within a query Query Service has reformatted, not the
  text sent: a missing table is at `line 3 pos 2` whatever the layout, and an unknown column in a
  three-line statement at `line 7 pos 7`. That form is not used, so these errors show their
  SQLSTATE and message without a place. (A first version, `c056c0d`, read it too; the live check
  after deploying caught it.)
- **57.** Query Service reports an unknown table or column with the generic code 58000 and
  writes the real one in the message (`SQLSTATE: 42703`, or an error class such as
  `[TABLE_OR_VIEW_NOT_FOUND]`). The result showed "SQLSTATE 58000" and the request log counted a
  typo as a server failure (500). When the code is a generic one (58000, XX000, 08P01), the
  stated SQLSTATE is used, or the one for a known error class (42P01 for a missing table), so
  these are errors in the SQL (400).
- **58.** A long statement that Query Service rejects comes back in full inside the error, which
  filled the result panel and the console. Messages over 600 characters or 10 lines are now cut
  short with **Show more** in the result panel; the console and the editor's error note show the
  shortened text.

Tests: 92 backend (the message shapes Query Service returned live: syntax errors on the first
and a later line, unknown column and table, a place outside the statement, `line L pos P` not
used, a server failure that stays 500, the standard fields taking precedence), 48 frontend; the
browser test (57 checks) adds a Query Service syntax error located and marked in the editor, an
unknown table shown as 42P01 with no place, and a long message cut short with Show more.

### 59–63. Full read and walk-through after `8abb93f`

The whole backend and the frontend code changed since the last full read were read again, and
Query Service was asked directly how it reports errors and values: statements with leading
line and block comments, inline comments, tabs, a `;` inside a string, accented characters and
emoji, an error at the end of input; and bigint, decimal, double, boolean, date, timestamp,
array, struct, map and binary values, plus a 10,050-row result. Error places were right in
every case (Query Service counts columns in UTF-16 units, as the browser does), values arrive
exactly as written, and the 10,000-row cap marks the result as cut short.

- **59.** The real SQLSTATE was read from the first `SQLSTATE: …` in a message. Query Service's
  own comes last; an earlier one can be a string in the user's SQL echoed back, which could turn
  a server failure into "an error in your SQL". The last one is used now.
- **60.** Any `line L:C` in an error message was read as a place. Only Query Service's own form,
  `[line L:C: …` at the start of the reason, is read now, so a user's `RAISE EXCEPTION 'line 2:5'`
  on plain PostgreSQL no longer marks line 2 in the editor.
- **61.** Query Service sends `binary` columns as NULL even when they hold a value (`isnull` is
  false, `hex()` works). The README says so and suggests `hex(col)` or `base64(col)`.
- **62.** An error panel opened with **Show more** stayed open when it showed the next long
  message. It now starts cut short again for each new message.
- **63.** If the saved query history held something other than a list for a target (damaged
  browser storage), dropping the least recently used target threw, and no history was saved
  again. Such a target now counts as the oldest and is dropped.

The live checks (`live-full`) now also check error places and codes against the real service:
a syntax error on line 2, an unknown table (42P01, no place) and an unknown column (42703, no
place).

Tests: 94 backend (an echoed "SQLSTATE: …" before Query Service's own; a user's "line 2:5" text
not taken for a place), 51 frontend (query history, including damaged storage — it fails on the
code before the fix); the browser test's 57 checks pass, and the Playwright walk-through (55
checks) and the other browser checks pass on this build against the real Query Service.

### 64–65. The files the read after `8abb93f` left out

That read covered the backend and the frontend files changed since the previous full read. The
rest of the frontend was read too: the results grid and its view, cell values, sorting,
filtering and export, the Dataset Explorer, the connect string parser, profiles, storage and
the API client. The live site's headers (CSP, HSTS, frame and sniffing protection, no caching
of API answers) were checked as well.

- **64.** Sorting compared numeric text as JavaScript numbers, which hold 15–17 significant
  digits. Bigints past 2^53 (Spark's `xxhash64`, large ids) and long decimals that differ only
  in their last digits became the same number and kept their arrival order. On the live site,
  9007199254740992 sorted above 9007199254740993. When two values come out equal as numbers,
  their digits are now compared exactly.
- **65.** In a `postgres://` URI an IPv6 address is written `[2001:db8::5]`; the brackets
  went into the host field and the server refused the host name. They are now removed.

Tests: 53 frontend (bigints and long decimals sorted by their digits; an IPv6 URI — both fail
on the code before the fix), 94 backend; the browser test's 57 checks and the Playwright
walk-through (55 checks) pass on this build against the real Query Service, and a browser check
sorts Query Service bigints past 2^53 correctly (the live site, before the fix, does not).

### 66. Full read after `953fd15`

The whole codebase was read again, backend and frontend, and the browser test and the
Playwright walk-through were run against the real Query Service.

- **66.** The editor was taken off the page while a query tab showed its **Results** tab. Run
  (the toolbar button, or Ctrl+Enter outside the editor) and Explain then had no cursor to go
  by and ran every statement in the editor, not the selection or the statement under the
  cursor as the README says. Returning to the editor also lost the cursor, the selection and the
  undo history, so Ctrl+Z couldn't undo a Format done from the Results tab. The editor now
  stays on the page, hidden, while Results shows. Run and Explain use its cursor and selection,
  and Format from the Results tab shows the editor with the keyboard focus in it, ready for
  Ctrl+Z.

Tests: the browser test checks that Run from the Results tab sends the same statement as from
the editor, and that Ctrl+Z undoes a Format done from the Results tab. Both fail on the code
before the fix. The browser test's 59 checks, the Playwright walk-through (55 checks) and the
same two checks against the real Query Service pass on this build; 53 frontend and 94 backend
tests pass, lint is clean and `npm audit` finds nothing in either app.

### 67. Review after `bc988c5`

The connection forms, saved profiles, query history, dialogs, the results grid and the Dataset
Explorer were read again, along with what the change for item 66 touches.

- **67.** **Re-upload Config** while connected reset the AEP state even when the config was
  for the same organization. The tab disconnected, the sandbox list and the selected sandbox
  were cleared, and running queries were cancelled, with nothing in the console about the
  disconnect or the cancelled queries. Only **Renew session** in the expiry warning kept the
  connection, although both upload the same file. The code meant the reset for another
  organization's config (item 30). A config for the organization already signed in now keeps the
  sandbox list, the connection and running queries, whichever button uploads it, and the
  console says the session was renewed. A config for another organization still disconnects,
  and the console now says so and that running queries were cancelled.

Tests: the browser test checks that a same-org re-upload keeps the connection, the sandbox and
a running query (this fails on the code before the fix), and that another org's config
disconnects with a message; 62 checks pass. Against the real services, a same-org re-upload
keeps the connection and a query then runs without connecting again; the Playwright
walk-through (55 checks) and the item 66 checks pass on this build.

### 68–69. Behaviour matrix after `3e2e58e`

Two reviews in a row each found one bug, so reviews had no fixed end point. Instead,
[BEHAVIOUR_MATRIX.md](BEHAVIOUR_MATRIX.md) now lists every behaviour the README promises,
by each way it can be triggered (Ctrl+Enter in the editor or elsewhere, the button on the
Editor or Results tab) and each state (connected or not, running, a dialog open), with the
test that checks each row. A new browser suite, `frontend/e2e/behaviour.mjs`
(`npm run test:behaviour`, run in CI), has a check for every row the other tests didn't
already cover: 71 checks. Writing it found two bugs:

- **68.** **Ctrl+Shift+F** worked only with the focus in the editor. The Format button gives it
  as its shortcut (tooltip and `aria-keyshortcuts`), and Ctrl+Enter works anywhere on the page,
  so with the Results tab showing it did nothing. It now works wherever Ctrl+Enter does: not in
  a text field or while a dialog is open.
- **69.** JSON held in a text column (a `json` or `jsonb` column already arrives as an object)
  opened the viewer only on double-click when it was shorter than 40 characters; the README
  says a JSON cell opens with a click. Such a value is now clickable like an object, and opens
  as a tree.

Tests: both checks fail on the code before the fix. The browser test was split into a shared
set-up (`e2e/harness.mjs`) and its checks; 62 pass. The behaviour suite's 71 checks pass, and
so do 54 frontend and 94 backend unit tests; lint is clean.


### 70. Sandbox name typed by hand (requested change)

Designed with the questions answered in [MANUAL_SANDBOX_DESIGN.md](MANUAL_SANDBOX_DESIGN.md).
A credential whose product profile lacks *Sandbox Administration › View Sandboxes* was refused
Load Sandboxes, and Connect too: its first call reads the sandbox's details from Sandbox
Management. Checked with such a credential, it may still use Query Service, Catalog and Schema
Registry in a sandbox it's given.

- When Load Sandboxes is refused with that error, the picker becomes a **Sandbox name** field
  (lower-cased as typed; only lowercase letters, digits and hyphens; Enter connects), and the
  error panel says the name can be typed. **Pick from list** tries the list again.
- Connect carries on when the sandbox details are refused (401 / 403); a sandbox that doesn't
  exist gets `404 SANDBOX_NOT_FOUND` with a clear message, whether Sandbox Management or Query
  Service reports it. Connect also returns the tenant, so **Tenant** is filled after Connect.
- The backend accepts only names of lowercase letters, digits and hyphens on every route.
- A reload reconnects to a typed sandbox; same-org re-upload keeps it; Forget and another org
  reset it. Names that connected are suggested next time (per organization, names only).

Tests: 4 backend tests (97 pass), 5 frontend unit tests (59 pass), and 11 behaviour checks
MAN-1–11 with a fake credential that behaves like the real one (99 pass, three runs). Against
the real APIs with the restricted credential (on a local build): refused list, unknown and
not-allowed sandboxes, typed connect, the Explorer (datasets and a schema), a query, reload,
re-upload, suggestions and Forget all pass, and the full credential still gets the picker.
The Playwright walk-through (55 checks) and the other real-service scripts pass on the same build.

---

## Still open

### 10. One Redis call per API request

To refuse ended sessions, every request that reads a session cookie asks Redis whether its
id was ended (one `EXISTS`, typically a few milliseconds from Vercel to Upstash).

**Status:** accepted. A short in-process cache could save the call for repeated requests,
but it would let an ended session through for the cache's lifetime.

---

## Checked and fine

These were checked during the review and need no action:

- **Dependencies:** `npm audit` reports no known vulnerabilities in either app, dev
  dependencies included.
- **Ended sessions:**
  - unit tests cover ending a session, signing in again, Direct Disconnect, a session ended
    on another instance, and Redis being unreachable
  - the browser test confirms that a copied cookie is refused after Forget and after
    Disconnect, and fails when the check is switched off
- **Run row cap:** tested across several result sets; a new run starts with a fresh budget.
  The cursor path (plain PostgreSQL) applies the same budget, by the same rule as the
  per-result-set limit.
- **Rate-limit spoofing:** a client-sent `X-Forwarded-For` header doesn't change the
  rate-limit key.
- **Shared store:** `GET /api/config` reports `rateLimitStore: "shared"` on the live site.
- **Frontend rendering:** no raw-HTML rendering anywhere; query results and errors go
  through React's normal escaping.
- **Dataset Explorer:**
  - schema ids are either reshaped into a registry id with no `/`, or URL-encoded
  - merge-policy ids are URL-encoded
  - every call goes to `platform.adobe.io` with the user's own token
- **Cancel tokens:** sealed by the server, so they can't be forged to target another host.
  A token only sends a CancelRequest to the connection of the run that issued it.
- **Explain:** runs `EXPLAIN` only for the statements Run would execute, each sent on its
  own.
