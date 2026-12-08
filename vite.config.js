import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base: '/' — the site is served at the domain root, and client-side routes
// like /notes must load the same absolute asset URLs. (A relative base breaks
// assets on nested routes.)
export default defineConfig({
  plugins: [react()],
  base: '/',
  // In dev, forward API calls to the notes backend so cookies stay same-origin.
  // In production nginx does this; here Vite does.
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false },
    },
  },
})
