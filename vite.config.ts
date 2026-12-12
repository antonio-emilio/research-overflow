import { defineConfig } from 'vite'
import pdfTextLayerPatch from './scripts/pdfjs-text-layer.mjs'

export default defineConfig({
  plugins: [pdfTextLayerPatch()],
  optimizeDeps: { exclude: ['pdfjs-dist'] },
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  clearScreen: false,
})
