# Design: enter the sandbox by hand when sandboxes can't be listed

Status: **implemented** (OPEN_ITEMS item 70), as designed with the decisions at the end. Checked
live with a restricted credential: refused Sandbox Management (list and details) everywhere,
refused Query Service and Catalog in `prod`, allowed in `dev`. For an unknown sandbox Adobe answers
404 *"The sandbox was not found. Refresh the page and try again."* (Sandbox Management) and 400
*"Sandbox with name = … not found"* (Query Service); both now read *Sandbox "…" was not found in
this organization*.

## The problem

In AEP API mode the flow is: upload the config → **Load Sandboxes** → pick a sandbox → **Connect**.

If the credential's product profile lacks *Sandbox Administration › View Sandboxes*, Load
Sandboxes fails with "This API credential is not allowed to list sandboxes" (HTTP 403, code
`SANDBOX_PERMISSION`). The sandbox picker stays empty and disabled, so the user can't go further,
even though the credential may be allowed to use Query Service, Catalog and Schema Registry in
a sandbox whose name they already know.

## What the code does today (what this design has to work with)

| Step | Adobe calls | Needs sandbox permission? |
|------|-------------|---------------------------|
| Load Sandboxes (`POST /api/sandboxes`) | `GET sandbox-management/sandboxes` (list); then `GET query/connection_parameters` in **prod**, only to read the tenant from the host name | Yes, for the list |
| Connect (`POST /api/connect`) | 1. `GET sandbox-management/sandboxes/{name}` (only checks the sandbox exists); 2. `GET query/connection_parameters` with `x-sandbox-name`; 3. a test PostgreSQL connection | **Step 1 very likely yes**, so a credential that can't list sandboxes will probably fail Connect here too |
| Run a query (`POST /api/query`) | `connection_parameters` + PostgreSQL | No |
| Dataset Explorer (`/api/datasets`, `/api/schema`) | Catalog, Schema Registry, merge policies, all with `x-sandbox-name` | No |

Two findings that matter for the design:

1. **The tenant is only displayed.** Nothing (Connect, queries, the Explorer) uses it. It is
   read from the Query Service host name (`acme.platform-query.adobe.io` → `acme`), and Connect
   already receives that host. So the tenant can be filled in automatically **after Connect**,
   with no need for the user to type it.
2. **Entering a sandbox name isn't enough on its own.** Connect's first call
   (`sandbox-management/sandboxes/{name}`) needs the same permission that failed. Connect has to
   stop depending on it. The `connection_parameters` call that follows already checks that the
   sandbox exists and that the credential may use Query Service in it.

## Proposed design

### User experience

1. Load Sandboxes fails with the permission error as now. The error panel stays (with its
   Admin Console hint), and the panel adds one line, *"You can still connect by typing the
   sandbox name."*, so the user knows what to do next.
2. The **Sandbox** row switches from the dropdown to a text field, **Sandbox name** (placeholder
   e.g. `prod` or `dev-2`), with a small *"Pick from list"* link to go back to the dropdown
   (it reruns Load Sandboxes). See Q1 for whether manual entry is also available when the list
   *does* load.
3. **Connect** works the same as today. On success:
   - the card collapses, the header pill turns green, and the Dataset Explorer loads for that
     sandbox: everything after Connect is unchanged;
   - **Tenant** is filled from the host Connect returned (see Q3).
4. A wrong or inaccessible sandbox name fails Connect with Adobe's message, rewritten so it
   reads clearly (for example *"Sandbox "dev-x" was not found, or this credential can't use
   Query Service in it"*). The exact wording depends on what Adobe returns (see Q7).

### Behaviour details

- **Validation:** the name is trimmed. Before sending, the page checks it looks like a sandbox
  name: lowercase letters, digits and hyphens (see Q5). Anything else is refused in the page
  with a message; the backend keeps its own check, since the name goes into a URL path and a
  header.
- **Locked while connected,** like the dropdown: the text field can't be edited until Disconnect.
- **Reload:** the tab already remembers its sandbox in `sessionStorage` and reconnects. Today it
  reconnects only if the reloaded list contains that sandbox; for a typed sandbox it will
  reconnect without the list. The stored state records that the sandbox was typed, so the page
  shows the text field again.
- **Re-upload Config / Renew session (same org):** the typed sandbox and connection are kept,
  as the dropdown's are now (item 67). **Another org:** everything resets, as now.
- **Forget / another org in another browser tab:** resets as now, clearing the typed name too.
- **Console:** logs *"Connecting to sandbox "x" (entered by hand)…"*, and *"Tenant: acme (from
  the Query Service host)"* after Connect.

### Backend changes

- **`POST /api/connect`:** if `sandbox-management/sandboxes/{name}` answers 401/403, carry on
  to `connection_parameters` instead of failing (Q6 asks whether to drop the call altogether).
  Other failures, such as 404 or 5xx, keep failing as now.
- **`POST /api/connect` response:** add `tenant` (from the host), so the page can fill the
  Tenant field without a second call. The response never includes the PostgreSQL token, as now.
- **`POST /api/sandboxes`:** unchanged. Its 403 `SANDBOX_PERMISSION` code is what the page uses
  to offer manual entry.
- **Sandbox name check (`isSandboxName`):** today it accepts any text up to 255 characters.
  Tighten it to the pattern from Q5.

### What does not change

Direct Connection mode; query running, cancel and history (history is already kept per org +
sandbox, so a typed sandbox gets its own history); the Dataset Explorer itself; the session,
cookie and security model. No credentials or secrets go anywhere new.

### Tests and docs (part of the implementation)

- **Fake services (`e2e-server.js`):** a config whose secret marks it as *no sandbox
  permission*, which gets 403 from both Sandbox Management calls but works for Query Service,
  Catalog and Schema Registry.
- **New behaviour-matrix rows (`behaviour.mjs`):**
  - permission error → text field offered
  - typed name → Connect → Explorer loads and Tenant fills
  - wrong name → clear error
  - invalid characters refused
  - locked while connected
  - reload reconnects
  - same-org re-upload keeps it
  - Forget clears it
  - back to the dropdown
- **Backend unit tests:** a 403 from the sandbox details call no longer blocks Connect; `tenant`
  in the response; the stricter name check.
- **Live check** against the real Query Service: see Q8 for whether a restricted credential is
  available.
- **Docs:** README (Mode 1 steps, troubleshooting), BEHAVIOUR_MATRIX, OPEN_ITEMS / IMPROVEMENTS.

---

## Decisions (answered 2026-12-06)

The Q-numbers below match the references in the design above.

| # | Question | Decision |
|---|----------|----------|
| Q1 | When can the sandbox name be typed? | **Only after Load Sandboxes fails with the permission error.** The normal flow is unchanged |
| Q2 | Skip Load Sandboxes once a name was typed? | **No.** Load Sandboxes always runs first; the text field appears when it fails, so a permission granted later takes effect on its own |
| Q3 | Tenant | **Filled automatically after Connect,** from the Query Service host. No tenant input |
| Q4 | Remember typed names? | **Yes:** a short list of recently used names per organization in `localStorage` (names only), offered as suggestions in the field |
| Q5 | Accepted names | **Lowercase letters, digits and hyphens:** `^[a-z0-9][a-z0-9-]{0,254}$`. Typed upper case is lower-cased automatically; anything else is refused with a message. The backend check is tightened to the same rule |
| Q6 | Connect's sandbox-details call | **Keep it; carry on when it answers 401 / 403.** Other errors still fail Connect |
| Q7 | Check Adobe's error for an unknown sandbox | **Approved:** one read-only `connection_parameters` call with the local test credentials, printing only the status and message, to word the "wrong sandbox" error |
| Q8 | Restricted credential for live testing | **Provided:** `.local-test/config_restricted.json` (excluded from git; never printed or committed; the secret scan covers it) |
| Q9 | Wording | **As proposed:** field label "Sandbox name"; panel hint *"You can still connect by typing the sandbox name."*; link back "Pick from list" |
| Q10 | Other missing permissions (e.g. Profile) | **No change.** Existing warnings stay; the live test with the restricted credential reports anything else that fails |
