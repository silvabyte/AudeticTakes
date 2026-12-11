import { readFileSync } from 'node:fs'

import { defineConfig } from 'vite'

import { foldkit } from '@foldkit/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string }

export default defineConfig({
  plugins: [tailwindcss(), foldkit()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  optimizeDeps: {
    entries: ['src/entry.ts'],
  },
})
