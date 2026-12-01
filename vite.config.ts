import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // isomorphic-git needs node's Buffer; use the npm polyfill instead of vite's empty browser stub
  resolve: { alias: { buffer: 'buffer/' } },
})
