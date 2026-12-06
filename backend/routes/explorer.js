// Dataset Explorer: datasets, merge policies and schemas (AEP mode).
const express = require('express')
const axios = require('axios')
const { requireSession } = require('../lib/session')
const { ADOBE_TIMEOUT_MS, isSandboxName, getAccessToken, aepHeaders, adobeErrorMessage } = require('../lib/aep')

const router = express.Router()

// ─── dataset explorer helpers ────────────────────────────────────────────────

const CATALOG_PAGE_SIZE = 100
const CATALOG_MAX_PAGES = 500 // hard stop (50,000 datasets) against runaway paging

const SNAPSHOT_PREFIX = 'Profile-Snapshot'
const SEGMENT_SNAPSHOT_PREFIX = 'segmentdefinition-snapshot' // compared lower-cased
const MERGE_POLICY_CONCURRENCY = 8

// System (AJO / journey) datasets shown in the explorer's "System" group,
// matched case-insensitively on the Catalog dataset name.
const SYSTEM_DATASET_NAMES = new Set([
  'AJO Message Feedback Event Dataset',
  'AJO Push Tracking Experience Event Dataset',
  'AJO Push Profile Dataset',
  'AJO Consent Service Dataset',
  'AJO Email Tracking Experience Event Dataset',
  'AJO Classification Dataset',
  'AJO Profile Counters Extension',
  'AJO Entity Dataset',
  'AJO Secondary Recipient Feedback Event Dataset',
  'AJO Interactive Messaging Profile Dataset',
  'AJO STO Summary Dataset',
  'AJO Inbound Activity Event Dataset',
  'AJO Surfaces Dataset',
  'Journeys',
  'Journey Step Events',
  'AJO ExD Decision Event Dataset',
  'AJO Live Activities Feedback Event Dataset',
  'AJO Channel Tracking Event Dataset',
  'AJO Message Export Dataset',
  'AJO Message Event Metadata Dataset',
].map(n => n.toLowerCase()))

/**
 * Reduce a raw Catalog dataset to the fields the explorer needs, or null if it
 * should be hidden. Shown:
 *   - datasets named "Segmentdefinition-Snapshot*", whoever manages them (kind: 'segmentSnapshot')
 *   - every other CUSTOMER-managed dataset (kind: 'standard')
 *   - SYSTEM-managed datasets whose name starts with "Profile-Snapshot" (kind: 'snapshot')
 *   - non-customer datasets named in SYSTEM_DATASET_NAMES (kind: 'system')
 * Segment snapshot and system datasets carry a schemaId like standard ones.
 */
function toExplorerDataset(id, ds) {
  const managedBy = ds?.classification?.managedBy
  const rawName = typeof ds?.name === 'string' ? ds.name.trim() : ''
  const lower = rawName.toLowerCase()
  const segmentSnapshot = lower.startsWith(SEGMENT_SNAPSHOT_PREFIX)
  const snapshot = !segmentSnapshot && managedBy === 'SYSTEM' && rawName.startsWith(SNAPSHOT_PREFIX)
  const system = !segmentSnapshot && managedBy !== 'CUSTOMER' && SYSTEM_DATASET_NAMES.has(lower)
  if (managedBy !== 'CUSTOMER' && !snapshot && !segmentSnapshot && !system) return null
  const tags = ds.tags || {}
  const table = tags['adobe/pqs/table']
  const rowCount = ds.extensions?.adobe_lakeHouse?.metrics?.rowCount
  const unifiedProfile = Array.isArray(tags.unifiedProfile) ? tags.unifiedProfile : []
  const base = {
    id,
    name: (Array.isArray(table) ? table[0] : table) || ds.name || id,
    rowCount: typeof rowCount === 'number' ? rowCount : null,
  }
  if (snapshot) {
    // tags.unifiedProfile: ["mergePolicyId:dde2d674-…"] → merge policy id
    const mp = unifiedProfile.find(t => typeof t === 'string' && t.startsWith('mergePolicyId:'))
    return { ...base, kind: 'snapshot', mergePolicyId: mp ? mp.slice('mergePolicyId:'.length).trim() || null : null }
  }
  return {
    ...base,
    kind: segmentSnapshot ? 'segmentSnapshot' : system ? 'system' : 'standard',
    profileEnabled: unifiedProfile[0] === 'enabled:true',
    schemaId: ds.schemaRef?.id || null,
  }
}

/** Fetch merge policies by id (bounded concurrency) → { id: { name, default, isActiveOnEdge } | { error } }. */
async function fetchMergePolicies(ids, ctx, signal) {
  const out = {}
  const queue = [...ids]
  const worker = async () => {
    for (let id; !signal?.aborted && (id = queue.shift()) !== undefined;) {
      try {
        const r = await axios.get(
          `https://platform.adobe.io/data/core/ups/config/mergePolicies/${encodeURIComponent(id)}`,
          { headers: { Accept: 'application/json', ...aepHeaders(ctx) }, signal, timeout: ADOBE_TIMEOUT_MS }
        )
        out[id] = { name: r.data?.name || id, default: r.data?.default === true, isActiveOnEdge: r.data?.isActiveOnEdge === true }
      } catch (err) {
        out[id] = { error: adobeErrorMessage(err) }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MERGE_POLICY_CONCURRENCY, queue.length) }, worker))
  return out
}

/**
 * https://ns.adobe.com/{tenant}/schemas/{schemaId} → _{tenant}.schemas.{schemaId}
 * Anything else (e.g. a global XDM schema) is passed URL-encoded, which the
 * Schema Registry also accepts.
 */
function toRegistrySchemaId(schemaRef) {
  const m = /^https?:\/\/ns\.adobe\.com\/([^/]+)\/schemas\/([^/?#]+)$/.exec(schemaRef)
  return m ? `_${m[1]}.schemas.${m[2]}` : encodeURIComponent(schemaRef)
}

/** Map an XDM property definition to a display datatype. */
function xdmType(def) {
  const t = def['meta:xdmType'] || def.type
  if (t === 'string' && def.format === 'date') return 'date'
  if (t === 'string' && def.format === 'date-time') return 'date-time'
  if (t === 'object' && def.additionalProperties && !def.properties) return 'map'
  if (Array.isArray(t)) return t.find(x => x !== 'null') || 'unknown'
  return t || 'unknown'
}

/**
 * Recursively turn a full (xed-full) schema's properties into a field tree:
 * [{ name, type, itemType?, arrayDims?, children? }]. Arrays of objects expose
 * their item fields as children; maps of objects expose their value fields.
 */
function extractFields(properties) {
  if (!properties || typeof properties !== 'object') return []
  return Object.entries(properties).map(([name, def]) => {
    def = def || {}
    const type = xdmType(def)
    const node = { name, type }
    let childProps = null
    if (type === 'object') {
      childProps = def.properties
    } else if (type === 'array') {
      // unwrap arrays of arrays: arrayDims = nesting depth, itemType = innermost type
      let items = def.items || {}
      let dims = 1
      while (xdmType(items) === 'array') {
        items = items.items || {}
        dims++
      }
      const itemType = xdmType(items)
      node.itemType = itemType
      node.arrayDims = dims
      if (itemType === 'object') childProps = items.properties
    } else if (type === 'map') {
      const values = def.additionalProperties
      if (values && typeof values === 'object' && values.properties) childProps = values.properties
    }
    if (childProps) {
      const children = extractFields(childProps)
      if (children.length) node.children = children
    }
    return node
  })
}

/**
 * POST /api/datasets
 * Body: { SANDBOX_NAME, knownMergePolicyIds? } — credentials come from the session cookie
 * Streams newline-delimited JSON so the explorer can render progressively:
 *   { type: 'page', start, datasets: [...] }        — one per Catalog page
 *   { type: 'mergePolicies', policies: { id: … } }  — after a page with new merge policy ids
 *   { type: 'done', scanned, total }
 *   { type: 'error', error }
 * Pages through Catalog (limit=100) until an empty response, de-duplicates by
 * dataset id, and keeps CUSTOMER-managed, Profile-Snapshot, Segmentdefinition-Snapshot
 * and listed System datasets (see toExplorerDataset).
 * Each merge policy is fetched at most once per request; ids the client already
 * has cached (knownMergePolicyIds) are skipped entirely.
 */
router.post('/api/datasets', requireSession, async (req, res) => {
  const { API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG, SANDBOX_NAME, knownMergePolicyIds } = req.body
  if (!isSandboxName(SANDBOX_NAME)) return res.status(400).json({ error: 'SANDBOX_NAME is required.' })

  let token
  try {
    token = await getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES })
  } catch (err) {
    const msg = adobeErrorMessage(err)
    return res.status(500).json({ error: msg })
  }

  res.status(200)
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Accel-Buffering', 'no')
  const send = (obj) => res.write(JSON.stringify(obj) + '\n')

  // the browser went away (explorer closed, sandbox switched, page reloaded):
  // stop paging. `req` closes as soon as its body has been read, so the
  // response is what tells a dropped connection apart from a finished one.
  const ac = new AbortController()
  if (res.destroyed) ac.abort()
  res.on('close', () => { if (!res.writableEnded) ac.abort() })
  const { signal } = ac

  const seen = new Set()
  const requestedPolicies = new Set(Array.isArray(knownMergePolicyIds) ? knownMergePolicyIds : [])
  let total = 0
  try {
    for (let page = 0; page < CATALOG_MAX_PAGES && !signal.aborted; page++) {
      const start = page * CATALOG_PAGE_SIZE
      const r = await axios.get('https://platform.adobe.io/data/foundation/catalog/dataSets', {
        params: { limit: CATALOG_PAGE_SIZE, start },
        headers: { Accept: 'application/json', ...aepHeaders({ token, API_KEY, IMS_ORG, SANDBOX_NAME }) },
        signal,
        timeout: ADOBE_TIMEOUT_MS,
      })
      const entries = Object.entries(r.data || {})
      if (entries.length === 0) break

      const datasets = []
      let fresh = 0
      for (const [id, ds] of entries) {
        if (seen.has(id)) continue
        seen.add(id)
        fresh++
        const d = toExplorerDataset(id, ds)
        if (d) datasets.push(d)
      }
      // a page made entirely of already-seen ids means the API is repeating itself
      if (fresh === 0) break
      total += datasets.length
      send({ type: 'page', start, datasets })

      const newPolicyIds = [...new Set(datasets.map(d => d.mergePolicyId).filter(Boolean))]
        .filter(id => !requestedPolicies.has(id))
      if (newPolicyIds.length && !signal.aborted) {
        newPolicyIds.forEach(id => requestedPolicies.add(id))
        const policies = await fetchMergePolicies(newPolicyIds, { token, API_KEY, IMS_ORG, SANDBOX_NAME }, signal)
        send({ type: 'mergePolicies', policies })
      }
    }
    if (!signal.aborted) send({ type: 'done', scanned: seen.size, total })
  } catch (err) {
    if (signal.aborted) return res.end()
    const msg = adobeErrorMessage(err)
    send({ type: 'error', error: msg })
  }
  res.end()
})

/**
 * POST /api/schema
 * Body: { SANDBOX_NAME, schemaId } — credentials come from the session cookie
 * schemaId is the dataset's schemaRef.id (https://ns.adobe.com/{tenant}/schemas/{id}).
 * Returns: { schemaId, title, fields: [{ name, type, itemType?, arrayDims?, children? }] }
 */
router.post('/api/schema', requireSession, async (req, res) => {
  const { API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG, SANDBOX_NAME, schemaId } = req.body
  if (typeof schemaId !== 'string' || !schemaId || !isSandboxName(SANDBOX_NAME)) return res.status(400).json({ error: 'schemaId and SANDBOX_NAME are required.' })
  try {
    const token = await getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES })
    const r = await axios.get(
      `https://platform.adobe.io/data/foundation/schemaregistry/tenant/schemas/${toRegistrySchemaId(schemaId)}`,
      {
        headers: {
          Accept: 'application/vnd.adobe.xed-full+json; version=1',
          ...aepHeaders({ token, API_KEY, IMS_ORG, SANDBOX_NAME }),
        },
        timeout: ADOBE_TIMEOUT_MS,
      }
    )
    res.json({ schemaId, title: r.data?.title || '', fields: extractFields(r.data?.properties) })
  } catch (err) {
    const msg = adobeErrorMessage(err)
    res.status(err.response?.status === 404 ? 404 : 500).json({ error: msg })
  }
})

module.exports = router
