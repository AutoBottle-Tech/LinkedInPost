import { execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * GitHub Pages has no server fallback for client-side routes.
 * - `404.html` = SPA shell for unknown paths (still returns 404 status for arbitrary URLs).
 * - `topics/index.html`, `settings/index.html`, … = same shell with **200** for those paths
 *   (avoids noisy 404 in DevTools on refresh / direct open of workspace routes).
 */
function spaGithubPages404(): Plugin {
  let outDir = 'dist'
  // Keep in sync with WORKSPACE_PATHS in src/features/topic-navigation/utils/workspaceRoutes.ts
  const workspaceSpaDirs = ['topics', 'settings', 'rules', 'campaign', 'usage', 'connections'] as const
  return {
    name: 'spa-github-pages-404',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const indexHtml = path.resolve(process.cwd(), outDir, 'index.html')
      const notFoundHtml = path.resolve(process.cwd(), outDir, '404.html')
      if (!fs.existsSync(indexHtml)) {
        return
      }
      fs.copyFileSync(indexHtml, notFoundHtml)
      for (const dir of workspaceSpaDirs) {
        const dirPath = path.resolve(process.cwd(), outDir, dir)
        fs.mkdirSync(dirPath, { recursive: true })
        fs.copyFileSync(indexHtml, path.join(dirPath, 'index.html'))
      }
    },
  }
}

function gitShortSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

/** Shown in the workspace sidebar; set from CI (GitHub Actions) or local git. */
function appBuildLabel(): string {
  const rawSha = (process.env.VITE_GIT_COMMIT_SHA || process.env.GITHUB_SHA || '').trim()
  const sha = rawSha ? rawSha.slice(0, 7) : gitShortSha()
  const run = (process.env.VITE_CI_RUN_NUMBER || process.env.GITHUB_RUN_NUMBER || '').trim()
  const parts: string[] = []
  if (sha) parts.push(sha)
  if (run) parts.push(`#${run}`)
  return parts.join(' · ') || 'local'
}

/**
 * Vite pre-bundles dependencies into a shared `node_modules/.vite` cache. Two dev servers running at once (a
 * developer's `npm run dev` plus `npm run e2e`, or two e2e runs) rewrite each other's cache, and the loser serves
 * "504 Outdated Optimize Dep" for lazily imported chunks, so pages hang on their loading state and tests time out
 * intermittently. Servers started on an explicit `--port` (the e2e runners; a developer's default :5174 server is
 * unaffected) therefore get a private cache; `VITE_CACHE_DIR` overrides it.
 */
function devCacheDir(): string | undefined {
  if (process.env.VITE_CACHE_DIR) return path.resolve(process.env.VITE_CACHE_DIR)
  const i = process.argv.indexOf('--port')
  const port = i >= 0 ? process.argv[i + 1] : ''
  return port && /^\d+$/.test(port) ? path.join(os.tmpdir(), 'linkedinpost-vite-cache', port) : undefined
}

// https://vite.dev/config/
export default defineConfig({
  cacheDir: devCacheDir(),
  define: {
    __APP_BUILD_LABEL__: JSON.stringify(appBuildLabel()),
  },
  plugins: [react(), tailwindcss(), spaGithubPages404()],
  server: {
    port: 5174,
    /** Fail fast so the URL always matches Google Cloud “Authorized JavaScript origins” (e.g. http://localhost:5174). */
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@repo/llm-core": path.resolve(__dirname, "../packages/llm-core/src"),
      // Source under ../packages/llm-core imports `zod`; Rolldown must resolve it via frontend deps.
      zod: path.resolve(__dirname, "./node_modules/zod"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        /** Stable vendor chunks: better long-term caching and a smaller app/dashboard chunk. */
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('@schedule-x') || id.includes('preact') || id.includes('temporal-polyfill')) return 'vendor-calendar'
          if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) return 'vendor-react'
          if (id.includes('react-router') || id.includes('@remix-run')) return 'vendor-router'
          if (id.includes('@base-ui') || id.includes('lucide-react')) return 'vendor-ui'
          if (id.includes('zod')) return 'vendor-zod'
          return undefined
        },
      },
    },
  },
  base: process.env.VITE_BASE_PATH || '/',
})
