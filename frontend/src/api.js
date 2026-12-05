import axios from 'axios'

// ─── shared API client ───────────────────────────────────────────────────────
// AEP credentials live in an HttpOnly session cookie set by POST /api/session;
// the browser sends it automatically on same-origin requests and page scripts
// never see the secrets. When the backend reports the session is gone, a
// SESSION_EXPIRED event is broadcast so the app can reset its state.
export const SESSION_EXPIRED = 'aep:session-expired'

export const notifySessionExpired = () => window.dispatchEvent(new Event(SESSION_EXPIRED))

export const isSessionError = (status, body) => status === 401 && body?.code === 'SESSION_REQUIRED'

// The Direct Connection credentials live in their own HttpOnly cookie, set by
// POST /connect/direct. When it has expired a query gets DIRECT_SESSION_REQUIRED
// and DIRECT_SESSION_EXPIRED is broadcast so the app shows it as disconnected.
export const DIRECT_SESSION_EXPIRED = 'aep:direct-session-expired'

export const isDirectSessionError = (status, body) => status === 401 && body?.code === 'DIRECT_SESSION_REQUIRED'

export const notifyDirectSessionExpired = () => window.dispatchEvent(new Event(DIRECT_SESSION_EXPIRED))

// The cookies are shared by every tab of the browser: connecting in another tab
// replaces the connection this one shows. Requests name the connection they
// expect (expectOrg, or expect for Direct) and get 409 CONNECTION_CHANGED when
// the cookie now holds another; CONNECTION_CHANGED is broadcast so the app shows
// this tab as disconnected instead of running anything on the other connection.
export const CONNECTION_CHANGED = 'aep:connection-changed'

export const isConnectionChanged = (status, body) => status === 409 && body?.code === 'CONNECTION_CHANGED'

export const notifyConnectionChanged = () => window.dispatchEvent(new Event(CONNECTION_CHANGED))

const api = axios.create({ baseURL: '/api', withCredentials: true })

api.interceptors.response.use(undefined, (err) => {
  // GET /session and GET /connect/direct are "is there a session?" probes (on
  // page load) — a 401 there is expected, not an expiry
  const probe = err.config?.method === 'get' && ['/session', '/connect/direct'].includes(err.config?.url)
  if (!probe && isSessionError(err.response?.status, err.response?.data)) notifySessionExpired()
  if (!probe && isDirectSessionError(err.response?.status, err.response?.data)) notifyDirectSessionExpired()
  if (isConnectionChanged(err.response?.status, err.response?.data)) notifyConnectionChanged()
  return Promise.reject(err)
})

// Server settings (default Postgres port, result limits) from GET /api/config,
// fetched once. The backend owns these values; the UI never hard-codes them.
let configPromise = null
export const getServerConfig = () => (configPromise ??= api.get('/config')
  .then(res => res.data)
  .catch(() => { configPromise = null; return null }))

export default api
