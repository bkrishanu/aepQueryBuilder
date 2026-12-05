const dns = require('dns')
const net = require('net')
const { envList, envFlag } = require('./env')
const { resolvePort } = require('./pg')

// ─── Direct Connection target policy ─────────────────────────────────────────
// Direct Connection takes a host from the browser, so without limits the server
// could be pointed at anything it can reach (internal services, cloud metadata,
// port scans). Only hosts matching DIRECT_ALLOWED_HOSTS are accepted ("*.x.com"
// matches subdomains, "*" anything), only on DIRECT_ALLOWED_PORTS, and never one
// that resolves to a private, loopback or link-local address unless
// DIRECT_ALLOW_PRIVATE=true (e.g. a local Postgres in development).
const DIRECT_ALLOWED_HOSTS = envList('DIRECT_ALLOWED_HOSTS', '*.platform-query.adobe.io').map(h => h.toLowerCase())
const DIRECT_ALLOWED_PORTS = new Set(envList('DIRECT_ALLOWED_PORTS', '80,5432').map(p => parseInt(p, 10)).filter(Number.isInteger))
const DIRECT_ALLOW_PRIVATE = envFlag('DIRECT_ALLOW_PRIVATE')

const PRIVATE_RANGES = new net.BlockList()
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) PRIVATE_RANGES.addSubnet(addr, bits, 'ipv4')
for (const [addr, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE_RANGES.addSubnet(addr, bits, 'ipv6')

function isPrivateAddress(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address) // IPv4-mapped IPv6
  if (mapped) return PRIVATE_RANGES.check(mapped[1], 'ipv4')
  return PRIVATE_RANGES.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4')
}

const hostAllowed = (host) => DIRECT_ALLOWED_HOSTS.some(p =>
  p === '*' || (p.startsWith('*.') ? host.endsWith(p.slice(1)) && host.length > p.length - 1 : host === p))

class TargetNotAllowedError extends Error {
  constructor(message) { super(message); this.status = 403 }
}

/**
 * Throws TargetNotAllowedError unless host:port may be reached by Direct
 * Connection. Returns the checked IP address to connect to (IPv4 preferred),
 * so the connection can't be pointed somewhere else by a second DNS answer
 * (DNS rebinding); null when DIRECT_ALLOW_PRIVATE skips the address check.
 */
async function assertDirectTarget(host, port) {
  const h = String(host || '').trim().toLowerCase().replace(/\.$/, '')
  if (!/^[a-z0-9.-]+$|^[0-9a-f:]+$/.test(h)) throw new TargetNotAllowedError('Invalid host name.')
  if (!hostAllowed(h)) {
    throw new TargetNotAllowedError(`Direct Connection is limited to ${DIRECT_ALLOWED_HOSTS.join(', ')} — "${h}" is not allowed.`)
  }
  const p = resolvePort(port)
  if (!DIRECT_ALLOWED_PORTS.has(p)) {
    throw new TargetNotAllowedError(`Port ${p} is not allowed — use ${[...DIRECT_ALLOWED_PORTS].join(' or ')}.`)
  }
  if (DIRECT_ALLOW_PRIVATE) return null
  let addresses
  try {
    addresses = await dns.promises.lookup(h, { all: true, verbatim: true })
  } catch {
    throw new TargetNotAllowedError(`Could not resolve host "${h}".`)
  }
  if (addresses.some(a => isPrivateAddress(a.address))) {
    throw new TargetNotAllowedError(`"${h}" resolves to a private or local address, which Direct Connection can't reach.`)
  }
  return (addresses.find(a => a.family === 4) || addresses[0]).address
}

module.exports = { assertDirectTarget, TargetNotAllowedError, isPrivateAddress, DIRECT_ALLOWED_HOSTS }
