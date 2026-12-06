# Improvements and Feature Ideas

A review of the AEP Query Editor as of commit `78ad50c` (2026-10-04), covering
[backend/server.js](../backend/server.js), [frontend/src/](../frontend/src/) and the
deployment config. Items are grouped by type and ordered by priority within each group.
The sections below are the original review; the **Status** column in the summary is
kept current. **Status (2026-12-06):** every bug, security and engineering item is done, with
tests and CI in place; the remaining features are not planned. See [§6](#6-whats-left).
`backend/server.js` has since been split into `backend/lib/` and `backend/routes/`.

## Summary

| # | Item | Type | Effort | Priority | Status |
|---|------|------|--------|----------|--------|
| 1.1 | Postgres client leaks when a query fails | Bug | S | High | ✅ Done ([FIX_SET_1](FIX_SET_1.md)) |
| 1.2 | Duplicate column names collapse in results | Bug | S | High | ✅ Done ([FIX_SET_2](FIX_SET_2.md)) |
| 1.3 | Multi-statement input crashes the query route | Bug | S | High | ✅ Done ([FIX_SET_1](FIX_SET_1.md)) |
| 1.4 | Unbounded result size; no statement timeout | Robustness | S | High | ✅ Done — row cap (`QUERY_MAX_ROWS`), Cancel, and `QUERY_STATEMENT_TIMEOUT` (240 s default) |
| 1.5 | Smaller issues (`[object Object]`, TSV, stale `isExecuting`, default port, SQL errors as 500) | Bug | S | Medium | ✅ Done ([FIX_SET_3](FIX_SET_3.md)) |
| 2.1 | Direct endpoints are an open proxy (SSRF) | Security | M | High | ✅ Done — host/port allow-list plus private-address check |
| 2.2 | Legacy `api/` functions accept secrets in the body | Security / cleanup | S | High | ✅ Done — `api/` deleted |
| 2.3 | `cors()` allows every origin | Security | S | Medium | ✅ Done — removed |
| 2.4 | No rate limiting | Security | S | Medium | ✅ Done — 20 refused attempts per 15 minutes per IP, shared across instances through Redis when configured (in memory per instance otherwise) |
| 2.5 | `SANDBOX_NAME` not URL-encoded | Security | S | Low | ✅ Done |
| 2.6 | TLS verification disabled | Security | S | Medium | ✅ Done for Query Service hosts (`PG_TLS_VERIFY=all` for any host) |
| 3.1 | New IMS token + connection lookup on every query | Performance | M | Medium | ✖ Not planned — [project.md](project.md) requires tokens never be stored |
| 3.2 | Results grid renders every row | Performance | M | Medium | ✅ Superseded — results are paged (`QUERY_PAGE_SIZE`, 100 rows) |
| 3.3 | Bundle size | Performance | S | Low | ✅ Done — libraries in cacheable chunks; Dataset Explorer and sql-formatter load on demand (no size warning) |
| 4.1 | Export results (CSV / JSON) | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.2 | Query history | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.3 | Saved queries and snippets | Feature | M | — | ✖ Not planned (2026-12-06) |
| 4.4 | Cancel a running query | Feature | M | — | ✅ Done ([FIX_SET_1](FIX_SET_1.md)) |
| 4.5 | Schema-aware autocomplete | Feature | M | — | ✖ Not planned (2026-12-06) |
| 4.6 | Dataset Explorer for Direct Connection | Feature | M–L | — | ✖ Not planned (2026-12-06) — analysis kept in [DBExploreOptions.md](DBExploreOptions.md) |
| 4.7 | Persist editor panes | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)); up to 10 tabs |
| 4.8 | Result grid usability | Feature | M | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.9 | Multiple result sets | Feature | S | — | ✅ Done ([FIX_SET_1](FIX_SET_1.md)) |
| 4.10 | Explain plan | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.11 | Quick charts | Feature | M | — | ✖ Not planned (2026-12-06) |
| 4.12 | Connection profiles | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.13 | Keyboard shortcuts and help | Feature | S | — | ◐ Ctrl+Enter (run) and Ctrl+Shift+F (format) done; the rest (run all, Ctrl+S, tab switching, `?` overlay) not planned |
| 4.14 | Dark mode | Feature | S–M | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)) |
| 4.15 | Session expiry warning | Feature | S | — | ✅ Done ([FIX_SET_4](FIX_SET_4.md)); session is now 1 hour |
| 5.1 | Tests | Engineering | M | Medium | ✅ Done — `npm test` in backend (fake Adobe + fake Postgres) and frontend |
| 5.2 | CI | Engineering | S | Medium | ✅ Done — `.github/workflows/ci.yml` (tests, lint, build) |
| 5.3 | Split large files | Engineering | M | Medium | ✅ Done — backend into `lib/` + `routes/` (server.js ~50 lines), `App.jsx` ~650 lines with the card, forms, tabs and console as components; one shared `tokens.js` |
| 5.4 | Error-message helper | Engineering | S | Low | ✅ Done — every route uses `adobeErrorMessage` |
| 5.5 | Structured logging | Engineering | S | Low | ✅ Done — one JSON line per request (`LOG_REQUESTS`) |
| 5.6 | Housekeeping | Engineering | S | Low | ✅ Done — unused files removed, package fields filled in, MIT LICENSE added |

Effort: **S** ≈ under half a day, **M** ≈ 1–2 days, **L** ≈ several days.

---

## 1. Bugs and robustness

### 1.1 Postgres client leaks when a query fails
In `/api/query` and `/api/query/direct`, `client.end()` is only reached on success.
A syntax error or permission error throws past it, leaving the connection open until
the server or AEP closes it. Over many failed queries this exhausts the connection
slots that Query Service allows per org.

**Fix:** wrap the work in `try { … } finally { await client.end().catch(() => {}) }`.
The same applies to `/api/connect` and `/api/connect/direct` when `connect()` succeeds
but a later step fails.

### 1.2 Duplicate column names collapse in results
`pg` returns rows as objects keyed by column name. `SELECT a.id, b.id FROM …` yields
two `id` fields but only one key, so one column's values are lost. The grid
also uses column names as React keys, which triggers duplicate-key warnings.

**Fix:** query with `rowMode: 'array'` and return `rows` as arrays aligned with
`columns`. Update `ResultsTable` and `handleCopyResults` in
[QueryPane.jsx](../frontend/src/QueryPane.jsx) to index by position.

### 1.3 Multi-statement input crashes the query route
If the selected text contains two statements (`SELECT 1; SELECT 2;`), `client.query`
returns an **array** of results, and `result.fields.map` throws `TypeError`. The user
sees an unhelpful error.

**Fix:** either reject multi-statement input with a clear message, or support it and
return one result set per statement. The second option is better, and the UI could
show a tab per result set.

### 1.4 Unbounded result size; no statement timeout
A `SELECT *` on a large dataset streams every row into server memory, serialises it
as one JSON response and renders it all in the browser. On Vercel this hits the
function memory and duration limits. There is also no way to stop a long-running
query.

**Fix:**
- Add a configurable row cap (e.g. 10,000) using a `pg-cursor` read, or append a
  `LIMIT` when none is present. Return `truncated: true` so the UI can say
  "showing first 10,000 rows".
- Set `statement_timeout` on the connection, and have the client abort with an
  `AbortController` (see §4.4 Cancel).

### 1.5 Smaller issues
- **Objects render as `[object Object]`.** `String(v)` is used for every cell. JSON or
  array values should be rendered with `JSON.stringify`, and the full value shown on hover or click.
- **Copy Results produces malformed TSV** when a value contains a tab or newline.
  Quote or escape such values.
- **`isExecuting()` in `QueryPane`'s imperative handle** reads a stale `executing` value
  because the handle closes over the render it was created in. Use a ref.
- **Direct-mode server default port is still 5432** (`parseInt(port) || 5432`)
  while the UI now defaults to 80. Align them so a blank port behaves the same everywhere.
- **User errors return HTTP 500.** SQL errors from Postgres are client errors; return
  400 with the Postgres `code` and `position` so the editor can highlight the failing token.

---

## 2. Security

### 2.1 Direct endpoints are an open proxy (SSRF)
`/api/connect/direct` and `/api/query/direct` accept any `host` and `port` with no
session. Anyone who can reach the deployment can use the server to
probe or connect to arbitrary hosts, including internal addresses (e.g. `169.254.169.254`, `10.x`).
Response timing and error text ("connection refused" versus "timeout") also reveal
which ports are open.

**Fix (pick one or combine):**
- Allow-list hosts: only `*.platform-query.adobe.io` (configurable through an env var).
- Reject private, loopback and link-local addresses after DNS resolution.
- Return a generic error message for connection failures.

### 2.2 Legacy `api/` functions accept secrets in the request body
The root [api/](../api/) folder holds the original serverless functions. They take
`CLIENT_SECRET` in the body, send `Access-Control-Allow-Origin: *`, and pre-date the
encrypted session cookie. `vercel.json` now routes `/api/*` to the `backend` service,
so these files appear to be unused. If any deployment still serves them, they bypass
the session model.

**Fix:** confirm they aren't served, then delete `api/` and the root `package.json`
dependencies that exist only for it.

### 2.3 `cors()` allows every origin
`app.use(cors())` sends `Access-Control-Allow-Origin: *`. The session cookie is
`SameSite=Strict`, which protects the AEP routes. However, the direct routes take
credentials in the body and can be called from any site. The frontend and backend
share an origin (Vite proxy in dev, Vercel rewrites in prod), so CORS isn't needed.

**Fix:** remove `cors()`, or restrict it to an explicit origin list.

### 2.4 No rate limiting
`/api/session` verifies credentials against Adobe IMS, so without rate limiting it can be
used to test stolen keys. The direct routes can be used to brute-force passwords.

**Fix:** add `express-rate-limit` (or Vercel's firewall rules) on `/api/session`
and `/api/*/direct`.

### 2.5 `SANDBOX_NAME` not URL-encoded
`/api/connect` builds `…/sandboxes/${SANDBOX_NAME}` from client input. A value
containing `/` or `?` changes the Adobe path. The impact is limited because the
request uses the user's own token, but encode it with `encodeURIComponent`.

### 2.6 TLS verification disabled
Every `pg` client uses `ssl: { rejectUnauthorized: false }`, which allows a
man-in-the-middle on the Postgres connection. AEP Query Service presents a publicly
trusted certificate, so `rejectUnauthorized: true` should work for AEP hosts. Keep
the opt-out only for non-AEP hosts, if those are supported at all. The connect-string
`sslmode` (e.g. `verify-full`) could drive this setting.

---

## 3. Performance

### 3.1 Three round-trips before every query
Each `/api/query` call fetches a new IMS token, calls `connection_parameters`, then
opens a new Postgres connection. That adds roughly 0.5–1.5 s of overhead to every query.

**Options:**
- Cache the IMS token (≈24 h validity) and the connection parameters in the sealed
  session cookie, or in an in-memory LRU keyed by session, and refresh on 401.
- For the local Express server, keep a small `pg.Pool` per session/sandbox. On
  serverless, a cached token alone removes most of the overhead.

### 3.2 Results grid renders every row
`ResultsTable` creates one `<tr>` per row. Rendering 10,000+ rows makes the tab slow.
**Fix:** virtualise rows (e.g. `@tanstack/react-virtual`). The fixed row height
(`ROW_H = 36`) makes this straightforward.

### 3.3 Bundle size
The Vite build warns about a large chunk. Lazy-load `DatasetExplorer` (it's AEP-only)
and CodeMirror with `React.lazy` / dynamic `import()`.

---

## 4. Feature ideas

### 4.1 Export results (S)
Add **Download CSV** and **Download JSON** next to Copy Results. This is quick and
commonly requested.

### 4.2 Query history (S)
Keep the last *N* executed queries per sandbox or host in `localStorage`, with
timestamp, duration and row count. Show them in a dropdown or side panel and click
one to load it into the editor. Never store the results.

### 4.3 Saved queries and snippets (M)
Allow named saved queries, plus built-in AEP templates such as:
- profile snapshot row count by merge policy
- latest batch per dataset (`_acp_system_metadata.ingestTime`)
- identity namespace distribution
- `SHOW TABLES` / table size checks

Export and import the saved queries as JSON so a team can share them.

### 4.4 Cancel a running query (M)
Add a **Stop** button. On the client, abort with `AbortController`. On the server,
detect `req.on('close')` and call `pg_cancel_backend`, or close the client.
Pairs with the statement timeout in §1.4.

### 4.5 Schema-aware autocomplete (M)
CodeMirror's `sql()` accepts a `schema` option. Feed it the tables and fields already
loaded by the Dataset Explorer (AEP mode), or the output of `SHOW TABLES` /
`information_schema.columns` (Direct mode). This gives table and nested field
completion such as `_tenant.loyalty.points`.

### 4.6 Dataset Explorer for Direct Connection (M–L)
The options are analysed in [DBExploreOptions.md](DBExploreOptions.md). The
recommended first step is a SQL-only explorer built from `SHOW TABLES` and
`information_schema`.

### 4.7 Persist editor panes (S)
Pane queries are lost on reload. Save pane labels and SQL text in `localStorage`, and
allow renaming panes.

### 4.8 Result grid usability (M)
- Click a header to sort (client-side) and filter columns.
- Resize columns and show or hide them.
- Expand a cell to see the full value, with pretty-printed JSON for nested XDM.
- Pin the first column.

### 4.9 Multiple result sets (S, after 1.3)
Show one sub-tab per statement when a selection contains several statements.

### 4.10 Explain plan (S)
Add an **Explain** button that runs `EXPLAIN <query>` and shows the plan in a
monospace panel. Query Service supports `EXPLAIN`.

### 4.11 Quick charts (M)
Draw a bar or line chart from a two- or three-column result. This is useful for
counts by day or by segment without leaving the tool.

### 4.12 Connection profiles (S)
Save named Direct connection profiles (host, port, database, user, **no password**) and
choose one from a dropdown, alongside the connect-string paste.

### 4.13 Keyboard shortcuts and help (S)
- `Ctrl/Cmd+Enter` to run, `Ctrl/Cmd+Shift+Enter` to run all, `Ctrl+S` to save the
  query, `Alt+1..3` to switch panes.
- Add a `?` overlay listing the shortcuts.

### 4.14 Dark mode (S–M)
The design tokens are already centralised in the `C` object in
[App.jsx](../frontend/src/App.jsx), and CodeMirror ships `theme-one-dark`. Add a
theme toggle that follows `prefers-color-scheme`.

### 4.15 Session expiry warning (S)
The session's `expiresAt` is known on the client. Show a countdown or warning about
10 minutes before the 8-hour session expires, rather than failing on the next query.

---

## 5. Engineering and maintainability

### 5.1 Tests (M)
The backend `test` script is a placeholder, and there are no frontend tests. Good first targets:
- `parseConnectString` (pure function: psql, key=value, URI, quoting, errors)
- `seal` / `unseal` round-trip, tamper detection and expiry
- `toExplorerDataset`, `extractFields`, `toRegistrySchemaId` (pure functions in
  `server.js`)
- route tests with `supertest`, with `axios` and `pg` mocked

Use Vitest for both packages.

### 5.2 CI (S)
Add a GitHub Actions workflow on push and pull requests that runs `npm ci`, `oxlint`, the tests and `vite build`.
The workflow should block merges to `master`, which deploys to production.

### 5.3 Split large files (M)
- `server.js` (≈680 lines) → `routes/session.js`, `routes/query.js`,
  `routes/explorer.js`, `lib/aep.js`, `lib/pg.js`. The repeated
  `new Client({...}) → connect → query → end` block appears 4 times and should be
  one helper (which also fixes §1.1 in one place).
- `App.jsx` (≈900 lines) → `ConnectionCard`, `DirectConnectionForm`,
  `AepConnectionForm`, `ConsolePanel`, plus a `useConnection` hook.
- The `C` design-token object is duplicated in `App.jsx` and `QueryPane.jsx` and
  must be kept in sync by hand. Move it to a shared `tokens.js`.

### 5.4 Error-message helper (S)
`err.response?.data?.title || err.response?.data?.message || err.message` is
repeated about 8 times. Extract it into one `aepError(err)` helper.

### 5.5 Structured logging (S)
The server logs almost nothing. Add per-request logs (route, sandbox, duration,
row count, error code — **never** SQL text with literals or any credentials) to
help debug production issues.

### 5.6 Housekeeping
- Remove the unused `frontend/public/favicon_old.*` files and `docs/frontend-vite-template.md`
  if they're no longer referenced.
- Fill in the empty `description` and `author` fields in `backend/package.json`.
- Add a LICENSE if the repository is public.

---

## 6. What's left

The items still open after the latest review are tracked in [OPEN_ITEMS.md](OPEN_ITEMS.md).

The original order (quick fixes → hardening → features) has been worked through, and §1.4's
statement timeout is in (`QUERY_STATEMENT_TIMEOUT`), §5.1 tests and §5.2 CI are done
(see the README's *Testing* section), and so are §3.3, §5.3, §5.4, §5.5 and §5.6.
Nothing from this review is left open.

Possible follow-ups, not yet scheduled: UI tests for the React components (the split
was checked with a server render compared before / after and a scripted click-through,
neither of which is in CI yet), and CI as a required check before Vercel deploys.

### 6.1 Review fixes (2026-12-06)

A second review of the code found these, all fixed:

| Finding | Fix |
|---|---|
| Dataset Explorer kept paging Catalog after the browser left (it listened for the request's `close`, which fires as soon as the body is read) | Listens on the response; the Adobe calls in flight are aborted too |
| A config too long for a browser cookie was "verified" but the cookie was silently dropped, so every call then reported an expired session | `POST /api/session` refuses it with a readable error (the check Direct Connection already had) |
| Changing mode or sandbox didn't cancel running queries or clear the Direct cookie | Both now end the connection like **Disconnect** (the UI already locks them while connected, so this is defensive) |
| No clickjacking protection or Content-Security-Policy | Security headers in `vercel.json` (CSP without inline scripts, `frame-ancestors 'none'`, `X-Frame-Options`, …); the inline theme script moved to `public/theme-init.js`; API answers get `nosniff` / no-framing / `no-store` |
| CSV export could carry spreadsheet formulas | Formula-looking text is prefixed with `'` (numbers unchanged) |
| Query Service cancel picked the newest query with the same SQL, which could be a colleague's | Picks the one created closest to this run's start |
| Direct Connection checked the DNS answer, then connected by name (DNS rebinding window) | Connects to the checked IP; TLS still verifies the host name |
| Rate-limit counters per function instance | Optional shared Redis store (`RATE_LIMIT_REDIS_URL` / `_TOKEN`) |
| A run of several slow statements could outlast Vercel's function limit | `QUERY_RUN_TIMEOUT` (280 s) caps a whole run |
| After a reload, AEP mode needed Load Sandboxes and Connect again | The tab's mode, sandbox and connection come back; Direct asks `GET /api/connect/direct` |

### 6.2 Open-item fixes (2026-12-06)

From [OPEN_ITEMS.md](OPEN_ITEMS.md):

| Item | Fix |
|---|---|
| Audit warnings from dev-only packages | `@vercel/node` and the legacy `backend/vercel.json` removed; `nodemon` replaced by `node --watch`. `npm audit` is clean in both apps |
| Cancel diagnostics listed other people's SQL | Only their state and client are returned and logged |
| A copied session cookie worked until it expired | Sessions carry a random id; Forget, Disconnect and signing in again list it as ended (shared through the Redis store), so copies are refused. Cookies issued before this change have no id and are refused once — sign in again |
| A run could send hundreds of thousands of rows to the browser | `QUERY_MAX_RUN_ROWS` (50,000) caps the rows of a whole run; result sets it cuts short are marked `runLimit` |
| Browser test run by hand only | `frontend/e2e/run.mjs` (30 checks) against fake Adobe APIs and a fake PostgreSQL server, in CI as *Browser test* |
| Vercel's function time limit unconfirmed | Confirmed at 300 s, which `QUERY_RUN_TIMEOUT` (280 s) assumes |
| Production deployed even when CI failed | Vercel's Deployment Checks require all three CI jobs |
| Long SQL failed with "HTTP 413"; HTML error pages; `X-Powered-By` | 1 MB request bodies with a readable error when exceeded; every API error is JSON; header switched off |
| IPv6 forms of private addresses (NAT64, 6to4, …); nested comments split statements on plain PostgreSQL; Redis-down log flood | All refused; the splitter nests block comments only for plain-PostgreSQL targets (Query Service ends a comment at the first `*/`, checked live); failures logged once a minute |
| Format refused Query Service SQL with `/*` inside a comment; `.gitignore` gaps | Such comments are held as placeholders while formatting; `config_*.json` and `.local-test/` ignored |
| Full review: wrong dates and timestamps; browser tabs overwriting saved SQL and silently sharing a connection; closing a background tab; editable fields while connecting; console growth; a stray timeout cancel | Date/time values passed through as the database writes them; tabs save only their own changes; requests name the expected connection (`409 CONNECTION_CHANGED`); current tab kept; forms locked while connecting; console capped at 1,000 lines; the run waits out a late cancel |
| Second full review: an idle tab stuck after another org signed in elsewhere; mode switch during Connect; query tabs added in another browser tab lost; stale sandbox lists; closing a tab left a Query Service write running; no time limit on Adobe calls; a renewal in another tab ignored; Copy on plain http | The tab picks up the new org; switch locked while connecting and stale Connects ignored; tabs save their own changes onto the saved list; Forget / Upload locked while loading and stale lists dropped; the statement goes with the cancel; 30 s limit on every Adobe call; the server is asked before warning or resetting; Copy falls back to the older copy method |
| Profiles, history and theme read once per browser tab: profiles saved in one tab erased by another | A profile change is applied alone to the saved list; profiles, history and theme are re-read when another browser tab changes them |
| Sign-ins that succeeded counted towards the rate limit; sandbox lists past 200 cut off; duplicate profile names from two browser tabs | Only refused attempts count; every page of the sandbox list is read; a name taken meanwhile gets " (2)" |
| Bigints past 2^53 and long decimals sorted out of order; an IPv6 address in a postgres:// URI kept its brackets | Numbers that compare equal as doubles are compared digit by digit; the brackets are removed |
| Run, Ctrl+Enter and Explain with the Results tab showing ran every statement; Ctrl+Z lost after leaving the editor | The editor stays mounted, hidden, so its cursor, selection and undo history are kept |
| Re-upload Config for the same org disconnected and cancelled running queries silently | A same-org config keeps the sandbox and connection whichever button uploads it; another org's config disconnects and says so |
| Ctrl+Shift+F did nothing outside the editor | Works wherever Ctrl+Enter does |
| Short JSON text cells opened only on double-click | Clickable, opening the JSON tree |
| Reviews kept finding one more bug | [BEHAVIOUR_MATRIX.md](BEHAVIOUR_MATRIX.md): every feature × entry point × state, each with a test; `npm run test:behaviour` in CI |
| Echoed SQL could set the SQLSTATE; any `line L:C` text was read as a place; binary columns arrive as NULL unexplained; an expanded error panel stayed expanded; damaged saved history stopped history saving | Query Service's last SQLSTATE and only its `[line L:C: ` form are read; README note (`hex(col)`); each new message starts cut short; a damaged history target counts as oldest and is dropped |
| With Query Service a SQL error was never located (no line and column, no Show in editor); unknown tables and columns shown as SQLSTATE 58000, a server failure; long error messages filled the panel and console | A syntax error's place (`line 2:3`) and the real SQLSTATE are read from the message when Query Service leaves the fields out (the `line 3 pos 2` of unknown names counts within a reformatted query and is not used); messages over 600 characters or 10 lines are cut short with Show more |
| Dependencies behind; new lint warnings from oxlint 1.96; a browser-test check that depended on timing | Updated within their ranges (`npm audit` clean); the saved connection and Direct fields are read once as initial state; the check waits for its own notice |
| Rate-limit counter left at -1 with no expiry; new query tabs not saved past 10 across browser tabs; Dataset Explorer needed a reload after a network error | A success is taken back in one Redis script that deletes a counter at 0; the tabs open in the saving browser tab are kept and the console names what was left out; the explorer offers Try again |
| After a deploy, an open page blamed the connection when Format or the Dataset Explorer failed to load, and the explorer took the whole page down; `.env.*` files not ignored | The app checks whether a newer version is live and says to reload; the explorer shows that in its panel and the page keeps working. `.gitignore` covers `.env.*` except `.env.example` |
| Tab left an open dialog for the page behind it; Ctrl+Enter in a dialog ran the query behind it | Tab and Shift+Tab stay inside the dialog; the shortcut does nothing while a dialog is open |
| **Copy** pasted query data into spreadsheets without formula protection | Copied cells starting with `=`, `+`, `-` or `@` get the same `'` prefix as the CSV download |
| Malformed session cookie gave 500 everywhere, Forget included; blank page with browser storage blocked; unchecked sandbox names | The cookie counts as missing; storage access is guarded and a top-level error boundary replaces a blank page; `SANDBOX_NAME` checked on every AEP route |
| Frontend lint warnings | Fixed: the Dataset Explorer derives its per-sandbox view during render instead of copying it in effects; the editor keymap no longer takes a ref; dead code removed |

### 6.3 Requested changes (2026-12-06)

| Change | What it does |
|---|---|
| Sandbox name typed by hand ([OPEN_ITEMS.md](OPEN_ITEMS.md) item 70) | A credential that may not list sandboxes can type the sandbox name and connect; Connect no longer needs the sandbox-details permission; Tenant is filled after Connect; typed names are suggested next time |

**Not planned (decided 2026-12-06):** the remaining features — §4.3 saved queries, §4.5 autocomplete,
§4.6 Direct explorer, §4.11 charts, the rest of §4.13 shortcuts — and the dataset metadata columns in
[SYSTEM_DATASET.md](SYSTEM_DATASET.md) §4. Their write-ups are kept for reference.
