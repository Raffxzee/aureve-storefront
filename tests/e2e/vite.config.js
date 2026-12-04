import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.E2E_WEB_PORT),
    strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${process.env.E2E_API_PORT}`,
    },
  },
})
