import { describe, expect, it } from 'vitest'
import { checkApiBase } from './apiBaseGuard'

type Row = [label: string, mode: string, command: 'build' | 'serve', value: string | undefined]

// Each table pins one branch of the guard: the fragment says which message must come back, so a
// row can't pass because some other check happened to fire first.
describe('checkApiBase errors (production build)', () => {
  const rejected: [branch: string, fragment: RegExp, rows: Row[]][] = [
    [
      'not set',
      /is not set/,
      [
        ['unset', 'production', 'build', undefined],
        ['empty', 'production', 'build', ''],
        ['blank', 'production', 'build', '  '],
      ],
    ],
    [
      'not a URL',
      /is not a URL/,
      [
        ['a bare word', 'production', 'build', 'tabs-meds-api'],
        ['no scheme', 'production', 'build', 'tabs-meds-api.x.workers.dev'],
      ],
    ],
    [
      'not https',
      /must be an https:\/\/ URL/,
      [
        ['http', 'production', 'build', 'http://tabs-meds-api.x.workers.dev'],
        ['http localhost', 'production', 'build', 'http://localhost:8787'],
      ],
    ],
    [
      'loopback',
      /points at/,
      [
        ['localhost', 'production', 'build', 'https://localhost'],
        ['localhost with a trailing dot', 'production', 'build', 'https://localhost.'],
        ['a .localhost name', 'production', 'build', 'https://foo.localhost'],
        ['127.0.0.1', 'production', 'build', 'https://127.0.0.1'],
        ['another 127.x address', 'production', 'build', 'https://127.0.0.2'],
        ['127.0.0.1 written as a number', 'production', 'build', 'https://2130706433'],
        ['IPv6 loopback with a port', 'production', 'build', 'https://[::1]:8787'],
        ['0.0.0.0', 'production', 'build', 'https://0.0.0.0'],
      ],
    ],
    [
      'no dot in the host',
      /no dot/,
      [['a dotless host', 'production', 'build', 'https://tabs-meds-api']],
    ],
    [
      'more than the address',
      /no path, query or hash/,
      [
        ['a path', 'production', 'build', 'https://x.workers.dev/api'],
        ['a query', 'production', 'build', 'https://x.workers.dev/?a=1'],
        ['a bare ?', 'production', 'build', 'https://x.workers.dev/?'],
        ['a hash', 'production', 'build', 'https://x.workers.dev/#top'],
      ],
    ],
  ]

  describe.each(rejected)('%s', (_branch, fragment, rows) => {
    it.each(rows)('%s -> error', (_label, mode, command, value) => {
      const message = checkApiBase(mode, command, value)
      expect(message).toMatch(/VITE_API_BASE/)
      expect(message).toMatch(fragment)
    })
  })
})

describe('checkApiBase accepts', () => {
  const accepted: Row[] = [
    ['production build, https', 'production', 'build', 'https://tabs-meds-api.x.workers.dev'],
    ['production build, one trailing slash', 'production', 'build', 'https://tabs-meds-api.x.workers.dev/'],
    ['production build, padded with spaces', 'production', 'build', '  https://tabs-meds-api.x.workers.dev/  '],
    ['production build, custom domain with a port', 'production', 'build', 'https://api.example.com:8443'],
    ['dev server, unset', 'development', 'serve', undefined],
    ['dev server, localhost', 'development', 'serve', 'http://localhost:8787'],
    ['e2e build, unset', 'e2e', 'build', undefined],
    ['e2e build, localhost', 'e2e', 'build', 'http://localhost:8787'],
    ['production mode but a dev server', 'production', 'serve', undefined],
  ]

  it.each(accepted)('%s -> ok', (_label, mode, command, value) => {
    expect(checkApiBase(mode, command, value)).toBeNull()
  })
})
