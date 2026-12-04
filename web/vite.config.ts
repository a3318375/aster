import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), tailwind()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    license: { fileName: "third-party-licenses.md" },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/react-dom/')) return 'react-dom'
          if (/node_modules\/(?:framer-motion|motion|motion-dom|motion-utils)\//.test(id)) return 'motion'
          if (/node_modules\/@codemirror\/(state|view)\//.test(id)) return 'editor-core'
        },
      },
    },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
})
