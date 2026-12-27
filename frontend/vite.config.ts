/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { checkApiBase } from './src/build/apiBaseGuard.ts'

// Theme color is the brand primary (BRAND.md). The icons in public/ are the brand kit's app icon.
export default defineConfig(({ mode, command }) => {
  // The production build must know the Worker's address (.env.production, or VITE_API_BASE=… on
  // the command line); without it reminders silently read as unsupported. Fail the build instead.
  // Env files are read from this file's directory, whatever directory vite was started from.
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  const apiBaseError = checkApiBase(mode, command, env.VITE_API_BASE)
  if (apiBaseError) throw new Error(apiBaseError)

  return {
    plugins: [
      react(),
      VitePWA({
        // Our own service worker (src/sw.ts): reminders from push, offline app shell.
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        includeAssets: ['apple-touch-icon.png'],
        manifest: {
          name: 'Tabs Meds',
          short_name: 'Tabs',
          description: 'Took it? Tabs knows.',
          theme_color: '#0E6E8C',
          background_color: '#0E6E8C',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          icons: [
            { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
            { src: 'icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
          ],
        },
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,svg,woff2}'],
          // A classic script: every browser runs it, and the plugin's ES build warns under Vite 8.
          rollupFormat: 'iife',
        },
      }),
    ],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  }
})
