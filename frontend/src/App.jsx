import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, lazy, Suspense } from 'react'
import { Play, Square, History, ListTree, TextAlignStart } from 'lucide-react'
import api, { SESSION_EXPIRED, DIRECT_SESSION_EXPIRED, CONNECTION_CHANGED, getServerConfig, notifySessionExpired, notifyConnectionChanged, isSessionError, isConnectionChanged } from './api.js'
import QueryPane from './QueryPane.jsx'
import { IconBtn } from './Button.jsx'
import { isRunShortcut, isFormatShortcut, isQueryServiceTarget, RUN_SHORTCUT, RUN_SHORTCUT_ARIA, FORMAT_SHORTCUT, FORMAT_SHORTCUT_ARIA } from './sqlStatements.js'
import { useTheme } from './theme.js'
import { isSandboxName, loadRecentSandboxes, rememberSandbox } from './sandboxNames.js'
import ThemeToggle from './ThemeToggle.jsx'
import { SessionTimer, SessionWarning } from './Session.jsx'
import HistoryPanel from './HistoryPanel.jsx'
import { loadHistory, addHistory, removeHistory, clearHistory } from './queryHistory.js'
import { loadProfiles, saveProfiles, mergeProfileChanges } from './profiles.js'
import { C } from './tokens.js'
import { Logo, StatusPill } from './ui.jsx'
import { parseConnectString } from './connectString.js'
import { STORAGE_KEYS, loadSessionString, saveSessionString, removeSessionItem } from './storage.js'
import { useQueryTabs } from './useQueryTabs.js'
import QueryTabs from './QueryTabs.jsx'
import ConnectionCard from './ConnectionCard.jsx'
import AepConnectionForm from './AepConnectionForm.jsx'
import DirectConnectionForm from './DirectConnectionForm.jsx'
import ConsolePanel from './ConsolePanel.jsx'
import { newerVersionDeployed, NEW_VERSION_MESSAGE } from './appVersion.js'

// The Dataset Explorer is AEP-only, so Direct Connection users never download it.
// If its file can't be fetched (a newer build replaced it, or the network
// failed) the panel says so instead of the whole page failing. React keeps a
// lazy component's result, so trying again after a network error makes a new
// one (retryExplorer); after a deploy only a reload helps.
const lazyExplorer = () => lazy(() => import('./DatasetExplorer.jsx').catch(async () => {
  const newer = await newerVersionDeployed()
  return { default: ({ onRetryLoad }) => <ExplorerUnavailable newer={newer} onRetry={onRetryLoad} /> }
}))
let DatasetExplorer = lazyExplorer()
const retryExplorer = () => { DatasetExplorer = lazyExplorer() }

function ExplorerUnavailable({ newer, onRetry }) {
  return (
    <aside aria-label="Dataset Explorer" className="bg-surface rounded-2xl border border-slate-200 shadow-sm min-w-0 h-auto lg:h-[calc(100vh-7rem)] lg:min-h-[420px] flex flex-col items-center justify-center gap-3 p-6 text-center">
      <p role="alert" className="text-xs text-slate-600 leading-relaxed">
        {newer ? NEW_VERSION_MESSAGE : 'The Dataset Explorer could not be loaded — check your connection and try again.'}
      </p>
      {newer ? (
        <button type="button" onClick={() => window.location.reload()} className="text-xs font-semibold text-blue-600 hover:text-blue-700">
          Reload
        </button>
      ) : (
        <button type="button" onClick={onRetry} className="text-xs font-semibold text-blue-600 hover:text-blue-700">
          Try again
        </button>
      )}
    </aside>
  )
}

// ─── helpers ─────────────────────────────────────────────────────────────────
const ts = () => new Date().toISOString().replace('T', ' ').slice(0, 23)
const MAX_LOGS = 1000
const directIdentity = (d) => ({ host: d.host, port: d.port, dbName: d.dbName, user: d.user })

// This tab's connection — mode, sandbox, whether it was connected — so a reload
// can restore it (the credentials themselves stay in the HttpOnly cookies).
const CONN_KEY = 'aep_conn'
const readStoredConn = () => {
  try {
    const c = JSON.parse(loadSessionString(CONN_KEY) || '{}')
    return c && typeof c === 'object' ? c : {}
  } catch { return {} }
}

// The Direct fields this tab last connected with (never the password).
const readStoredDirect = () => {
  try {
    const d = JSON.parse(loadSessionString('direct_conn') || '{}')
    return d && typeof d === 'object' ? d : {}
  } catch { return {} }
}
const storedText = (v) => (typeof v === 'string' ? v : '')

// ─── main app ─────────────────────────────────────────────────────────────────
export default function App() {
  // ── connection mode ─────────────────────────────────────────────────────
  // 'aep' = use AEP API + sandbox flow  |  'direct' = manual DB credentials
  const [stored]                          = useState(readStoredConn) // read once, before anything overwrites it
  const [storedDirect]                    = useState(readStoredDirect)
  const [connMode, setConnMode]           = useState(stored.mode === 'direct' ? 'direct' : 'aep')

  // AEP mode state
  // Non-secret summary of the server-side credential session ({ IMS_ORG, expiresAt }).
  // The config's secrets are held only in an encrypted HttpOnly cookie.
  const [session, setSession]             = useState(null)
  const [uploading, setUploading]         = useState(false)
  const [org, setOrg]                     = useState('')
  const [tenant, setTenant]               = useState('')
  const [sandboxes, setSandboxes]         = useState([])
  const [selectedSandbox, setSelectedSandbox] = useState('')
  // 'list': pick from the loaded sandboxes; 'manual': type the name, offered when
  // the credential may not list sandboxes (Load Sandboxes → SANDBOX_PERMISSION)
  const [sandboxEntry, setSandboxEntry]   = useState('list')

  // Direct mode state
  const [directHost, setDirectHost]       = useState(storedText(storedDirect.host))
  const [directPort, setDirectPort]       = useState(storedText(storedDirect.port))
  // Port used when the field is left blank — owned by the backend (GET /api/config)
  // so a blank port means the same thing in the UI and on the server.
  const [defaultPort, setDefaultPort]     = useState('')
  const shownPort = directPort.trim() || defaultPort
  const [directDb, setDirectDb]           = useState(storedText(storedDirect.dbName))
  const [directUser, setDirectUser]       = useState(storedText(storedDirect.user))
  const [directPwd, setDirectPwd]         = useState('')
  // Pasted connect string; cleared after a successful parse since it holds the password.
  const [connectString, setConnectString] = useState('')
  // The Direct Connection this tab is connected to, as the server reported it
  // ({ host, port, dbName, user }); sent with each query as `expect` (see api.js).
  const [directConn, setDirectConn]       = useState(null)

  const [connStatus, setConnStatus]       = useState('idle')
  // Configuration card can only be collapsed while connected; it auto-collapses
  // on a successful connect and is always expanded when not connected.
  const [configCollapsed, setConfigCollapsed] = useState(false)
  const configOpen = connStatus !== 'connected' || !configCollapsed

  // ── theme ────────────────────────────────────────────────────────────────
  const [themePref, setThemePref, resolvedTheme] = useTheme()
  const dark = resolvedTheme === 'dark'

  // ── query history / session warning / profiles ───────────────────────────
  const [historyAnchor, setHistoryAnchor] = useState(null) // History button while the panel is open
  const [historyCache, setHistoryCache]   = useState({ target: null, list: [] }) // stored history of one target
  const [sessionWarning, setSessionWarning] = useState(false)
  // The Direct Disconnect request (clears the aep_direct cookie) still in flight.
  // A new Connect waits for it: otherwise its answer could arrive after the new
  // connection's and clear the cookie that connection just set.
  const disconnectingRef                  = useRef(null)
  const [profiles, setProfilesState]      = useState(loadProfiles)

  // Dataset Explorer collapse — only offered while connected (AEP mode)
  const [explorerCollapsed, setExplorerCollapsed] = useState(false)
  // bumped by the explorer's "Try again" (its code failed to load) to render the new attempt
  const [, setExplorerAttempt] = useState(0)

  const [loadingSandboxes, setLoadingSandboxes] = useState(false)
  // Result of the last Load Sandboxes that needs the user's attention, shown in an
  // ErrorPanel: { tone: 'error' | 'warn', title, message, hint? }
  const [sandboxNotice, setSandboxNotice] = useState(null)
  const [connecting, setConnecting]       = useState(false)
  // Bumped when a Connect in progress stops mattering (mode switched, the
  // connection changed in another browser tab): its result is then ignored.
  const connectSeq                        = useRef(0)
  // Bumped whenever the AEP session this page shows is reset (Forget, another
  // org's config): a sandbox list still loading for the old one is ignored.
  const aepGen                            = useRef(0)
  const sessionRef                        = useRef(session)
  useLayoutEffect(() => { sessionRef.current = session })
  const tenantRef                         = useRef(tenant)
  useLayoutEffect(() => { tenantRef.current = tenant })

  const [logs, setLogs]                   = useState([])
  const fileInputRef                      = useRef()

  // the console keeps the newest MAX_LOGS entries, so a long session stays fast
  const logSeq = useRef(0)
  const addLog = useCallback((level, message) => {
    const entry = { id: ++logSeq.current, ts: ts(), level, message }
    setLogs(prev => (prev.length >= MAX_LOGS ? [...prev.slice(prev.length - MAX_LOGS + 1), entry] : [...prev, entry]))
  }, [])

  // ── query tabs (see useQueryTabs) ────────────────────────────────────────
  const tabs = useQueryTabs({ onWarn: (msg) => addLog('warn', msg) })
  const { panes, activePane, paneRefs, savedTabs, setRunningPanes, handlePaneQueryChange, activePaneId, activeRunning, activeCancelling } = tabs

  // remember this tab's connection for the next reload (see readStoredConn)
  useEffect(() => {
    saveSessionString(CONN_KEY, JSON.stringify({ mode: connMode, sandbox: selectedSandbox, manual: sandboxEntry === 'manual', connected: connStatus === 'connected' }))
  }, [connMode, selectedSandbox, sandboxEntry, connStatus])

  // ── config upload ────────────────────────────────────────────────────────
  const resetAepState = () => {
    aepGen.current++
    setSession(null)
    setOrg('')
    setTenant('')
    setSandboxes([])
    setSelectedSandbox('')
    setSandboxEntry('list')
    setSandboxNotice(null)
    if (connMode === 'aep') setConnStatus('idle')
  }

  // The file is parsed only to validate it and is posted straight to the backend,
  // which verifies it with Adobe IMS and seals it into an HttpOnly cookie. Nothing
  // from it is kept in browser storage or React state except IMS_ORG.
  // A config for the org already signed in (Renew session in the expiry warning,
  // or Re-upload Config) keeps the sandbox list and connection, and queries keep
  // running; only the session is replaced. Another org's config ends them.
  const handleFileUpload = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    // reset input so same file can be re-uploaded
    e.target.value = ''
    const reader = new FileReader()
    reader.onload = async (ev) => {
      let parsed
      try {
        parsed = JSON.parse(ev.target.result)
      } catch {
        addLog('error', 'Failed to parse config — ensure the file is valid JSON.')
        return
      }
      setUploading(true)
      addLog('info', `Verifying config ${file.name} with Adobe IMS…`)
      try {
        const res = await api.post('/session', parsed)
        const keep = !!session && res.data.IMS_ORG === session.IMS_ORG
        if (!keep) {
          // another org's credentials: the connection and its running queries end here
          if (connMode === 'aep' && connStatus === 'connected') {
            cancelAllQueries()
            addLog('info', `Disconnected from sandbox "${selectedSandbox}" — the new config is for another organization; running queries were cancelled.`)
          }
          resetAepState()
        }
        setSession(res.data)
        setOrg(res.data.IMS_ORG || '')
        setSessionWarning(false)
        addLog('info', keep
          ? `Session renewed — now expires ${new Date(res.data.expiresAt).toLocaleTimeString()}.`
          : `Config verified and secured in an encrypted session (expires ${new Date(res.data.expiresAt).toLocaleTimeString()}).`)
      } catch (err) {
        addLog('error', `Config rejected: ${err.response?.data?.error || err.message}`)
      } finally {
        setUploading(false)
      }
    }
    reader.readAsText(file)
  }

  // ── forget credentials ───────────────────────────────────────────────────
  const handleForgetConfig = async () => {
    try {
      await api.delete('/session')
    } catch { /* cookie may already be gone */ }
    resetAepState()
    addLog('info', 'Credentials cleared from this browser session.')
  }

  // ── session expiry (reported by any API call) ────────────────────────────
  useEffect(() => {
    const onExpired = () => {
      setSession(null)
      setOrg('')
      setSessionWarning(false)
      setConnStatus(s => (connMode === 'aep' ? 'idle' : s))
      addLog('warn', 'Credential session expired — please re-upload your config file.')
    }
    window.addEventListener(SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired)
  }, [connMode, addLog])

  // ── Direct Connection cookie expired (reported by a query) ───────────────
  useEffect(() => {
    const onExpired = () => {
      if (connMode !== 'direct') return
      setConnStatus('idle')
      addLog('warn', 'Direct connection expired — click Connect to reconnect.')
    }
    window.addEventListener(DIRECT_SESSION_EXPIRED, onExpired)
    return () => window.removeEventListener(DIRECT_SESSION_EXPIRED, onExpired)
  }, [connMode, addLog])

  // ── connection replaced in another browser tab (409 CONNECTION_CHANGED) ──
  // This tab stops showing a connection the shared cookie no longer holds, so
  // nothing runs on the other tab's connection. In AEP mode the page then shows
  // the session the cookie does hold.
  // In AEP mode this happens whether or not this tab is connected: an idle tab
  // that still showed the old org would otherwise have every request refused.
  const connStatusRef = useRef(connStatus)
  useLayoutEffect(() => { connStatusRef.current = connStatus })
  const changeNoticeRef = useRef(false) // AEP: handling one change (a burst of refusals)
  useEffect(() => {
    const onChanged = () => {
      if (connMode === 'direct') {
        if (connStatusRef.current !== 'connected') return // one notice per change
        connStatusRef.current = 'idle'
        Object.values(paneRefs.current).forEach(r => r?.cancel())
        setConnStatus('idle')
        addLog('warn', 'The Direct Connection was changed in another browser tab, so this tab is now disconnected. Click Connect to connect this tab again.')
        return
      }
      if (changeNoticeRef.current) return
      changeNoticeRef.current = true
      const wasConnected = ['connected', 'connecting'].includes(connStatusRef.current)
      if (wasConnected) Object.values(paneRefs.current).forEach(r => r?.cancel())
      connectSeq.current++ // a Connect in progress was refused: don't report it as failed
      aepGen.current++     // nor show a sandbox list that arrives for the old org
      setConnecting(false)
      connStatusRef.current = 'idle'
      setConnStatus('idle')
      setSession(null)
      setOrg('')
      setTenant('')
      setSandboxes([])
      setSelectedSandbox('')
      setSandboxEntry('list')
      setSandboxNotice(null)
      addLog('warn', wasConnected
        ? 'A config for another organization was uploaded in another browser tab, so this tab is now disconnected.'
        : 'A config for another organization was uploaded in another browser tab.')
      api.get('/session')
        .then(res => {
          setSession(res.data)
          setOrg(res.data.IMS_ORG || '')
          addLog('info', `This browser's session is now for ${res.data.IMS_ORG} — load sandboxes to continue with it, or upload your config again.`)
        })
        .catch(() => { /* no session */ })
        .finally(() => { changeNoticeRef.current = false })
    }
    window.addEventListener(CONNECTION_CHANGED, onChanged)
    return () => window.removeEventListener(CONNECTION_CHANGED, onChanged)
  }, [connMode, addLog, paneRefs])

  // ── load sandboxes ───────────────────────────────────────────────────────
  const handleLoadSandboxes = () => {
    if (!session) { addLog('error', 'Upload a config file first.'); return }
    loadSandboxes()
  }

  // Resolves to the sandbox list; 'manual' when the credential may not list
  // sandboxes (the sandbox name can then be typed); null for other failures.
  const loadSandboxes = async () => {
    const gen = aepGen.current
    setLoadingSandboxes(true)
    setSandboxNotice(null)
    addLog('info', 'Fetching sandboxes…')
    try {
      const res = await api.post('/sandboxes', { expectOrg: session?.IMS_ORG })
      if (gen !== aepGen.current) return null // the session was reset meanwhile (Forget, another org)
      const list = res.data.sandboxes || []
      const warnings = []
      setSandboxes(list)
      setSandboxEntry('list')
      setTenant(res.data.tenant || '')
      if (list.length === 0) {
        warnings.push('No sandboxes were returned. The credential may not have access to any sandbox — check its product profile in Adobe Admin Console.')
        addLog('warn', 'Load sandboxes returned no sandboxes.')
      } else {
        addLog('info', `${list.length} sandbox(es) loaded.`)
      }
      if (res.data.tenant) {
        addLog('info', `Tenant: ${res.data.tenant}`)
      } else {
        const why = res.data.tenantError || 'no reason given'
        warnings.push(`Tenant could not be determined: ${why}. You can still pick a sandbox and connect.`)
        addLog('warn', `Tenant could not be determined: ${why}`)
      }
      if (warnings.length) {
        setSandboxNotice({ tone: 'warn', title: 'Sandboxes loaded with warnings', message: warnings.join('\n') })
      }
      return list
    } catch (err) {
      // the session-expired case is announced by the api interceptor
      if (isSessionError(err.response?.status, err.response?.data)) return null
      // reset meanwhile, or another org's session now (the CONNECTION_CHANGED handler says so)
      if (gen !== aepGen.current || isConnectionChanged(err.response?.status, err.response?.data)) return null
      const msg = err.response?.data?.error || err.message
      // not allowed to list sandboxes: the name can still be typed (Connect doesn't need the list)
      const manual = err.response?.status === 403 && err.response?.data?.code === 'SANDBOX_PERMISSION'
      const hint = [err.response?.data?.hint, manual && 'You can still connect by typing the sandbox name.'].filter(Boolean).join(' ')
      if (manual) {
        setSandboxes([])
        setSandboxEntry('manual')
      }
      setSandboxNotice({ tone: 'error', title: 'Could not load sandboxes', message: msg, hint })
      addLog('error', `Load sandboxes failed: ${msg.replace(/\s*\n\s*/g, ' ')}${hint ? ` ${hint}` : ''}`)
      return manual ? 'manual' : null
    } finally {
      setLoadingSandboxes(false)
    }
  }

  // ── connect string ───────────────────────────────────────────────────────
  // Fills the Direct fields from a pasted connect string. The password is never logged.
  const handleParseConnectString = () => {
    let parsed
    try {
      parsed = parseConnectString(connectString)
    } catch (err) {
      addLog('error', `Connect string: ${err.message}`)
      return
    }
    if (parsed.host)     setDirectHost(parsed.host)
    if (parsed.port)     setDirectPort(parsed.port)
    if (parsed.dbName)   setDirectDb(parsed.dbName)
    if (parsed.user)     setDirectUser(parsed.user)
    if (parsed.password) setDirectPwd(parsed.password)
    setConnectString('')
    const filled = ['host', 'port', 'dbName', 'user', 'password'].filter(k => parsed[k])
    addLog('info', `Connect string parsed — filled ${filled.join(', ')}.`)
    if (parsed.sslmode && parsed.sslmode !== 'require') {
      addLog('warn', `sslmode=${parsed.sslmode} ignored — connections always use SSL.`)
    }
  }

  // ── connect ──────────────────────────────────────────────────────────────
  const handleConnect = async () => {
    if (connMode === 'direct') {
      const seq = ++connectSeq.current
      setConnecting(true)
      setConnStatus('connecting')
      addLog('info', `Connecting directly to ${directHost}:${shownPort}/${directDb}…`)
      // persist non-sensitive direct fields
      saveSessionString('direct_conn', JSON.stringify({
        host: directHost, port: directPort, dbName: directDb, user: directUser,
      }))
      try {
        await disconnectingRef.current
        const res = await api.post('/connect/direct', {
          host: directHost, port: directPort, dbName: directDb,
          user: directUser, password: directPwd,
        })
        if (seq !== connectSeq.current) return // mode switched meanwhile
        setDirectConn(directIdentity(res.data))
        setConnStatus('connected')
        setConfigCollapsed(true)
        addLog('info', `Connected. Host: ${res.data.host} · DB: ${res.data.dbName}`)
      } catch (err) {
        if (seq !== connectSeq.current) return
        setConnStatus('error')
        addLog('error', `Connection failed: ${err.response?.data?.error || err.message}`)
      } finally {
        if (seq === connectSeq.current) setConnecting(false)
      }
      return
    }

    // AEP mode
    if (!session || !selectedSandbox) { addLog('error', `Upload a config file and ${sandboxEntry === 'manual' ? 'type' : 'pick'} a sandbox first.`); return }
    if (sandboxEntry === 'manual' && !isSandboxName(selectedSandbox)) {
      addLog('error', `"${selectedSandbox}" is not a sandbox name: only lowercase letters, digits and hyphens.`)
      return
    }
    await connectSandbox(selectedSandbox, sandboxEntry === 'manual')
  }

  // AEP mode: connect to `sandbox` (the session cookie holds the credentials).
  // `typed`: the name was entered by hand, so it is remembered for next time.
  const connectSandbox = async (sandbox, typed = false) => {
    const seq = ++connectSeq.current
    // (from the ref: on a reload this runs before the closure sees the restored session)
    const sessionOrg = sessionRef.current?.IMS_ORG ?? session?.IMS_ORG
    setConnecting(true)
    setConnStatus('connecting')
    addLog('info', `Connecting to sandbox "${sandbox}"${typed ? ' (entered by hand)' : ''}…`)
    try {
      const res = await api.post('/connect', { SANDBOX_NAME: sandbox, expectOrg: sessionOrg })
      if (seq !== connectSeq.current) return // mode switched, or another org signed in meanwhile
      setConnStatus('connected')
      setConfigCollapsed(true)
      addLog('info', `Connected. Host: ${res.data.host} · DB: ${res.data.dbName}`)
      // the tenant comes from the Query Service host (Load Sandboxes may not have found it)
      if (res.data.tenant && !tenantRef.current) {
        setTenant(res.data.tenant)
        addLog('info', `Tenant: ${res.data.tenant} (from the Query Service host)`)
      }
      if (typed) rememberSandbox(sessionOrg, sandbox)
    } catch (err) {
      if (seq !== connectSeq.current) return
      setConnStatus('error')
      addLog('error', `Connection failed: ${err.response?.data?.error || err.message}`)
    } finally {
      if (seq === connectSeq.current) setConnecting(false)
    }
  }

  // Restore state from sessionStorage on mount. A tab that was connected before
  // a reload reconnects: AEP reloads the sandboxes and connects to the same one;
  // Direct asks the server whether its cookie still holds the connection.
  const restoredRef = useRef(false)
  // runs once, on mount: the functions it calls only use state setters
  /* oxlint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    if (restoredRef.current) return // React runs mount effects twice in development
    restoredRef.current = true
    // Older versions kept the full config (incl. CLIENT_SECRET) here — purge it.
    removeSessionItem('aep_config')
    api.get('/session')
      .then(async res => {
        setSession(res.data)
        setOrg(res.data.IMS_ORG || '')
        if (stored.mode === 'direct' || !stored.sandbox) return
        const list = await loadSandboxes()
        // the credential may not list sandboxes: the name was typed, so use it again
        if (list === 'manual') {
          if (!isSandboxName(stored.sandbox)) return
          setSelectedSandbox(stored.sandbox)
          if (stored.connected) await connectSandbox(stored.sandbox, true)
          return
        }
        if (!list?.some(sb => sb.name === stored.sandbox)) return
        setSelectedSandbox(stored.sandbox)
        if (stored.connected) await connectSandbox(stored.sandbox)
      })
      .catch(() => { /* no active session */ })
    getServerConfig().then(cfg => { if (cfg?.defaultPort) setDefaultPort(String(cfg.defaultPort)) })
    // (the Direct fields start from storage — see readStoredDirect; never the password)
    if (stored.mode === 'direct' && stored.connected) {
      api.get('/connect/direct')
        .then(res => {
          setDirectHost(res.data.host || '')
          setDirectPort(res.data.port || '')
          setDirectDb(res.data.dbName || '')
          setDirectUser(res.data.user || '')
          setDirectConn(directIdentity(res.data))
          setConnStatus('connected')
          setConfigCollapsed(true)
          addLog('info', `Still connected to ${res.data.host}/${res.data.dbName} (restored after reload).`)
        })
        .catch(() => addLog('info', 'The Direct Connection from before the reload has expired — click Connect.'))
    }
  }, [])
  /* oxlint-enable react-hooks/exhaustive-deps */

  // ── disconnect ───────────────────────────────────────────────────────────
  const handleDisconnect = () => {
    cancelAllQueries()
    setConnStatus('idle')
    if (connMode === 'direct') {
      const pending = api.delete('/connect/direct')
        .catch(() => { /* cookie may already be gone */ })
        .finally(() => { if (disconnectingRef.current === pending) disconnectingRef.current = null })
      disconnectingRef.current = pending
    }
    const label = connMode === 'direct'
      ? `${directHost}/${directDb}`
      : `sandbox "${selectedSandbox}"`
    addLog('info', `Disconnected from ${label}.`)
  }

  // ── configuration card ───────────────────────────────────────────────────
  // Switching mode ends the current connection the way Disconnect does: running
  // queries are cancelled and a Direct Connection's credential cookie is cleared.
  const handleModeChange = (mode) => {
    if (mode === connMode) return
    if (connStatus === 'connected') handleDisconnect()
    else cancelAllQueries()
    // a Connect still in progress belongs to the old mode: its result is ignored
    connectSeq.current++
    setConnecting(false)
    setConnMode(mode)
    setConnStatus('idle')
  }

  // "Pick from list" next to a typed sandbox name: try loading the list again
  // (if the credential still may not list sandboxes, the text field stays)
  const handlePickFromList = () => {
    if (!session) return
    loadSandboxes()
  }

  const handleSandboxChange = (name) => {
    if (connStatus === 'connected' && name !== selectedSandbox) {
      cancelAllQueries()
      setConnStatus('idle')
      addLog('info', 'Sandbox changed — disconnected; running queries were cancelled.')
    }
    setSelectedSandbox(name)
  }

  const configSubtitle = connStatus === 'connected'
    ? `Connected · ${connMode === 'direct' ? `${directHost}:${shownPort}/${directDb}` : `${selectedSandbox}${tenant ? ` · ${tenant}` : ''}`}`
    : connMode === 'aep' ? 'Authenticate with AEP API credentials and pick a sandbox' : 'Connect with raw database parameters'

  // ── dataset explorer credentials (AEP mode only, while connected) ────────
  const explorerCreds = useMemo(() => (
    connMode === 'aep' && connStatus === 'connected' && session && selectedSandbox
      ? { IMS_ORG: session.IMS_ORG, SANDBOX_NAME: selectedSandbox }
      : null
  ), [connMode, connStatus, session, selectedSandbox])
  const explorerIsCollapsed = explorerCollapsed && !!explorerCreds

  // ── session expiry countdown ─────────────────────────────────────────────
  // The countdown reached zero: reset now rather than let the next query fail
  // on the expired cookie (the SESSION_EXPIRED handler above does the reset).
  // Another browser tab may have renewed the session (the cookie is shared), so
  // the server is asked for its expiry first; only a session that really ended
  // resets the page.
  const lapseCheckRef = useRef(false)
  const handleSessionLapsed = useCallback(() => {
    if (lapseCheckRef.current) return
    lapseCheckRef.current = true
    const shown = sessionRef.current
    api.get('/session')
      .then(res => {
        if (res.data.IMS_ORG !== shown?.IMS_ORG) { notifyConnectionChanged(); return }
        if (!(res.data.expiresAt > (shown?.expiresAt ?? 0))) { notifySessionExpired(); return }
        setSession(res.data)
        setSessionWarning(false)
        addLog('info', `The session was renewed in another browser tab — it now expires ${new Date(res.data.expiresAt).toLocaleTimeString()}.`)
      })
      .catch(() => notifySessionExpired())
      .finally(() => { lapseCheckRef.current = false })
  }, [addLog])
  // the expiry warning, unless another browser tab has renewed the session
  const handleSessionWarn = useCallback(() => {
    const shown = sessionRef.current
    api.get('/session')
      .then(res => {
        if (res.data.IMS_ORG === shown?.IMS_ORG && res.data.expiresAt > (shown?.expiresAt ?? 0)) setSession(res.data)
        else setSessionWarning(true)
      })
      .catch(() => setSessionWarning(true))
  }, [])
  const sessionLapsed = () => connMode === 'aep' && !!session && session.expiresAt <= Date.now()

  // Renew from the expiry warning: re-upload the config (see handleFileUpload)
  const handleRenewSession = () => fileInputRef.current?.click()

  // ── execute query (delegates to active pane ref) ─────────────────────────
  // endpoint + payload for the current connection
  // Direct credentials travel only once, to /connect/direct, which keeps them in
  // an HttpOnly cookie; the host is sent just so the pane knows it's Query Service.
  const queryTarget = () => (connMode === 'direct'
    ? { endpoint: '/query/direct', payload: { host: directHost, expect: directConn ?? undefined } }
    : { endpoint: '/query', payload: { SANDBOX_NAME: selectedSandbox, expectOrg: session?.IMS_ORG } })
  // block comments nest on plain PostgreSQL, not on Query Service (Format uses it; Run decides per request)
  const nestedComments = !isQueryServiceTarget(queryTarget().endpoint, queryTarget().payload)

  // the active pane's handle when it can start a request, else null (and says why)
  const readyPane = () => {
    if (connStatus !== 'connected') { addLog('error', 'Not connected. Please connect first.'); return null }
    if (sessionLapsed()) { handleSessionLapsed(); return null }
    const pane = panes[activePane]
    return (pane && paneRefs.current[pane.id]) || null
  }

  const handleExecute = () => {
    const paneRef = readyPane()
    // isExecuting() reads the pane's live ref — runningPanes state can lag a fast double Ctrl+Enter
    if (!paneRef || paneRef.isExecuting()) return // already running — no double execution
    const { endpoint, payload } = queryTarget()
    paneRef.execute(endpoint, payload)
  }

  // ── explain the active pane's query ──────────────────────────────────────
  const handleExplain = () => {
    const paneRef = readyPane()
    if (!paneRef || paneRef.isExecuting() || paneRef.isExplaining()) return
    const { endpoint, payload } = queryTarget()
    paneRef.explain(endpoint, payload)
  }

  // ── query history (per sandbox / Direct host) ────────────────────────────
  const historyTarget = connMode === 'aep'
    ? (session?.IMS_ORG && selectedSandbox ? `aep:${session.IMS_ORG}:${selectedSandbox}` : '')
    : (directHost.trim() ? `direct:${directHost.trim().toLowerCase()}:${shownPort}/${directDb.trim()}` : '')
  const historyLabel = connMode === 'aep'
    ? (selectedSandbox ? `Sandbox ${selectedSandbox}` : '')
    : (directHost.trim() ? `${directHost.trim()}${directDb.trim() ? `/${directDb.trim()}` : ''}` : '')
  // read from storage only when the target changes (state adjusted during render)
  let history = historyCache.list
  if (historyCache.target !== historyTarget) {
    history = loadHistory(historyTarget)
    setHistoryCache({ target: historyTarget, list: history })
  }

  // the target is captured when the run starts (QueryPane keeps that render's callback)
  const recordHistory = (entry) => {
    if (!historyTarget) return
    setHistoryCache({ target: historyTarget, list: addHistory(historyTarget, entry) })
  }

  const handleHistorySelect = (entry) => {
    const pane = panes[activePane]
    paneRefs.current[pane?.id]?.loadQuery(entry.query)
    setHistoryAnchor(null)
    addLog('info', `Loaded a query from history into "${pane?.label}" — it has not been run.`)
  }

  // ── saved Direct Connection profiles ─────────────────────────────────────
  // `list` is this page's list after one change (add, update, rename, delete).
  // Only that change is applied, to the profiles saved right now, so profiles
  // another browser tab saved meanwhile are kept.
  const setProfiles = (list) => {
    const merged = mergeProfileChanges(loadProfiles(), profiles, list)
    // another browser tab took the name meanwhile: say what it is saved as
    for (const p of list) {
      const m = merged.find(x => x.id === p.id)
      if (m && m.name !== p.name) addLog('warn', `Another browser tab already saved a profile named "${p.name}" — this one is saved as "${m.name}".`)
    }
    setProfilesState(merged)
    if (!saveProfiles(merged)) addLog('warn', 'Could not save profiles — browser storage is unavailable or full.')
  }

  // Another browser tab changed saved profiles or query history: show them now,
  // so this tab works from the saved copy (the theme follows in useTheme).
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEYS.profiles || e.key === null) setProfilesState(loadProfiles())
      if (e.key === STORAGE_KEYS.history || e.key === null) setHistoryCache({ target: null, list: [] }) // re-read on the next render
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const applyProfile = (p) => {
    setDirectHost(p.host)
    setDirectPort(p.port)
    setDirectDb(p.dbName)
    if (p.user !== directUser) setDirectPwd('') // a password typed for another user doesn't carry over
    setDirectUser(p.user)
  }

  // ── cancel the active pane's running query ───────────────────────────────
  const handleCancel = () => {
    const pane = panes[activePane]
    const paneRef = pane && paneRefs.current[pane.id]
    if (paneRef?.isExecuting()) paneRef.cancel()
  }

  const cancelAllQueries = () => {
    Object.values(paneRefs.current).forEach(r => r?.cancel())
  }

  // Ctrl+Enter and Ctrl+Shift+F outside the editor (the editor handles them
  // itself and marks the event handled), as the Run and Format buttons announce.
  // Text inputs keep their own keys, and nothing runs while a dialog (value
  // viewer, Explain plan) is open over the page.
  const executeRef = useRef(handleExecute)
  useLayoutEffect(() => { executeRef.current = handleExecute })
  const formatRef = useRef(null)
  useLayoutEffect(() => { formatRef.current = () => paneRefs.current[activePaneId]?.format() })
  useEffect(() => {
    const onKey = (e) => {
      const run = isRunShortcut(e)
      if (e.defaultPrevented || e.repeat || !(run || isFormatShortcut(e))) return
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      if (run) executeRef.current()
      else formatRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── render ───────────────────────────────────────────────────────────────
  return (
    <div className={`min-h-screen ${C.pageBg} flex flex-col text-slate-700 antialiased`}>

      {/* config file picker — outside the collapsible card so "Renew session" can open it while collapsed */}
      <input type="file" accept=".json" ref={fileInputRef} onChange={handleFileUpload} className="hidden" />

      {/* ── HEADER (sticky — stays visible while page content scrolls) ── */}
      {/* theme-fixed: the brand header looks the same in light and dark themes */}
      <header className={`theme-fixed sticky top-0 z-40 ${C.brandGradient} border-b border-white/10 shadow-lg shadow-slate-900/10`}>
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Logo className="w-9 h-9 rounded-[10px] ring-1 ring-white/20 shadow-md" />
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold text-white leading-tight tracking-tight truncate">AEP Query Editor</h1>
              <p className="hidden sm:block text-[11px] text-sky-200/70 truncate">Adobe Experience Platform · Query Service</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* only while connected — the credential session outlives a disconnect, but the clock is
                about the working connection; an expiry while disconnected is caught on the next API call */}
            {connMode === 'aep' && session && connStatus === 'connected' && (
              <SessionTimer
                key={session.expiresAt}
                expiresAt={session.expiresAt}
                onWarn={handleSessionWarn}
                onExpire={handleSessionLapsed}
              />
            )}
            <ThemeToggle value={themePref} onChange={setThemePref} />
            <StatusPill status={connStatus} />
          </div>
        </div>
      </header>

      {sessionWarning && connMode === 'aep' && session && connStatus === 'connected' && (
        <SessionWarning
          expiresAt={session.expiresAt}
          onRenew={handleRenewSession}
          onDismiss={() => setSessionWarning(false)}
        />
      )}

      <main className="flex flex-col gap-5 px-3 sm:px-6 py-5 sm:py-6 flex-1 max-w-screen-2xl w-full mx-auto">

        {/* ── CONFIGURATION CARD ── */}
        <ConnectionCard
          connMode={connMode}
          onModeChange={handleModeChange}
          connStatus={connStatus}
          connecting={connecting}
          configOpen={configOpen}
          onToggleOpen={() => setConfigCollapsed(c => !c)}
          subtitle={configSubtitle}
          handleDisconnect={handleDisconnect}
        >
          {connMode === 'aep' && (
            <AepConnectionForm
              {...{ session, uploading, handleForgetConfig, connStatus, org, tenant, handleLoadSandboxes, loadingSandboxes, sandboxNotice, sandboxes, selectedSandbox, handleConnect, handleDisconnect, connecting }}
              onUpload={() => fileInputRef.current?.click()}
              onDismissNotice={() => setSandboxNotice(null)}
              onSandboxChange={handleSandboxChange}
              sandboxEntry={sandboxEntry}
              recentSandboxes={sandboxEntry === 'manual' ? loadRecentSandboxes(org) : []}
              onPickFromList={handlePickFromList}
            />
          )}
          {connMode === 'direct' && (
            <DirectConnectionForm
              {...{ connStatus, profiles, setProfiles, applyProfile, addLog, connectString, setConnectString, handleParseConnectString }}
              {...{ directHost, setDirectHost, directPort, setDirectPort, defaultPort, directDb, setDirectDb, directUser, setDirectUser, directPwd, setDirectPwd }}
              {...{ handleConnect, handleDisconnect, connecting }}
            />
          )}
        </ConnectionCard>

        {/* ── EXPLORER + WORKSPACE ── */}
        {/* Dataset Explorer relies on AEP APIs, so it is hidden in Direct mode */}
        {/* Collapsing the explorer animates its column down to a slim rail (see .workbench-grid) */}
        <div className={`grid grid-cols-1 ${connMode === 'aep' ? `workbench-grid ${explorerIsCollapsed ? 'workbench-grid--rail' : 'workbench-grid--explorer'}` : ''} gap-5 flex-1 items-stretch`}>

        {connMode === 'aep' && (
          <Suspense fallback={<aside aria-label="Dataset Explorer" aria-busy="true" className="bg-surface rounded-2xl border border-slate-200 shadow-sm min-w-0 h-auto lg:h-[calc(100vh-7rem)] lg:min-h-[420px]" />}>
            <DatasetExplorer
              credentials={explorerCreds}
              addLog={addLog}
              collapsed={explorerIsCollapsed}
              onToggleCollapsed={explorerCreds ? () => setExplorerCollapsed(c => !c) : undefined}
              onRetryLoad={() => {
                retryExplorer()
                setExplorerAttempt(n => n + 1)
                addLog('info', 'Loading the Dataset Explorer again…')
              }}
            />
          </Suspense>
        )}

        {/* ── PANE AREA (workspace card) — fills the viewport height on large screens ── */}
        <section className={`${C.cardBg} rounded-2xl border ${C.cardBorder} shadow-sm flex flex-col flex-1 min-w-0 lg:min-h-[calc(100vh-7rem)]`}>

          {/* Toolbar: Query 1 … Query 10 / [+] / [Format] [History] [Explain] [Cancel] [Run] */}
          <div className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b ${C.divider} bg-slate-50/70 rounded-t-2xl`}>
            <QueryTabs tabs={tabs} />

            {/* Format / History / Explain / Run / Cancel — right-aligned, compact icon controls */}
            <div className="ml-auto flex items-center gap-1.5 shrink-0">
              <IconBtn
                icon={TextAlignStart}
                label="Format SQL — the selection, or the whole query"
                shortcut={FORMAT_SHORTCUT}
                keyShortcuts={FORMAT_SHORTCUT_ARIA}
                onClick={() => paneRefs.current[activePaneId]?.format()}
                align="end"
              />
              <IconBtn
                icon={History}
                label="Query history"
                onClick={e => { const anchor = e.currentTarget; setHistoryAnchor(a => (a ? null : anchor)) }}
                align="end"
              />
              <IconBtn
                icon={ListTree}
                label="Explain — show the plan for the selection, or the statement under the cursor"
                onClick={handleExplain}
                disabled={connStatus !== 'connected' || activeRunning}
                align="end"
              />
              {activeRunning && (
                <IconBtn
                  variant="stop"
                  icon={Square}
                  iconClassName="fill-current"
                  label={activeCancelling ? 'Cancelling…' : 'Cancel query'}
                  loading={activeCancelling}
                  onClick={handleCancel}
                  align="end"
                />
              )}
              <IconBtn
                variant="success"
                icon={Play}
                iconClassName="fill-current"
                label={activeRunning ? 'Query running…' : 'Run query — the selection, or the statement under the cursor'}
                shortcut={RUN_SHORTCUT}
                keyShortcuts={RUN_SHORTCUT_ARIA}
                onClick={handleExecute}
                disabled={connStatus !== 'connected'}
                loading={activeRunning}
                align="end"
              />
            </div>
          </div>

          {/* Render all panes but only show the active one (keeps state alive) */}
          {panes.map((pane, idx) => (
            <div key={pane.id} className={idx === activePane ? 'flex flex-col flex-1 min-w-0' : 'hidden'}>
              <QueryPane
                ref={el => { paneRefs.current[pane.id] = el }}
                addLog={addLog}
                onRun={handleExecute}
                onExecutingChange={running => setRunningPanes(prev => ({ ...prev, [pane.id]: running }))}
                initialQuery={savedTabs?.sql[pane.id] ?? ''}
                onQueryChange={text => handlePaneQueryChange(pane.id, text)}
                onRunComplete={recordHistory}
                nestedComments={nestedComments}
                dark={dark}
              />
            </div>
          ))}
        </section>

        {historyAnchor && (
          <HistoryPanel
            anchor={historyAnchor}
            entries={history}
            targetLabel={historyLabel}
            onSelect={handleHistorySelect}
            onRemove={id => setHistoryCache({ target: historyTarget, list: removeHistory(historyTarget, id) })}
            onClear={() => {
              setHistoryCache({ target: historyTarget, list: clearHistory(historyTarget) })
              addLog('info', `Query history cleared for ${historyLabel}.`)
            }}
            onClose={() => setHistoryAnchor(null)}
          />
        )}

        </div>

        {/* ── CONSOLE LOG ── */}

        <ConsolePanel logs={logs} onClear={() => setLogs([])} />

      </main>

      {/* ── FOOTER ── */}
      <footer className={`border-t ${C.divider} ${C.cardBg}`}>
        <div className="max-w-screen-2xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Logo className="w-5 h-5 rounded-md" />
            <span className="text-xs font-semibold text-slate-700">AEP Query Editor</span>
          </div>
          <p className={`text-[11px] ${C.mutedText}`}>Adobe Experience Platform · Query Service</p>
        </div>
      </footer>
    </div>
  )
}
