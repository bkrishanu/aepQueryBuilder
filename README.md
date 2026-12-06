# AEP Query Editor

A browser-based SQL workbench for **Adobe Experience Platform (AEP) Query Service**.
Connect with AEP API credentials or raw database parameters, browse every dataset and schema field in a searchable explorer, and run one or many SQL statements across up to ten editor tabs.

**Live:** https://aep-query-builder-1oz5.vercel.app

---

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Getting started (local)](#getting-started-local)
- [Connecting](#connecting)
- [Dataset Explorer](#dataset-explorer)
- [Query editor](#query-editor)
- [Results](#results)
- [Themes](#themes)
- [Console log](#console-log)
- [Security](#security)
- [Testing](#testing)
- [Deploying to Vercel](#deploying-to-vercel)
- [API reference](#api-reference)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)

---

## Features

| Area | What you get |
|------|--------------|
| **Connection** | Two modes — **AEP API** (OAuth server-to-server + sandbox picker) or **Direct Connection** (host / port / database / user / password) |
| **Credential security** | Uploaded config is verified with Adobe IMS and kept only in an encrypted, HttpOnly session cookie — never in browser storage |
| **Dataset Explorer** | Searchable tree of every customer dataset and Profile Snapshot, grouped into *Profile Enabled*, *Non Profile Enabled*, *Profile Snapshots* (by merge policy), *System* and *Segment Snapshot*; collapses to a slim rail to give the editor more room |
| **Schema browsing** | Expand a dataset to see its full field hierarchy with datatype icons; copy any fully qualified field path (arrays copied as `field[0]`) |
| **Query editor** | CodeMirror 6 SQL editor with syntax highlighting and autocompletion; runs the statement under the cursor or every selected statement; **Ctrl+Enter** to run; **Ctrl+Shift+F** to format; underlines the token a SQL error points at; fills the window height |
| **Query control** | Compact icon Run / Cancel / Explain / History / Format buttons with tooltips; Cancel stops the statement on the server where the database allows it (see [Cancelling](#query-results)); **Explain** shows the plan in a copyable monospace dialog |
| **Multiple tabs** | Up to 10 independent query tabs, each with its own editor and results; tabs can be renamed and are restored (names, SQL, order, active tab) after a reload. With the app open in several browser tabs, a tab saves only what changed in it (its edits, renames, and tabs it added or closed), so neither an idle one nor another one's saves lose your tabs or SQL — past 10 tabs between them, the ones open in the browser tab that saves are kept and the console says how many of the others were left out (saved profiles, query history and the theme are kept in step across browser tabs the same way); connecting in one browser tab disconnects the others (they share the cookies) instead of letting them run on the new connection |
| **Query history** | The last 50 executed queries per sandbox or Direct host, with time, duration and row count — load one back into the editor in a click. SQL text only: never results or credentials |
| **Results grid** | One result block per statement with Success / Failed status and PostgreSQL errors; pages of 100 rows (up to 10,000 per result set, streamed in batches); click-to-sort, per-column text / value filters, resizable and hideable columns, pinned first column; duplicate column names kept apart (`_id`, `_id (2)`); JSON / nested XDM values open in a collapsible tree viewer; sticky headers, 20-row × 5-column viewport; copy (TSV) and **CSV / JSON download** of the rows as displayed |
| **Connection profiles** | Save Direct Connection host / port / database / user as named profiles (never the password); names stay unique, even when two browser tabs save the same one |
| **Themes** | Light, Dark or System (follows the OS); remembered across sessions |
| **Session awareness** | Header countdown for the 1-hour credential session, a one-time warning 10 minutes before it ends with one-click renewal, and an automatic reset when it lapses (unless it was renewed in another browser tab, which is picked up) |
| **Reliability** | Every Postgres connection is closed on success, error, timeout or cancel — failed queries don't leak Query Service connection slots |
| **Console** | Timestamped activity log for every connection, query and explorer action |

---

## Architecture

```
frontend/   React 19 + Vite + Tailwind CSS 4 + CodeMirror 6
backend/    Node.js + Express 5 — AEP API proxy, OAuth, Postgres client, credential sessions
```

| Layer | Local URL | Responsibility |
|-------|-----------|----------------|
| Frontend | `http://localhost:5173` | All UI |
| Backend | `http://localhost:4000` | Adobe IMS token exchange, AEP Platform API calls, Postgres query execution, encrypted session cookie |

During development Vite proxies `/api/*` to the backend, so the browser only ever talks to one origin. In production Vercel does the same via `vercel.json` rewrites.

---

## Getting started (local)

### Prerequisites

| Tool | Version |
|------|---------|
| Node.js | 18+ |
| npm | 9+ |

### 1. Clone and install

```bash
git clone https://github.com/bkrishanu/aepQueryBuilder.git
cd aepQueryBuilder

cd frontend && npm install
cd ../backend && npm install
```

### 2. (Optional) set a session key

The backend encrypts your AEP credentials with a key derived from `SESSION_SECRET`.
Locally it is optional — without it a random key is generated at start-up and you simply re-upload your config after each backend restart.

```bash
cp backend/.env.example backend/.env
# generate a value and paste it into backend/.env as SESSION_SECRET=...
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

`backend/.env` also accepts these optional settings:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PG_DEFAULT_PORT` | `80` | Port used when a connection gives none (Query Service listens on 80; use 5432 for plain Postgres) |
| `QUERY_MAX_ROWS` | `10000` | Rows returned per result set; the rest are not fetched |
| `QUERY_MAX_RUN_ROWS` | `50000` | Rows returned in all by one run (every result set of one request), since the browser keeps every row it is sent. A result set cut short by it is marked as reaching the run's row limit. `0` turns it off |
| `QUERY_PAGE_SIZE` | `100` | Rows per page in the results grid |
| `QUERY_CURSOR_BATCH_SIZE` | `500` | Rows read from the database per cursor fetch |
| `QUERY_USE_CURSOR` | `true` | `false` streams every statement over the simple query protocol instead of a cursor (Query Service never uses cursors) |
| `QUERY_STATEMENT_TIMEOUT` | `240` | Seconds a statement may run before it is stopped and reported as *timed out*. `0` turns it off. On plain PostgreSQL the statement is cancelled and the run continues with the next statement. Query Service ignores cancels, so there the connection is closed instead: the rest of the run is skipped, and the query may still finish on the server |
| `QUERY_RUN_TIMEOUT` | `280` | Seconds a whole run (all statements of one request) may take. When it is reached the running statement is stopped the same way and the rest are skipped. `0` turns it off. Keep it below the host's function time limit (300 s on Vercel by default), so a run of several slow statements is stopped cleanly instead of being cut off |
| `RATE_LIMIT_REDIS_URL`, `RATE_LIMIT_REDIS_TOKEN` | — | A Redis database reachable over the Upstash REST API, to share the rate-limit counters and the list of ended sessions between all server instances (see [Security](#security)). The variables Upstash and Vercel's Redis integration set (`UPSTASH_REDIS_REST_URL` / `_TOKEN`, `KV_REST_API_URL` / `_TOKEN`) work too. Without one, both are per instance |
| `LOG_REQUESTS` | `true` | One JSON line per API request on stdout (Vercel: the function's logs): method, path, status, duration, error code, sandbox, and for query runs the host, statement / row counts and SQL error codes. Never SQL text, error messages, request bodies or credentials. `false` turns it off |
| `DIRECT_ALLOWED_HOSTS` | `*.platform-query.adobe.io` | Comma-separated hosts Direct Connection may reach. `*.example.com` matches subdomains; `*` allows any host |
| `DIRECT_ALLOWED_PORTS` | `80,5432` | Ports Direct Connection may use |
| `DIRECT_ALLOW_PRIVATE` | `false` | `true` lets Direct Connection reach private / loopback addresses (e.g. `localhost` Postgres in development). Never set it on a public deployment |
| `PG_TLS_VERIFY` | — | `all` verifies the server certificate for every host; by default only Query Service hosts (`*.adobe.io`) are verified, since other servers often use self-signed certificates |

### 3. Run

```bash
# terminal 1
cd backend
npm run dev        # restarts on file changes (node --watch); or: npm start

# terminal 2
cd frontend
npm run dev
```

Open **http://localhost:5173**.

---

## Connecting

Use the toggle in the **Configuration** card to choose a mode. The mode can't be switched while connected — disconnect first. After a successful connection the card collapses to a one-line summary; use the chevron to expand it again.

Reloading the page keeps the connection: the tab remembers its mode, sandbox and whether it was connected (in `sessionStorage`, never credentials). In AEP mode the sandboxes are loaded again and the same sandbox is reconnected while the credential session lasts; in Direct mode the page asks the backend whether the `aep_direct` cookie still holds the connection.

### Mode 1 — AEP API

#### Prepare a config file

Create a `.json` file from your **OAuth Server-to-Server** credential in the [Adobe Developer Console](https://developer.adobe.com/console):

```json
{
  "CLIENT_SECRET": "your_client_secret",
  "API_KEY":       "your_client_id",
  "SCOPES":        "openid, AdobeID, read_organizations, additional_info.projectedProductContext, session",
  "IMS_ORG":       "XXXXXXXXXXXXXXXXXXXXXXXX@AdobeOrg"
}
```

| Key | Required | Description |
|-----|:--------:|-------------|
| `API_KEY` | ✅ | Client ID of the credential |
| `CLIENT_SECRET` | ✅ | Client secret of the credential |
| `SCOPES` | ✅ | Comma-separated OAuth scopes (spaces after commas are normalised automatically) |
| `IMS_ORG` | ✅ | IMS Organization ID |

Any other keys (e.g. `TECHNICAL_ACCOUNT_ID`) are ignored. The credential needs access to Query Service, Catalog, Schema Registry, Sandbox Management and (for Profile Snapshots) the Real-Time Customer Profile merge policy API.

#### Steps

1. **Upload Config JSON** — the backend verifies the credentials with Adobe IMS. On success the card shows **Secured in session** and **Organization** is filled in. Invalid credentials are rejected immediately with Adobe's error message.
2. **Load Sandboxes** — lists all of the org's sandboxes (every page of Adobe's list) and fills in **Tenant**.
3. **Select a sandbox → Connect** — the header pill turns green and the Dataset Explorer starts loading.

   **Credential that can't list sandboxes.** If Load Sandboxes is refused (*This API credential is not allowed to list sandboxes*: the product profile lacks *Sandbox Administration › View Sandboxes*), the error stays and the picker becomes a **Sandbox name** field: type the sandbox's technical name (for example `prod` or `dev-2`, not its title) and press **Enter** or **Connect**. Upper case is lower-cased; only lowercase letters, digits and hyphens are accepted. Querying and the Dataset Explorer then work as usual, and **Tenant** is filled from the Query Service host. A reload reconnects to the typed sandbox, and names that connected are suggested next time (kept per organization in `localStorage`, names only). **Pick from list** tries loading the list again. Load Sandboxes always runs first, so once the permission is granted the picker comes back by itself.
4. **Disconnect** ends the connection. **Forget** (next to *Secured in session*, available when disconnected) deletes the stored credentials. **Re-upload Config** replaces them: a config for the same org keeps the sandbox list and the connection (it renews the session); one for another org disconnects.

The credential session lasts **1 hour** and survives page refreshes. The header shows a live countdown (amber in the last 10 minutes, red in the last 2). Ten minutes before the end a warning appears once per session; **Renew session** re-uploads the config — with a config for the same org the sandbox, connection and running queries are kept. When the countdown reaches zero the app checks with the server: if the session was renewed in another browser tab, the countdown follows it; otherwise the app resets the AEP state straight away (rather than letting the next query fail) and asks you to upload the config again.

### Mode 2 — Direct Connection

Connect straight to the AEP Query Service host with Postgres credentials (for example the ones under **Queries → Credentials** in AEP), without AEP APIs.

**Allowed hosts.** So the public site can't be used to reach other servers, Direct Connection only accepts hosts matching `DIRECT_ALLOWED_HOSTS` (default `*.platform-query.adobe.io`) on `DIRECT_ALLOWED_PORTS` (default `80,5432`), and never a host that resolves to a private, loopback or link-local address. Other hosts are refused with *"Direct Connection is limited to …"*. To query your own PostgreSQL server (for example locally), set these in `backend/.env` — see [Getting started](#2-optional-set-a-session-key).

| Field | Example | Notes |
|-------|---------|-------|
| Host | `acme.platform-query.adobe.io` | Required |
| Port | `80` | Blank uses the backend default (`PG_DEFAULT_PORT`, 80) |
| Database | `prod:all` | Required |
| User | `ABC123@AdobeOrg` | Required |
| Password | `••••••` | Sent once, at **Connect**; the backend keeps it in an encrypted HttpOnly cookie for 8 hours (until **Disconnect**). Never in browser storage |

Host, port, database and user are remembered in `sessionStorage` for the tab's lifetime. SSL is always used; certificates are verified for Query Service hosts. The Dataset Explorer is only available in AEP API mode.

**Saved profiles** — the *Saved Profile* row above the fields keeps reusable connections in `localStorage`:

| Action | Effect |
|--------|--------|
| Select a profile | Fills host, port, database and user (still editable). The password is cleared if the user changes |
| **Save as new** | Saves the current fields under a new name |
| **Update** | Writes the current fields into the selected profile (enabled once they differ) |
| **Rename** / **Delete** | Rename or remove the selected profile (delete asks for confirmation) |

Profiles never contain the password, a session token or any other secret. Pasting a connect string (**Fill Fields**) works as before.

---

## Dataset Explorer

The panel to the left of the query editor (above it on small screens) lists the datasets in the connected sandbox.

Once connected, the collapse button in the panel header folds the explorer into a slim rail on wide screens (down to its header strip on small screens), so the query editor gets the space. Click the rail or the button again to expand it. Loaded datasets, expanded nodes, search and scroll position are kept; nothing is reloaded.

### Sections

```text
Profile Enabled                 customer datasets with tags.unifiedProfile = enabled:true
 └── dataset_a        1,234     ← table name, record count
      └── _tenant
           └── attributes
                └── email

Non Profile Enabled             all other customer datasets
 └── dataset_b       98,765

Profile Snapshots               SYSTEM datasets named "Profile-Snapshot*"
 ├── Default Time-based  [DEFAULT] [EDGE ACTIVE]    ← merge policy
 │    └── profile_snapshot_export_…   12,345
 └── Gold Customers
      └── profile_snapshot_export_…    6,789

System                          AJO / journey system datasets (fixed list, by name)
 └── ajo_message_feedback_event_dataset   ← expands to schema fields

Segment Snapshot                datasets named "Segmentdefinition-Snapshot*"
 └── segmentdefinition_snapshot_abc       ← expands to schema fields
```

| What | Source |
|------|--------|
| Which datasets appear | `classification.managedBy = "CUSTOMER"`; `managedBy = "SYSTEM"` whose name starts with `Profile-Snapshot`; any dataset whose name starts with `Segmentdefinition-Snapshot` (case-insensitive, shown only under *Segment Snapshot*); and non-customer datasets whose name matches the `SYSTEM_DATASET_NAMES` list in `backend/routes/explorer.js` (AJO datasets, *Journeys*, *Journey Step Events*). All other system datasets are hidden. |
| Dataset name | `tags["adobe/pqs/table"]` (the name you query) |
| Record count | `extensions.adobe_lakeHouse.metrics.rowCount`, formatted `1,234,567` |
| Profile Enabled | `tags.unifiedProfile[0] = "enabled:true"` |
| Merge policy | `tags.unifiedProfile` entry `mergePolicyId:<id>` → name, `default` (**DEFAULT** badge) and `isActiveOnEdge` (**EDGE ACTIVE** badge) from the merge policy API |

### Loading behaviour

- All Catalog pages (100 datasets each) are fetched automatically and streamed in as they arrive — the tree is usable before loading finishes. Duplicates are removed.
- Merge policies are fetched once per ID and cached for the sandbox; refreshes skip ones already known.
- A dataset's **schema is loaded only when you expand it**, then cached. Datasets sharing a schema reuse it. Profile Snapshot datasets have no schema view and never call the Schema Registry. System and Segment Snapshot datasets expand to their schema fields like customer datasets.
- The **refresh** button reloads the list while keeping the current tree visible; expanded schemas refresh in the background.

### Schema fields

Fields are shown by **name** (not title) at any nesting depth, with an icon per datatype — hover the icon for the exact type:

| Icon | Types |
|------|-------|
| Text | string |
| Hash | integer, long, short, byte |
| Calculator | number, double, float |
| Toggle | boolean |
| Calendar | date |
| Clock | date-time |
| Folder | object |
| List | array (tooltip shows the item type, e.g. `array<string>`) |
| Layers | map |
| File | unknown |

### Copying

Hover any dataset or field and click the copy icon (or press **C** on the selected row). A toast confirms what was copied.

| Row | Copied value |
|-----|--------------|
| Dataset | table name, e.g. `customer_events` |
| Field | fully qualified path, e.g. `_tenant.attributes.email` |
| Field under an array | each array addresses its first element: `customer.orders[0].items[0].productId` |
| Array of primitives | `customer.emails[0]` |
| Array of arrays | `matrix[0][0]` |

The tree always shows plain names; `[0]` appears only in the copied value (and the hover tooltip).

### Search and navigation

- **Search** filters as you type, case-insensitively, across dataset names and merge policy names. Matches are highlighted and group counts show `matches / total`. A matching merge policy shows all of its snapshot datasets.
- The search bar stays fixed; only the tree scrolls. Only on-screen rows are rendered, so thousands of datasets and fields stay smooth.
- **Keyboard:** click the tree (or press ↓ in the search box), then

  | Key | Action |
  |-----|--------|
  | ↑ / ↓, Home / End, PgUp / PgDn | Move selection |
  | → | Expand, or step into the first child |
  | ← | Collapse, or jump to the parent |
  | Enter / Space | Toggle expand |
  | C | Copy the selected dataset name or field path |

- Expanded nodes, search text, scroll position, loaded datasets and schemas are kept per org + sandbox — across refreshes, disconnect / reconnect and sandbox switches.

---

## Query editor

CodeMirror 6 with a DBeaver-style light theme: line numbers, bracket matching, active-line highlight, SQL autocompletion and syntax colours (bold blue keywords, red strings, green numbers, italic comments, purple `NULL` / `TRUE` / `FALSE`). In the dark theme it switches to One Dark syntax colours. Font: Cascadia Code → Consolas → Courier New.

On large screens the editor fills the window height (at least 420px) and widens when the Dataset Explorer is collapsed.

### Tabs

| Action | How |
|--------|-----|
| Add a tab | `+` next to the tabs (hidden once 10 are open; the tab strip scrolls when they don't fit) |
| Switch | Click a tab — editor text and results are preserved |
| Close | `×` on the tab (the last tab can't be closed) |
| Rename | Double-click the tab (or focus it and press **F2**), type, **Enter**. **Esc** cancels; an empty name restores *Query N* |
| Run | **▶ Run** (or **Ctrl+Enter**; **⌘ Enter** also works on macOS) runs the active tab |
| Cancel | **■ Cancel** appears while a query runs. On plain PostgreSQL it stops any statement. On Query Service it stops `INSERT INTO` and `CREATE TABLE … AS`; a `SELECT` can't be stopped there, so Cancel stops waiting and the query finishes on the server |
| Explain | The **Explain** icon runs `EXPLAIN <query>` for the same statements Run would execute and shows the plan in a dialog — monospace, indentation preserved, scrollable, with copy. Errors are shown in the dialog; the editor content is never changed |
| Format | The **Format** icon (or **Ctrl+Shift+F**; **⌘ ⇧ F** on macOS) lays out the selection, or the whole tab when nothing is selected: one clause per line, indented, keywords in upper case. Only whitespace and keyword case change; strings, quoted names, comments and `$$ … $$` blocks are left exactly as written (comments are read as the target reads them: Query Service ends a block comment at the first `*/`, plain PostgreSQL lets them nest), and if formatting would change anything else (or the SQL can't be parsed) the editor is left alone and the console says why. **Ctrl+Z** undoes it |
| History | The **History** icon opens the recent queries for the current sandbox / host (see [Query history](#query-history)) |

Tabs persist in `localStorage`: after a reload every tab comes back with its name, SQL, order and the active tab selected. Restored queries are **not** run — only the editor state is restored.

### Query history

Every finished run is recorded for its target — the AEP sandbox (per org) or the Direct Connection host / port / database. Each entry keeps the SQL text, when it ran, how long it took, the rows returned and whether it succeeded. The last **50** entries per target are kept (oldest dropped first; re-running a query moves it to the top). Search the list, click an entry to load it into the active tab (it is not run), remove single entries or **Clear history**.

History is stored in `localStorage` and never contains query results, session data, passwords or tokens.

### What Run / Ctrl+Enter runs

Statements end with `;`. Semicolons inside strings, quoted identifiers, `$$` bodies and comments are ignored.

| Situation | Runs |
|-----------|------|
| One statement in the editor | That statement |
| Several statements, nothing selected | The statement under the cursor |
| Text is selected | Every statement in the selection, in order |

When several statements run, each gets its own result block marked **Success** or **Failed** (with the PostgreSQL error and its line/column). A failing statement doesn't stop the ones after it. A second Run while a query is in flight is ignored.

Each tab has **Editor** and **Results** sub-tabs; Results shows a row-count badge after a query runs (or the number of result sets, red if any failed). Run, Explain and Format (buttons, Ctrl+Enter and Ctrl+Shift+F) work from either sub-tab and go by the editor's cursor and selection, which are kept while Results shows (as is Ctrl+Z).

---

## Results

- Header shows the row count, column count and execution time. Statements that return no columns (`SET`, `CREATE`, `INSERT` …) show the command and rows affected.
- When several statements run, each gets its own block with a **Success** / **Failed** chip and the statement text, under a summary line (`3 statements · 2 succeeded · 1 failed`).
- A failed statement shows the PostgreSQL error, the line and column it points at, and any hint. Query Service often writes the place (`line 2:3`) and the real SQLSTATE only in the message; they are read from there. A message longer than 600 characters or 10 lines is cut short with **Show more**. Statements after it still run; if the connection itself drops, the rest are marked **Skipped**.
- Values are shown as the database sends them: big integers and decimals keep every digit, dates and timestamps their exact text. Query Service sends `binary` columns as NULL even when they hold a value; use `hex(col)` or `base64(col)` to see them.
- A cancelled run shows **Query cancelled**; a run that couldn't start (auth, connection) shows **Query failed** with the reason.
- Up to **5 columns** share the full width; more columns get a fixed width with horizontal scrolling.
- Up to **20 rows** are visible; more rows scroll vertically with a sticky header.
- The **first column is pinned** and stays visible while scrolling sideways (toggle in the column picker).

### Exploring results

All of this works on the rows already fetched — nothing re-runs the query.

| Action | How |
|--------|-----|
| Sort | Click a column header: ascending → descending → unsorted (arrow shows the direction). Numbers, including numeric strings, sort by value; nulls sort last |
| Filter | The filter icon in a header: **Contains…** text search, plus a checklist of values with counts when the column has ≤ 100 distinct values. Active filters are highlighted in the header and listed above the grid as removable chips; the pager shows *filtered from N* |
| Resize | Drag a header's right edge (or focus it and use ← / →). **Reset widths** in the column picker undoes it |
| Show / hide columns | The **Columns** icon opens the column picker (show all, pin first column; a search box once there are more than 8 columns) |
| Full value | Click a long or JSON cell (including JSON stored as text), or double-click any cell. JSON and nested XDM objects / arrays open as a collapsible tree (expand / collapse all) with a raw JSON toggle and copy |

### Copy and download

The icons on each result block act on the rows **as displayed** — visible columns only, with the active filters and sort, across every page:

- **Copy** — tab-delimited text with headers; paste straight into Excel or Google Sheets. Text that would run as a formula is prefixed with `'`, as in the CSV download.
- **Download CSV** — RFC 4180 CSV with a header row (UTF-8 with BOM so Excel opens it correctly). Text that a spreadsheet would run as a formula (starting with `=`, `+`, `-` or `@`) is prefixed with `'`; numbers are unchanged.
- **Download JSON** — an array of row objects keyed by column name; nested values stay structured.

Files are generated in the browser (`query-results-YYYYMMDD-HHMMSS.csv`); no data is sent anywhere.

---

## Themes

The sun / moon / monitor switch in the header picks **Light**, **Dark** or **System** (follows the OS `prefers-color-scheme`, live). The choice is saved in `localStorage` and applied before the first paint, so reloads don't flash. Colours ease between themes (skipped when the OS asks for reduced motion).

---

## Console log

A terminal-style panel at the bottom records every action with a millisecond timestamp — `›` info, `⚠` warning, `✖` error. It auto-scrolls to the newest entry; **Clear** empties it.

---

## Security

| Concern | How it's handled |
|---------|------------------|
| Config secrets in the browser | The config is posted once to `POST /api/session`, verified with Adobe IMS, encrypted with **AES-256-GCM** and returned as the `aep_session` cookie: **HttpOnly** (page scripts can't read it), **SameSite=Strict** (not sent cross-site), **Secure** over HTTPS, scoped to `/api`. Nothing is written to `sessionStorage` / `localStorage`; config left there by older versions is deleted on load. |
| Secrets in requests | Credentials are sent once (config upload, or Direct **Connect**) and never again. AEP routes decrypt them from `aep_session`, Direct queries from `aep_direct` (same encryption and cookie flags), and ignore any credential fields a client sends. |
| Direct Connection targets | Only hosts in `DIRECT_ALLOWED_HOSTS` (default `*.platform-query.adobe.io`) on `DIRECT_ALLOWED_PORTS`, and never one resolving to a private, loopback or link-local address (including IPv6 forms that can wrap one: IPv4-mapped or -compatible, NAT64, 6to4, Teredo) — so the backend can't be used to reach internal services or scan ports. Checked at Connect and again for every query. The connection goes to the IP address that was checked (the host name is still used for the TLS certificate check), so a DNS answer that changes between the check and the connection (DNS rebinding) can't redirect it. |
| Brute force | `POST /api/session` and `POST /api/connect/direct` allow 20 refused attempts per 15 minutes per IP (`429` after that), each with its own counter. Attempts that succeed don't count, so an office sharing one address isn't locked out by ordinary sign-ins. Counters are in memory — per function instance on Vercel — unless `RATE_LIMIT_REDIS_URL` / `_TOKEN` point at a shared Redis store, which makes the limit hold across every instance. The store keeps only a hash of the address; if it can't be reached, requests are let through and the error is logged. |
| Cross-site requests | No CORS headers are sent, so other sites' scripts can't call the API or read its responses; cookies are `SameSite=Strict`. |
| Page headers | Set by Vercel from `vercel.json`: a **Content-Security-Policy** that allows scripts, styles, fonts and requests from the app's own origin only (no inline scripts) and `frame-ancestors 'none'`, plus `X-Frame-Options: DENY`, so the app can't be framed by another site (clickjacking); `X-Content-Type-Options: nosniff`, a `Referrer-Policy` and a `Permissions-Policy`. API answers also carry `nosniff`, no-framing and `Cache-Control: no-store`. `npm run preview` serves the build with the same headers. |
| Spreadsheet formulas in exports | **Download CSV** and **Copy** prefix text starting with `=`, `+`, `-` or `@` with `'`, so query data can't run as a formula when the file is opened or the rows are pasted into a spreadsheet (CSV injection). Plain numbers such as `-5` are left as they are. |
| TLS | Connections to Query Service verify its certificate; other hosts only with `PG_TLS_VERIFY=all`. |
| Expiry and tampering | Sessions expire after 1 hour (checked inside the encrypted payload as well as by the cookie). Modified, expired or malformed cookies are rejected like a missing one, so **Forget** and signing in can always replace them. |
| Ending a session | Each session cookie carries a random session id. **Forget**, Direct **Disconnect** and signing in again clear the cookie *and* list its id as ended until it would have expired, so a copy of the cookie taken elsewhere stops working too. With the shared Redis store (`RATE_LIMIT_REDIS_URL` / `_TOKEN`) the list holds across every server instance; without it, each instance keeps its own. If the store can't be reached, sessions are let through and the error is logged. |
| Browser storage | `localStorage` holds only non-sensitive state: the theme, query tabs (names + SQL), query history (SQL text, time, duration, row count, status), Direct Connection profiles (host, port, database, user) and sandbox names typed by hand (per organization). Never query results, passwords, session data or tokens. If the browser blocks site storage, the app still works without these. An unexpected error shows a "Something went wrong" message with **Reload** instead of a blank page. |
| Server state | No credentials or session data — the cookies carry them, which suits serverless hosting. The server keeps only the ids of sessions that were ended early, and the rate-limit counters. Rotating `SESSION_SECRET` signs everyone out. |
| Access tokens | Never stored. A fresh IMS token is requested per backend call and lives only in memory for that request. |
| Direct-mode password | In the form while you type it, then only in the encrypted `aep_direct` cookie (8 hours, ended on **Disconnect**); never in browser storage. |

---

## Testing

```bash
cd backend && npm test      # API tests, ~15 s
cd frontend && npm test     # SQL formatting, statement splitting, cell values / export
cd frontend && npm run build && npm run test:e2e   # browser test, ~30 s
cd frontend && npm run test:behaviour             # behaviour matrix, after the build
```

No credentials or network access to Adobe are needed:

- **`backend/test/`** loads `server.js` with Adobe's APIs replaced by a fake `axios` and talks to it over HTTP. `direct.test.js` runs against a small fake PostgreSQL server (`test/helpers/fake-postgres.js`) that speaks the wire protocol over TLS, so the real `pg` client, streaming, Cancel and the statement timeout are exercised end to end. Its certificate is generated with `openssl` when the tests start (on Windows the copy that ships with Git for Windows is used); without `openssl` those tests are skipped. `policy.test.js` resolves two public host names, so it needs DNS. `ratelimit.test.js` runs the shared rate-limit store against a fake Upstash REST server, and `runtimeout.test.js` checks `QUERY_RUN_TIMEOUT`.
- **`frontend/test/`** tests the pure modules with Node's built-in runner.
- **`frontend/e2e/behaviour.mjs`** checks the rows of [docs/BEHAVIOUR_MATRIX.md](docs/BEHAVIOUR_MATRIX.md): each feature through every way to trigger it (Ctrl+Enter in the editor or elsewhere, the buttons on the Editor and Results tabs) and in each state (not connected, running, a dialog open). It shares the set-up of the browser test below (`e2e/harness.mjs`).
- **`frontend/e2e/run.mjs`** is the browser test. It serves the production build with `vite preview` (so the production security headers apply) and drives it in headless Chrome or Edge (`puppeteer-core`; the browser is found at `CHROME_PATH` or the usual install paths). The backend runs with Adobe's APIs faked and the fake PostgreSQL server behind both modes (`backend/test/helpers/e2e-server.js`), so the backend's packages must be installed too. It checks the headers and Content-Security-Policy, AEP upload / Load Sandboxes / Connect, the Dataset Explorer (datasets, merge-policy groups, schemas, Refresh, switching sandboxes), Format and a query run, both connections surviving a reload, Forget and Disconnect ending the session (a copied cookie is refused), Connect right after Disconnect on a slow network, that the app refuses to load in another site's frame, that it still renders when the browser blocks site storage, that date and time values show as the database wrote them, that a connection changed in another browser tab (Direct and AEP) is refused rather than used, that an idle second browser tab doesn't overwrite saved SQL and a query tab added in another browser tab is kept (and, past 10 tabs, the ones open in the saving browser tab), that closing a background query tab keeps the current one, that closing a query tab with a running query cancels it with its statement, that profiles saved in two browser tabs are all kept and history and the theme follow another browser tab, that a session renewed in another browser tab keeps this tab connected, that a tab that isn't connected picks up another org signed in elsewhere, that Forget / Upload and the mode switch are locked while sandboxes load or Connect runs, that an open dialog keeps Tab inside it and doesn't let Ctrl+Enter run the query behind it, and that a page left open across a deploy says a newer version is live (Format, the Dataset Explorer) instead of blaming the connection or failing as a whole, that after a network error the Dataset Explorer loads again with Try again, and that Query Service errors (place and SQLSTATE written only in the message) are located and marked in the editor, with long messages cut short.

**CI.** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs the backend lint and tests, the frontend lint, tests and build, and the browser test on every push to `master` and on pull requests. To keep a commit that fails CI from going live, turn on Vercel's Deployment Checks (see [Deploying](#deploying-to-vercel)).

---
## Deploying to Vercel

The root `vercel.json` defines two services on one domain:

| Service | Root | Runs as |
|---------|------|---------|
| `frontend` | `frontend/` | Vite build, served as a static SPA |
| `backend` | `backend/` | Express app (`server.js`) as a Node serverless function (maximum duration 300 s, the default with Fluid Compute; see `QUERY_RUN_TIMEOUT`) |

Requests to `/api/*` are routed to the backend; everything else to the frontend.

### Steps

1. Import `bkrishanu/aepQueryBuilder` at [vercel.com/new](https://vercel.com/new). Vercel picks up `vercel.json`.
2. **Set `SESSION_SECRET`** (Project → Settings → Environment Variables, Production) to 32+ random characters. **Without it the deployed backend refuses to create sessions and config upload fails** with *"Server misconfigured: SESSION_SECRET … must be set"*.
3. Deploy. Every push to `master` redeploys automatically.
4. **Make production wait for CI:** Project → Settings → Deployment Checks → add the GitHub checks *Backend lint and tests*, *Frontend lint, tests and build* and *Browser test*. Vercel still builds every push, but promotes it to production only once those checks pass.

> Environment variable changes only apply to **new** deployments — redeploy after adding or changing `SESSION_SECRET`.
>
> Vercel blocks deployments whose commit author email isn't linked to a GitHub account. Set the repo's Git email to your GitHub email (`git config user.email "you@example.com"`) and push a new commit; redeploying an older commit keeps its original author.

---

## API reference

All endpoints return `{ "error": "…" }` with a 4xx/5xx status on failure — never an HTML error page. Request bodies may be up to 1 MB; a larger one gets `413` (`code: "TOO_LARGE"`), malformed JSON `400` (`BAD_JSON`), an unknown `/api` path `404` (`NOT_FOUND`).

### Session

| Method | Endpoint | Body | Result |
|--------|----------|------|--------|
| `POST` | `/api/session` | config JSON | Verifies with IMS, sets `aep_session` cookie, returns `{ IMS_ORG, expiresAt }` |
| `GET` | `/api/session` | — | `{ IMS_ORG, expiresAt }` or `401` |
| `DELETE` | `/api/session` | — | Clears the cookie (`204`) |

### AEP API mode (require the session cookie)

Without a valid cookie these return `401 { "code": "SESSION_REQUIRED" }`. Where `SANDBOX_NAME` is listed it is required (text, at most 255 characters); otherwise `400`. Every route also takes an optional `expectOrg`, the org the page shows; when the session cookie now holds another org (a config uploaded in another browser tab) the answer is `409 { "code": "CONNECTION_CHANGED" }` and nothing runs.

| Method | Endpoint | Body | Result |
|--------|----------|------|--------|
| `POST` | `/api/sandboxes` | — | `{ sandboxes: [{ name, title }], tenant }` |
| `POST` | `/api/connect` | `SANDBOX_NAME` (lowercase letters, digits and hyphens, else `400`) | Verifies Postgres connectivity; `{ host, port, dbName, username, tenant }`. A sandbox that doesn't exist gets `404 SANDBOX_NOT_FOUND`. If Sandbox Management refuses the sandbox details (`401` / `403`: no View Sandboxes permission), Connect goes on — Query Service checks the sandbox too |
| `POST` | `/api/query` | `SANDBOX_NAME`, `queries` (array) or `query` | NDJSON stream — see [Query results](#query-results) |
| `POST` | `/api/datasets` | `SANDBOX_NAME`, `knownMergePolicyIds?` | NDJSON stream of `page`, `mergePolicies`, `done` / `error` messages |
| `POST` | `/api/schema` | `SANDBOX_NAME`, `schemaId` | `{ schemaId, title, fields: [{ name, type, itemType?, arrayDims?, children? }] }` |

### Direct Connection mode

| Method | Endpoint | Body | Result |
|--------|----------|------|--------|
| `POST` | `/api/connect/direct` | `host`, `port`, `dbName`, `user`, `password` | Checks the host against the policy, verifies connectivity, sets the `aep_direct` cookie; `{ host, port, dbName, user, expiresAt }`. `403` for a host that isn't allowed |
| `POST` | `/api/query/direct` | `queries` (array) or `query`, and optionally `expect` (`{ host, port, dbName, user }` as Connect returned them) — credentials come from the cookie | NDJSON stream — see [Query results](#query-results). Without a valid cookie: `401 { "code": "DIRECT_SESSION_REQUIRED" }`; when the cookie holds another connection than `expect` (Connect in another browser tab): `409 { "code": "CONNECTION_CHANGED" }` |
| `GET` | `/api/connect/direct` | — | The connection in the `aep_direct` cookie, `{ host, port, dbName, user, expiresAt }` (never the password), or `401 DIRECT_SESSION_REQUIRED`. Used to restore the connection after a reload |
| `DELETE` | `/api/connect/direct` | — | Clears the `aep_direct` cookie (`204`) |
| `GET` | `/api/config` | — | `{ defaultPort, limits: { maxRows, maxRunRows, pageSize, batchSize, statementTimeoutMs, runTimeoutMs }, rateLimitStore }` — `rateLimitStore` is `shared` when the Redis store is configured, else `memory` |
| `POST` | `/api/query/cancel` | `token` (from `started`), `statement`, `startedAt` (from `statement`) | Postgres CancelRequest, plus a Query Service API cancel in AEP mode; `{ sent, api }` |

### Query results

Statements run one after another on a single connection, which is always closed afterwards (success, error or cancel). Rows are read `QUERY_CURSOR_BATCH_SIZE` at a time — through a cursor (`pg-cursor`) on PostgreSQL, and as a streamed simple query on Query Service (`*.adobe.io`), which mishandles cursor fetches — and written to the response as they arrive, so the backend holds one batch, never the whole result. Each result set stops at `QUERY_MAX_ROWS`, and a run at `QUERY_MAX_RUN_ROWS` rows in all; the browser keeps those rows and pages through them without re-running the query. The response is newline-delimited JSON:

```js
{ type: 'started', cancelToken, limits }  // connected; token is null without SESSION_SECRET
{ type: 'statement', index, startedAt }   // before each statement runs
{ type: 'columns', seq, index, columns }  // result set seq (of statement index) opens
{ type: 'rows', seq, rows }               // a batch of rows — arrays in column order
{ type: 'done', results, duration }       // the run finished; results[seq] describes result set seq
{ type: 'error', error, httpStatus }      // the run never started (auth, connection parameters, connection failure)
```

Rows are arrays rather than objects so columns that share a name (`SELECT w._id, m._id …`) keep their own values. Each column is `{ name, label, dataTypeID }`; `label` is unique (`_id`, `_id (2)`). Dates, times, timestamps and intervals arrive as the database writes them (`2024-01-01 10:00:00.123456`), never converted to the server's time zone; `bigint` and `numeric` arrive as text, so no digits are lost. Each entry in `results` is one result set, without its rows:

```js
{ statement, index, status: 'success' | 'error' | 'cancelled' | 'skipped', columns, rowCount, command, duration,
  truncated?,                                       // true when QUERY_MAX_ROWS (or QUERY_MAX_RUN_ROWS) cut the result short
  runLimit?,                                        // true when it was the run's total, QUERY_MAX_RUN_ROWS
  timedOut?,                                        // true when QUERY_STATEMENT_TIMEOUT stopped it (status 'error', code 57014, httpStatus 504)
  error?, code?, position?, hint?, httpStatus? }    // error fields only when status !== 'success'
```

The HTTP status (200) is sent before any SQL runs, so a SQL error is reported in its entry: the Postgres `code` (SQLSTATE), `position` and `httpStatus` — `400` for errors in the query (syntax, unknown table or column, bad data, unsupported feature), `500` for server-side failures (connection, resources, internal errors). The editor uses `position` to underline the failing token. Requests rejected before the stream starts (empty query, too many statements) return a real `400`.

**Cancelling.** What can be stopped depends on the database:

| Database | Statement | What Cancel does |
|----------|-----------|------------------|
| PostgreSQL (Direct mode) | Any | Cancels it on the server |
| Query Service (AEP mode) | `INSERT INTO`, `CREATE TABLE … AS` | Cancels it through the Query Service API |
| Query Service | `SELECT` and everything else | Can't be cancelled — Query Service ignores the Postgres cancel signal, and its API rejects the request (*"Only batch queries issued over HTTP and CTAS or INSERT INTO queries can be canceled"*). The editor stops waiting at once and says so; the query finishes on the server and its results are discarded |

In a multi-statement run, the stream keeps being read in the background after a `SELECT` is let go, so any later `INSERT INTO` / `CREATE TABLE … AS` in the run is cancelled as it starts. Query Service is recognised by AEP mode or a Direct host ending in `adobe.io`.

Cancel posts the `cancelToken` and the running statement to `/api/query/cancel`. The token is encrypted with `SESSION_SECRET`, so it can't be forged to target another host. Any server instance can handle the cancel, which matters on Vercel, where the function running the query isn't told when the browser drops the request. The endpoint does two things:

1. Sends a PostgreSQL CancelRequest. Plain PostgreSQL honours this; Query Service ignores it.
2. In AEP mode, for `INSERT INTO` and `CREATE TABLE … AS`, cancels through the Query Service API. The API can't filter by SQL text, so the server lists queries created since the statement started (including hidden ones, `excludeHidden=false`), picks the newest unfinished one whose SQL matches the running statement, and sends `PATCH /data/foundation/query/queries/{id}` with `{ "op": "cancel" }`. Queries from Postgres clients (client `Generic PostgreSQL`) appear in the listing a few seconds after they start, so the lookup is retried every 1.5 seconds for about 10 seconds. It stops early if the query has already finished. This uses the session cookie's credentials. Direct mode has no API credentials, so only step 1 applies there.

Once the database stops the statement it comes back as `cancelled` and the rest of the run as `skipped`. The editor waits up to 30 seconds for this; otherwise it reports *Cancel not confirmed* — the query may still be running. The console logs what each path did, including the recent queries the API returned when nothing matched.

---

## Project structure

```
aepQueryBuilder/
├── frontend/
│   ├── src/
│   │   ├── App.jsx              Page layout and connection state: wires the card, forms, workspace and console
│   │   ├── ConnectionCard.jsx   Configuration card: connection summary, AEP / Direct switch, collapsible body
│   │   ├── AepConnectionForm.jsx    Config upload, org / tenant, Load Sandboxes, sandbox picker, Connect
│   │   ├── DirectConnectionForm.jsx Profiles, connect-string paste, Postgres fields, Connect
│   │   ├── connectString.js     psql / libpq / postgres:// connect-string parser
│   │   ├── useQueryTabs.js      Query tabs: add / close / rename, keyboard navigation, persistence
│   │   ├── QueryTabs.jsx        The tab strip
│   │   ├── ConsolePanel.jsx     Console log
│   │   ├── ui.jsx               Small shared pieces: Logo, Label, ReadonlyField, StatusPill, CardTitle
│   │   ├── tokens.js            Shared Tailwind class tokens (C), input and label styles
│   │   ├── DatasetExplorer.jsx  Virtualized dataset / schema / merge-policy tree
│   │   ├── QueryPane.jsx        Editor + results for one query tab, cell viewer, Explain dialog
│   │   ├── ResultGrid.jsx       Results table, filter popover, column picker, filter chips
│   │   ├── resultView.js        Sort / filter / column state of one result set
│   │   ├── sandboxNames.js      Sandbox names typed by hand: the name rule and recently used names
│   │   ├── cellValues.js        Cell formatting, sorting, filtering, CSV / JSON / TSV export
│   │   ├── JsonTree.jsx         Collapsible JSON / XDM tree for the cell viewer
│   │   ├── Overlay.jsx          Modal and anchored popover primitives
│   │   ├── SqlEditor.jsx        CodeMirror 6 SQL editor, light / dark themes, Ctrl+Enter / Ctrl+Shift+F keymap
│   │   ├── sqlFormat.js         SQL formatter (sql-formatter) with a check that only layout and keyword case change
│   │   ├── sqlStatements.js     Statement splitting and cursor / selection resolution
│   │   ├── HistoryPanel.jsx     Query history dropdown
│   │   ├── queryHistory.js      Query history storage (per sandbox / host)
│   │   ├── ConnectionProfiles.jsx  Saved Direct Connection profile controls
│   │   ├── profiles.js          Profile storage (no passwords)
│   │   ├── Session.jsx          Session countdown and expiry warning
│   │   ├── ThemeToggle.jsx      Light / Dark / System switch
│   │   ├── theme.js             Theme preference + resolution
│   │   ├── storage.js           Guarded localStorage / sessionStorage helpers and keys
│   │   ├── clipboard.js         Copy to the clipboard, with a fallback for plain-http pages
│   │   ├── ErrorBoundary.jsx    "Something went wrong" + Reload instead of a blank page
│   │   ├── Button.jsx           Shared button and icon-button (tooltip) components
│   │   ├── api.js               Shared API client + session-expiry signal
│   │   └── index.css            Tailwind entry, theme tokens + dark palette, scrollbars, animations
│   ├── test/                    Unit tests (node --test)
│   ├── e2e/run.mjs              Browser test (headless Chrome / Edge against the production build)
│   ├── public/                  Logo, favicons, theme-init.js (theme before first paint)
│   └── vite.config.js           Vite + Tailwind + /api dev proxy; libraries split into cacheable chunks
├── backend/
│   ├── server.js                Entry point: middleware, /api/config, mounts the routes, listens
│   ├── routes/                  session.js · aep.js (sandboxes, connect, query) · cancel.js · direct.js · explorer.js
│   ├── lib/                     env · middleware (request log, headers, rate limits) · redis (shared store) · rateLimitStore ·
│   │                            revocation (ended sessions) · session (sealed cookies) · aep (IMS,
│   │                            headers, errors) · pg (connections, execution, timeout) · directPolicy · queryRun (NDJSON)
│   ├── test/                    API tests with fake Adobe APIs and a fake PostgreSQL server; helpers/e2e-server.js for the browser test
│   └── .env.example             Settings template (SESSION_SECRET, limits, Direct policy, …)
├── .github/workflows/ci.yml     CI: backend lint / tests, frontend lint / tests / build, browser test
├── docs/                        Requirement specs and change notes
├── vercel.json                  Frontend + backend services and /api rewrite
└── README.md
```

### docs/

| File | Contents |
|------|----------|
| [project.md](docs/project.md) | Original project requirements |
| [CHANGES.md](docs/CHANGES.md) | UI modernisation and branding requirements |
| [DATASET.md](docs/DATASET.md) | Dataset Explorer specification |
| [DATASET_ENHANCE.md](docs/DATASET_ENHANCE.md) | Array-path copy and scrollable explorer enhancements |
| [PROFILE_SNAPSHOT.md](docs/PROFILE_SNAPSHOT.md) | Profile Snapshot and merge policy support |
| [SYSTEM_DATASET.md](docs/SYSTEM_DATASET.md) | System and Segment Snapshot dataset groups |
| [DBExploreOptions.md](docs/DBExploreOptions.md) | Options for a Dataset Explorer in Direct Connection mode (analysis) |
| [FIX_SET_1.md](docs/FIX_SET_1.md) | Icon controls, Cancel Query, connection-leak fix, multi-statement execution, Ctrl+Enter |
| [FIX_SET_2.md](docs/FIX_SET_2.md) | Duplicate column names, row limits and paged results streamed in batches |
| [FIX_SET_3.md](docs/FIX_SET_3.md) | JSON cell rendering and viewer, TSV copy quoting, isExecuting() ref, shared default port, SQL error codes and editor highlighting |
| [FIX_SET_4.md](docs/FIX_SET_4.md) | Export, query history, persistent / renamable tabs, result-grid exploration, Explain, connection profiles, themes, session countdown |
| [IMPROVEMENTS.md](docs/IMPROVEMENTS.md) | Codebase review: bugs, security, performance and feature ideas, with the current status of each and what's left |
| [OPEN_ITEMS.md](docs/OPEN_ITEMS.md) | Open items from the latest review: what was resolved, checks due after the next deploy, a Vercel setting to switch on, and trade-offs |

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| *Failed to parse config* | The file must be valid JSON — no trailing commas or comments |
| *Config rejected: Adobe IMS rejected the credentials* | Check `API_KEY`, `CLIENT_SECRET` and `SCOPES` against the Developer Console credential |
| *Server misconfigured: SESSION_SECRET … must be set* | Add `SESSION_SECRET` in Vercel and redeploy (see [Deploying](#deploying-to-vercel)) |
| *Credential session expired* | Sessions last 1 hour (use **Renew session** in the 10-minute warning to extend), and a backend restart without `SESSION_SECRET` ends them — upload the config again |
| *Connection failed* (AEP) | Confirm the sandbox is active and the credential has Query Service access |
| *This API credential is not allowed to list sandboxes* | Add *Sandbox Administration › View Sandboxes* to the credential's product profile — or type the sandbox name in the **Sandbox name** field that appears, and connect |
| *Sandbox "…" was not found in this organization* | The typed name doesn't match a sandbox: use its technical name (for example `dev-2`), not its title |
| *Adobe's API did not answer within 30 s* | An Adobe API (IMS, sandboxes, Query Service, Catalog, Schema Registry) didn't respond in time — try again; check [Adobe's status page](https://status.adobe.com) if it keeps happening |
| *Connection failed* (Direct) | Check host, port, database, user and password |
| *Direct Connection is limited to …* | The host isn't in `DIRECT_ALLOWED_HOSTS`, or the port isn't in `DIRECT_ALLOWED_PORTS` — see [Mode 2](#mode-2--direct-connection) |
| *… resolves to a private or local address* | The host name points at an internal address (a mistyped Query Service tenant resolves to `127.0.0.2`) — check the tenant in the host |
| *Direct connection expired or missing* | The 8-hour Direct session ended — click **Connect** again |
| *Too many attempts from this address* | Rate limit on config upload / Direct Connect — wait 15 minutes |
| Dataset Explorer is empty | It needs AEP API mode; check the console for Catalog errors and the credential's Catalog access |
| Merge policy shows a warning icon / raw ID | The merge policy lookup failed (hover for details); refresh to retry — the credential needs Profile access |
| Query returns no rows | Table names are case-sensitive — copy them from the Dataset Explorer |
| Wrong statement runs | Place the cursor inside the statement you want, or select it. End every statement with `;` |
| Only one of several statements ran | With nothing selected, only the statement under the cursor runs — select all of them to run them in order |
| A long query won't stop | Click the red **Cancel** icon next to Run (or **Cancel query** in Results); closing the tab or disconnecting also cancels it. On Query Service only `INSERT INTO` and `CREATE TABLE … AS` can be stopped |
| *Statement timed out after … (QUERY_STATEMENT_TIMEOUT)* | The statement ran longer than `QUERY_STATEMENT_TIMEOUT` (240 s by default). Narrow it with `WHERE` / `LIMIT`, or raise the limit in `backend/.env` (it must stay below the host's function time limit). If a timeout makes the database connection drop, the rest of the run is skipped |
| *Stopped waiting* after Cancel | The statement was a `SELECT` on Query Service, which can't be cancelled. It finishes on the server; add a `LIMIT` to keep exploratory queries short |
| *Cancel not confirmed* | The database didn't confirm within 30 seconds, so the query may still be running — check **Queries > Logs** in AEP. The console lists what the Query Service API returned |
| Cancel doesn't work in Direct mode against Query Service | Query Service ignores the Postgres cancel signal, and Direct mode has no API credentials to cancel through the API — use AEP API mode |
| Dataset Explorer is just a thin strip | It's collapsed — click the strip (or the header arrow on small screens) to expand it |
| `+` tab button missing | Maximum of 10 tabs — close one first |
| Vercel: *GitHub user not found* | The commit's author email isn't on your GitHub account — fix `git config user.email` and push a new commit |

---

## License

[MIT](LICENSE)
