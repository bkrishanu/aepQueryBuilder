import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import process from 'node:process'

// The security headers (Content-Security-Policy, X-Frame-Options, …) are set by
// Vercel from ../vercel.json; `vite preview` serves the build with the same ones,
// so a policy that would break the page shows up locally first.
const securityHeaders = Object.fromEntries(
  JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
    .headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]),
)

const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:4000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // Libraries get their own files, so a deploy that changes only app code
        // leaves them cached in the browser.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'codemirror', test: /node_modules[\\/](@codemirror|@lezer|@uiw|codemirror|style-mod|w3c-keyname|crelt)[\\/]/ },
            // sql-formatter stays out, so it loads with sqlFormat.js on first Format
            { name: 'vendor', test: /node_modules[\\/](?!sql-formatter[\\/])/ },
          ],
        },
      },
    },
  },
  // Dev and preview proxy: forwards /api/* to the local Express backend
  // (API_PROXY_TARGET, default http://localhost:4000; the browser test points it
  // at its own backend). In production (Vercel), /api/* is served by the backend
  // service on the same domain, so no proxy is needed.
  preview: {
    headers: securityHeaders,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
})
