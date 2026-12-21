import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version || '1.0.0'),
  },
  // DEV ONLY: never bundled into dist/ — production serves the same paths via
  // the reverse proxy on firewisp.de.
  server: {
    proxy: {
      '/api/block-height': {
        target: 'https://mempool.space',
        changeOrigin: true,
        rewrite: () => '/api/blocks/tip/height',
      },
      '/api/btc-price': {
        target: 'https://mempool.space',
        changeOrigin: true,
        rewrite: () => '/api/v1/prices',
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (/\/node_modules\/hls\.js\//.test(id)) return 'hls'
          if (/\/node_modules\/(qrcode|dijkstrajs|pngjs)\//.test(id)) return 'qrcode'
          if (/\/node_modules\/lucide-react\//.test(id)) return 'icons'
          if (/\/node_modules\/(nostr-tools|@noble\/|@scure\/)/.test(id)) return 'nostr'
          if (
            /\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|zustand)\//.test(
              id,
            )
          ) {
            return 'react'
          }
          return undefined
        },
      },
    },
  },
  test: {
    environment: 'node',
    // Bounded fix (owner-approved jsdom path): include .tsx component tests
    // (P4/P5 use @vitest-environment jsdom docblocks) alongside node-env .ts tests.
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
