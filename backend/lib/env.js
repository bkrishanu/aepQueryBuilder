// Reading settings from environment variables.

/** Positive integer from an environment variable, else `fallback`. */
const envInt = (name, fallback) => {
  const n = parseInt(process.env[name], 10)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

const envList = (name, fallback) => (process.env[name] ?? fallback).split(',').map(s => s.trim()).filter(Boolean)
const envFlag = (name) => /^(1|true|yes|on)$/i.test(process.env[name] || '')

module.exports = { envInt, envList, envFlag }
