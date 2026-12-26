import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const dir = fileURLToPath(new URL('.', import.meta.url))

const { version } = JSON.parse(
  readFileSync(path.resolve(dir, 'package.json'), 'utf8'),
) as { version: string }

/**
 * The commit this bundle was built from, so a support ticket can name exactly
 * what a customer is running. A build from a tarball or a shallow copy has no
 * .git, and a missing commit must never fail the build.
 */
function buildSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
  } catch {
    return 'unknown'
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(version),
    'import.meta.env.VITE_BUILD_SHA': JSON.stringify(buildSha()),
  },
  resolve: {
    alias: {
      '@': path.resolve(dir, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})
