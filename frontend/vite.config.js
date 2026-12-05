import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'

// The security headers (Content-Security-Policy, X-Frame-Options, …) are set by
// Vercel from ../vercel.json; `vite preview` serves the build with the same ones,
// so a policy that would break the page shows up locally first.
const securityHeaders = Object.fromEntries(
  JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
    .headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]),
)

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
  // Dev proxy: forwards /api/* to the local Express backend.
  // In production (Vercel), /api/* is served by serverless functions on the same domain
  // so no proxy is needed — the 'server' block is ignored during 'vite build'.
  preview: {
    headers: securityHeaders,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
})
