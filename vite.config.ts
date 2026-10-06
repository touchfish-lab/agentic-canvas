import { URL, fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 路径别名与 tsconfig.json 的 paths 保持一致
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      '@canvas': fileURLToPath(new URL('./src/canvas', import.meta.url)),
      '@agent': fileURLToPath(new URL('./src/agent', import.meta.url)),
      '@tools': fileURLToPath(new URL('./src/tools', import.meta.url)),
      '@app': fileURLToPath(new URL('./src/app', import.meta.url)),
    },
  },
})
