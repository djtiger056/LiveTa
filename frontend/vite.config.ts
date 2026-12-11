import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendPort = Number(process.env.VITE_PORT || 3000)
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8003'
const wsTarget = process.env.VITE_WS_TARGET || apiTarget.replace(/^http/i, 'ws')

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: frontendPort,
    host: '127.0.0.1',
    proxy: {
      '/api/client/calls': {
        target: apiTarget,
        ws: true,
        changeOrigin: false,
      },
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/ws': {
        target: wsTarget,
        ws: true,
      },
    },
  },
})
