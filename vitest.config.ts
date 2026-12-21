import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'

const root = path.dirname(fileURLToPath(import.meta.url))

/** generation-worker bundles `*.md` knowledge files as strings (wrangler "Text" rule); mirror that here. */
function markdownAsText(): Plugin {
  return {
    name: 'markdown-as-text',
    enforce: 'pre',
    load(id) {
      const file = id.split('?')[0]!
      if (file.endsWith('.md')) {
        return `export default ${JSON.stringify(fs.readFileSync(file, 'utf8'))}`
      }
      return null
    },
  }
}

export default defineConfig({
  plugins: [markdownAsText()],
  resolve: {
    alias: {
      '@repo/llm-core': path.resolve(root, 'packages/llm-core/src/index.ts'),
      '@linkedinpost/researcher': path.resolve(root, 'packages/researcher/src/index.ts'),
      '@': path.resolve(root, 'frontend/src'),
    },
  },
  test: {
    environment: 'node',
    include: [
      '{frontend/src,worker/src,generation-worker/src,packages/*/src}/**/*.test.ts',
      'tests/**/*.test.ts',
      // main's channel-mock integration test (starts scripts/mock-channels.mjs on a random port)
      'worker/src/**/*.test.mjs',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/python/**'],
  },
})
