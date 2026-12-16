import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations')
  return {
    plugins: [cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
      // APP_ORIGIN is pinned here: wrangler.toml holds the production origin and .dev.vars is optional, so the tests must not depend on either.
      miniflare: { bindings: { TEST_MIGRATIONS: migrations, VAPID_PRIVATE_KEY: 'set-per-test', APP_ORIGIN: 'http://localhost:5173' } },
    })],
    test: { setupFiles: ['./test/apply-migrations.ts'] },
  }
})
