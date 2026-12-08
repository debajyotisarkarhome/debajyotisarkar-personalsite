import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base: './' keeps asset paths relative so the built site runs from any
// sub-path (local file, static host, or an artifact URL) without changes.
export default defineConfig({
  plugins: [react()],
  base: './',
})
