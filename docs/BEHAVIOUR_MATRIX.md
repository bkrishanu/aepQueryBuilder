# Behaviour matrix

Every behaviour the README promises, by each way it can be triggered and each state it can be
in, with the test that checks it. Built on 2026-12-06 after `3e2e58e`, so reviews have a fixed
end point. When every row has a passing test, the review is done; anything found afterwards is a
new issue, and it gets a row here along with its fix.

**Where the tests are**

| Tag | Test | Runs |
|-----|------|------|
| **B** | `frontend/e2e/behaviour.mjs` — one check per row ID below (`npm run test:behaviour`) | CI, every push |
| **E** | `frontend/e2e/run.mjs` — the browser test (`npm run test:e2e`) | CI, every push |
| **U** | unit tests, `frontend/test/*.test.js` and `backend/test/*.test.js` | CI, every push |
| **L** | live scripts against the real Query Service (local only; they need the test credentials) | after each deploy |
| **M** | checked by hand; can't be automated reliably (noted why) — one row, CAN-6 | when the area changes |

B and E use the faked Adobe APIs and the fake PostgreSQL server
(`backend/test/helpers/e2e-server.js`): AEP mode counts as Query Service, and Direct mode
reaches plain PostgreSQL, so both sets of rules are covered.

---

## Query editor

### Run — what runs, by entry point

Entry points: **Ctrl+Enter in the editor**, the **Run button on the Editor tab**, the **Run
button on the Results tab**, and **Ctrl+Enter elsewhere on the page with the Results tab
showing**. Every row is checked through all four.

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| RUN-1 | Several statements, cursor in the first | Only that statement is sent | B ×4 |
| RUN-2 | Several statements, cursor in the second | Only that statement is sent | B ×4 (also E) |
| RUN-3 | Several statements, all selected | All, in order | B ×4 |
| RUN-4 | One statement | That statement | B ×4 |
| RUN-5 | A failing statement before another | The next still runs; summary line; Success / Failed chips | B |
| RUN-6 | Several result sets | Results badge shows "N sets" | B |
| RUN-7 | Run again while a query runs (Ctrl+Enter in and outside the editor) | Ignored: no second request | B |
| RUN-8 | Not connected | Run disabled; Ctrl+Enter logs "Not connected" and sends nothing | B (CON-3) |
| RUN-9 | A dialog is open (value viewer, Explain) | Ctrl+Enter does nothing | E |
| RUN-10 | Ctrl+Enter or Ctrl+Shift+F in a text field (Dataset Explorer search) | Neither runs nor formats | B |

### Explain

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| EXP-1 | Editor tab, cursor in the second statement | `EXPLAIN` of that statement only; plan dialog; Esc closes; SQL unchanged | B |
| EXP-2 | Results tab, same cursor | Same as EXP-1 | B |
| EXP-3 | Two statements selected | Two `EXPLAIN`s | B |
| EXP-4 | Not connected | Explain disabled | B (CON-4) |
| EXP-5 | Against the real Query Service | A plan comes back | L (Playwright, live-full) |

### Format

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| FMT-1 | Ctrl+Shift+F in the editor | Formats; Ctrl+Z undoes | B |
| FMT-2 | Format button, Editor tab | Formats; Ctrl+Z undoes | B |
| FMT-3 | Format button, Results tab | Shows the editor, formatted, focused; Ctrl+Z undoes | B, E |
| FMT-4 | Ctrl+Shift+F outside the editor (Results tab) | Formats, as the button's shortcut says | B — **was failing: item 68** |
| FMT-5 | A selection | Only the selection changes | B |
| FMT-6 | Empty editor | Console: nothing to format | B |
| FMT-7 | Strings, comments, `$$` bodies, both comment rules | Left byte for byte | U (`sqlFormat.test.js`) |
| FMT-8 | Formatter can't load (new deploy) | Says a newer version is live | E |

### Cancel

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| CAN-1 | Toolbar Cancel, plain PostgreSQL | Statement stopped on the server: "Cancelled on the server" | B |
| CAN-2 | Cancel query in the Results panel | Same as CAN-1 | B |
| CAN-3 | Disconnect while running | Query stopped, disconnected | B |
| CAN-4 | Closing the query tab while running | Cancelled, with its statement | E |
| CAN-5 | Query Service `SELECT` | Can't be cancelled there: "Stopped waiting", UI freed | L (Playwright "Cancel stops a long query"), E (re-upload check) |
| CAN-6 | Query Service `INSERT INTO` / CTAS | Cancelled through the Query Service API | U (`isQsCancellable`, cancel matching); M — needs a long write job on a real sandbox |
| CAN-7 | Mode switch / sandbox change while running | Not possible while connected (locked) | B (CON-1) |

### History

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| HIS-1 | Choose an entry | Loaded into the editor, not run; console says so | B |
| HIS-2 | Search | Filters the list | B |
| HIS-3 | Remove one | Only that entry goes | B |
| HIS-4 | Clear history, confirmed | List empty; console says so | B |
| HIS-5 | Run in another browser tab | Shows here | E |
| HIS-6 | 50 per target, re-run moves to top, 20 targets, damaged storage | As described | U (`queryHistory.test.js`) |

The editor component holds back a change made from outside (a history entry, Format from the
Results tab) until typing has paused, about 0.2–0.8 s after the last key. A person can't choose
a history entry that quickly; the test waits for it.

### Tabs

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| TAB-1 | + | New empty tab, selected | B |
| TAB-2 | Run in a tab | Only that tab's SQL | B |
| TAB-3 | Switch back | SQL and results kept | B |
| TAB-4 | ← / → on the tab strip | Moves the selection | B |
| TAB-5 | F2, type, Enter | Renamed | B |
| TAB-6 | Double-click, type, Esc | Name unchanged | B |
| TAB-7 | Empty name | "Query N" again | B |
| TAB-8 | × | Closes; the last tab has none | B |
| TAB-9 | 10 tabs | + is gone | B |
| TAB-10 | Reload | Names, SQL, order and active tab come back, nothing runs | E, L |
| TAB-11 | Two browser tabs | Neither loses the other's tabs or SQL; over 10, this tab's kept | E |
| TAB-12 | Close a background tab | The current tab stays selected | E |

## Results

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| GRD-1 | 250 rows | 100 a page, "Showing rows 1–100 of 250" | B |
| GRD-2 | Next / Last / First | Right ranges | B |
| GRD-3 | Header click ×3 | Ascending, descending, unsorted | B |
| GRD-4 | Value filter | Matching rows, chip, "filtered from" | B |
| GRD-5 | Download CSV with a hidden column, a filter and a sort | Exactly the rows and columns shown | B |
| GRD-6 | Copy | Same rows, tab-delimited | B |
| GRD-7 | Click a long value; double-click any value; click JSON (also JSON text) | Value viewer; JSON as a tree; Esc closes | B — **JSON text wasn't clickable: item 69** |
| GRD-8 | ← / → on a column edge; Reset widths; Pin first column | Resize, undo, unpin | B |
| GRD-9 | Sorting numbers, bigints past 2^53, nulls; text filter; distinct values | As described | U (`cellValues.test.js`), L (bigint) |
| GRD-10 | CSV / TSV formula protection, BOM, quoting; JSON export | As described | U |
| GRD-11 | Error with a place (incl. Query Service "line L:C"), Show in editor, SQLSTATE from the message, long messages | As described | E, U (`pgerror.test.js`), L |
| GRD-12 | Dates and times as the database wrote them | No time-zone shift, microseconds kept | E |
| GRD-13 | Row limits (per result, per run) | Truncated with a notice | U (backend) |
| GRD-14 | Contains… filter | Rows whose text contains it, ignoring case | B |
| GRD-15 | Column picker: Show all; search past 8 columns | Hidden columns back; matching columns listed | B |
| GRD-16 | Value viewer: Expand all / Collapse all, JSON text view, Copy | Tree folds; formatted text; copied | B |
| RES-1 | A statement without columns (`INSERT`) | "INSERT · 3 rows affected" | B |
| RES-2 | The connection drops mid-run | That statement Failed, the rest Skipped (Not executed) | B, U (backend) |
| RES-3 | The run can't start (database refuses the connection) | Query failed with the reason; still connected | B |

## Connecting

### AEP API

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| CON-1 | Connected | Card collapsed; expanded, the mode switch, Forget and sandbox picker are locked | B |
| CON-2 | Disconnect from the collapsed card | Disconnects | B |
| CON-3 | Not connected | Run disabled; Ctrl+Enter says so | B |
| CON-4 | Not connected | Explain disabled | B |
| CON-5 | Session ended on the server | Next request reports it; page shows Not connected | B |
| CON-6 | Config IMS rejects; file that isn't JSON | Refused with a message | B |
| CON-7 | Re-upload, same org (any button) | Sandbox, connection and running query kept | E |
| CON-8 | Re-upload, another org | Disconnects, says so | E |
| CON-9 | Another org signed in from another browser tab | This tab disconnects, shows that org | E |
| CON-10 | Forget | Session ended; a copied cookie is refused | E |
| CON-11 | Forget / Upload / mode switch while loading or connecting | Locked | E |
| CON-12 | Reload | Reconnects to the same sandbox | E, L |
| CON-13 | Countdown ends, renewed in another browser tab | Stays connected | E |
| CON-14 | Countdown ends, not renewed | Page resets and asks for the config; timer gone, Run disabled | B (browser clock moved forward) |
| CON-15 | Warning 10 minutes before the end; Renew session | Warning once (not again after Dismiss and a reload); Renew keeps the sandbox and connection and lengthens the session | B (browser clock moved forward) |
| CON-16 | Sandbox list paging, permission errors, tenant | As described | U (backend) |
| CON-17 | Countdown colour | Plain, amber in the last 10 minutes, red in the last 2 | B (browser clock moved forward) |

### Sandbox name typed by hand (credential without View Sandboxes)

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| MAN-1 | Load Sandboxes refused (`SANDBOX_PERMISSION`) | Error stays, says the name can be typed; Sandbox name field replaces the picker | B, L |
| MAN-2 | Typing | Lower-cased; other characters show the rule, Connect disabled | B, U (`sandboxNames.test.js`), L |
| MAN-3 | Unknown sandbox; sandbox the credential can't use | "Sandbox "…" was not found in this organization"; Query Service's reason | B, U (backend), L |
| MAN-4 | Typed name, Enter | Connected; console says it was typed; Tenant filled from the host; Dataset Explorer loads | B, U (backend: details refused, tenant returned), L |
| MAN-5 | Query | Runs in the typed sandbox | B, L |
| MAN-6 | Connected | Name field and Pick from list locked | B |
| MAN-7 | Reload | Reconnects to the typed sandbox | B, L |
| MAN-8 | Same-org re-upload | Typed sandbox and connection kept | B, L |
| MAN-9 | Next time | Names that connected are suggested (per organization) | B, U, L |
| MAN-10 | Pick from list, still refused | Field stays | B |
| MAN-11 | Forget | Typed sandbox cleared; picker back | B, L |
| MAN-12 | Credential that may list sandboxes | Picker as before, no name field | E (every AEP check), L |
| MAN-13 | Sandbox names on every route | Only lowercase letters, digits and hyphens; refused before calling Adobe | U (backend) |

### Direct Connection

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| DIR-1 | Enter in the connect string box (also the button) | Fields filled, password not logged | B, E |
| DIR-2 | Profiles: save, edit → Update, choose | Fields filled; a password typed for another user cleared | B |
| DIR-3 | Rename, Delete (confirmed) | Changed | B |
| DIR-4 | Refused credentials | "Connection failed" with the reason; pill Failed | B |
| DIR-5 | Connected | Fields locked | B |
| DIR-6 | Connect string forms (psql, URI, IPv6) | Parsed | U |
| DIR-7 | Profiles in two browser tabs; unique names | Kept, numbered | E, U |
| DIR-8 | Host / port / private-address policy | Refused | U (backend), L |
| DIR-9 | Reload; Disconnect; Connect right after Disconnect; changed in another tab | As described | E |

## Dataset Explorer

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| XPL-1 | Search | Only matches shown | B |
| XPL-2 | ↓ from search, → , C | Into the tree; schema loads; table name copied | B |
| XPL-3 | Copy icon | Table name copied | B |
| XPL-4 | Collapse to the rail, expand | Search kept | B |
| XPL-5 | Groups, merge policies, Refresh, sandbox switch | As described | E, L |
| XPL-6 | Code fails to load (new deploy, network) | Says so; Try again | E |
| XPL-7 | Field paths with arrays | A field in an array of objects copies as `lines[0].sku`; an array of arrays as `tags[0][0]`, typed `array<array<string>>` | B, U (backend parsing) |
| XPL-8 | Groups | Profile Enabled, Non Profile Enabled, Profile Snapshots (by merge policy), System, Segment Snapshot, in that order | B, U (backend classification) |
| XPL-9 | Record counts; merge policy badges | `1,234,567`; Default, Edge Active | B |
| XPL-10 | Search matching a merge policy | Its snapshots shown, others hidden; highlighted; group shows matches / total | B |
| XPL-11 | Home / End, Enter / Space, ← on a closed row, PgDn | First / last row; collapse / expand; parent; down a page | B |

## Page

| ID | Situation | Expected | Test |
|----|-----------|----------|------|
| THM-1 | Dark, reload, Light | Applies, persists | B |
| THM-2 | System | Follows the OS, as it changes and after a reload | B (OS setting emulated) |
| THM-3 | Changed in another browser tab | Follows | E |
| LOG-1 | Console Clear | Empty | B |
| SEC-1 | Headers, CSP, framing, storage blocked | As described | E, L |
| SEC-2 | Sessions, cookies, rate limits, cancel tokens | As described | U (backend), L |

---

## Found while building it

- **68.** Ctrl+Shift+F did nothing outside the editor, although the Format button shows it as
  its shortcut (in its tooltip and `aria-keyshortcuts`), and Ctrl+Enter works anywhere on the
  page. It now works anywhere Ctrl+Enter does.
- **69.** A short JSON value held in a text column could only be opened with a double-click; the
  README says a JSON cell opens with a click. It is now clickable like an object.

Both checks fail on the code before the fix.

## Review after `362eda8`

The five rows that were checked by hand and could be automated now have browser checks:
RUN-10, CON-14, CON-15 (the countdown runs on the browser's clock, so the test moves that clock
forward in a browser context of its own), XPL-7 (the fake schema now has arrays) and THM-2
(the OS setting is emulated). All pass; none found a bug. CAN-6 stays manual: the fake Query
Service has no long-running write job to cancel.

## Review after `dc4fa9a`

Reading the README section by section against the rows found promises with no browser
check, hidden behind rows marked "As described": result states (a command without columns, a
dropped connection, a run that can't start), the Contains… filter, the column picker and the
value viewer's controls, the Explorer's groups, badges, merge-policy search and tree keys, and
the countdown's colours. They are rows RES-1–3, GRD-14–16, XPL-8–11 and CON-17. The fake
services gained what they needed: `insert into`, `drop_connection`, `refuse_next` and `wide`
statements, and a catalog with a Profile-enabled dataset, an AJO system dataset and a segment
snapshot. All pass; none found a bug. The one README correction: the column picker's search box
appears only past 8 columns.

