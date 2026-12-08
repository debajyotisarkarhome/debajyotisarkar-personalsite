import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base: '/' — the site is served at the domain root, and client-side routes
// like /notes must load the same absolute asset URLs. (A relative base breaks
// assets on nested routes.)
export default defineConfig({
  plugins: [react()],
  base: '/',
})
