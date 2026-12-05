import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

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
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
})
