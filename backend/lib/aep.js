// Adobe Experience Platform API helpers.
const axios = require('axios')

// Every call to Adobe's APIs gives up after this long, so a hung endpoint fails
// Connect / Load Sandboxes with a message instead of holding the request until
// the host stops the function (300 s on Vercel).
const ADOBE_TIMEOUT_MS = 30000

/**
 * Fetch an OAuth access_token from Adobe IMS.
 * The token is intentionally NOT cached — a fresh token is obtained per-request
 * so it is never stored in any persistent layer.
 */
async function getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES }) {
  // Adobe IMS rejects scopes that contain spaces after commas — normalize them
  const normalizedScopes = SCOPES.split(',').map(s => s.trim()).join(',')

  const params = new URLSearchParams()
  params.append('grant_type', 'client_credentials')
  params.append('client_id', API_KEY)
  params.append('client_secret', CLIENT_SECRET)
  params.append('scope', normalizedScopes)

  const res = await axios.post(
    'https://ims-na1.adobelogin.com/ims/token/v3',
    params,
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: ADOBE_TIMEOUT_MS }
  )
  return res.data.access_token
}

/** Extract tenant from a host string like foo.platform-query.adobe.io → foo */
function tenantFromHost(host) {
  if (!host) return ''
  return host.split('.')[0]
}

function aepHeaders({ token, API_KEY, IMS_ORG, SANDBOX_NAME }) {
  return {
    Authorization: `Bearer ${token}`,
    'x-api-key': API_KEY,
    'x-gw-ims-org-id': IMS_ORG,
    'x-sandbox-name': SANDBOX_NAME,
  }
}

/**
 * A sandbox name as Adobe makes them: lowercase letters, digits and hyphens,
 * starting with a letter or digit. It goes into a header and a URL path, and
 * since the user may type it (when the credential can't list sandboxes),
 * anything else is refused before calling Adobe.
 */
const SANDBOX_NAME_RE = /^[a-z0-9][a-z0-9-]{0,254}$/
const isSandboxName = (v) => typeof v === 'string' && SANDBOX_NAME_RE.test(v)

/**
 * Readable message from any error the routes catch: an Adobe API (axios) error
 * body (title, message, or IMS's error_description / error), else the error's
 * own message. A refused connection is an AggregateError (one per address
 * tried) with an empty message, so its first inner error is used.
 */
function adobeErrorMessage(err) {
  // axios reports its own timeout as ECONNABORTED "timeout of …ms exceeded"
  if (!err?.response && err?.code === 'ECONNABORTED' && /timeout/i.test(err.message || '')) {
    return `Adobe's API did not answer within ${ADOBE_TIMEOUT_MS / 1000} s — try again in a moment.`
  }
  const d = err?.response?.data
  const fromBody = [d?.title, d?.message, d?.error_description, d?.error].find(v => typeof v === 'string' && v.trim())
  return fromBody || err?.message || err?.errors?.[0]?.message || err?.code || String(err)
}

/** First sentence of a message, without its closing full stop. */
function firstSentence(msg) {
  return String(msg).trim().split(/(?<=\.)\s+/)[0].replace(/\.$/, '')
}

module.exports = { ADOBE_TIMEOUT_MS, isSandboxName, getAccessToken, tenantFromHost, aepHeaders, adobeErrorMessage, firstSentence }
