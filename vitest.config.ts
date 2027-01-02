import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { isolateFromClaude } from './vite/hermetic-test-env.ts'
import { diaPluginExportLoaders } from './vite/plugin-exports.ts'

isolateFromClaude(process.env)

export default defineConfig({
  plugins: [react(), diaPluginExportLoaders(resolve('plugins'))],
  resolve: {
    alias: {
      '@dia/plugin': resolve('src/host/plugin-api.ts'),
      '@dia-plugin': resolve('plugins'),
      '@dia/renderer-plugin': resolve('src/renderer/src/plugin-api.ts'),
      '@renderer': resolve('src/renderer/src'),
      '@shared': resolve('src/shared')
    }
  },
  test: {
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'plugins/**/*.test.ts',
      'plugins/**/*.test.tsx',
      'scripts/**/*.test.ts'
    ]
  }
})
