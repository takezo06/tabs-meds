import { describe, expect, it } from 'vitest'
import { checkApiBase } from './apiBaseGuard'

describe('checkApiBase', () => {
  it.each([
    ['production build, unset', 'production', 'build', undefined],
    ['production build, empty', 'production', 'build', '  '],
    ['production build, localhost', 'production', 'build', 'http://localhost:8787'],
    ['production build, not https', 'production', 'build', 'http://tabs-meds-api.x.workers.dev'],
    ['production build, not a URL', 'production', 'build', 'tabs-meds-api'],
  ])('%s → error', (_label, mode, command, value) => {
    expect(checkApiBase(mode, command as 'build', value)).toMatch(/VITE_API_BASE/)
  })

  it.each([
    ['production build, https', 'production', 'build', 'https://tabs-meds-api.x.workers.dev'],
    ['dev server, unset', 'development', 'serve', undefined],
    ['e2e build, unset', 'e2e', 'build', undefined],
    ['e2e build, localhost', 'e2e', 'build', 'http://localhost:8787'],
  ])('%s → ok', (_label, mode, command, value) => {
    expect(checkApiBase(mode, command as 'build', value)).toBeNull()
  })
})
