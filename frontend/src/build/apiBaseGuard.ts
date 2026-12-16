// A production build without the Worker's address ships a build whose reminders are silently
// "unsupported" (the app has no server to subscribe to). So the build fails instead.

/** The machine itself: `localhost` and `*.localhost`, the whole 127.0.0.0/8 range, 0.0.0.0, ::1. */
function isLoopback(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(host)
  )
}

/**
 * Checks `VITE_API_BASE` for the build that ships to users (`vite build` in production mode).
 * Returns an error message, or `null` when fine. Other modes are not checked: the dev server and
 * the e2e build run without an API server on purpose.
 *
 * Fine means what apiBase() (src/sync/api.ts) can use: the Worker's address alone over https, which
 * the app appends `/v1/...` to. Surrounding spaces and one trailing slash are tolerated (apiBase()
 * trims them).
 */
export function checkApiBase(
  mode: string,
  command: 'build' | 'serve',
  value: string | undefined,
): string | null {
  if (mode !== 'production' || command !== 'build') return null

  const fix =
    'Set it in frontend/.env.production, or run VITE_API_BASE=https://tabs-meds-api.<account>.workers.dev npm run build -w frontend.'
  const given = value?.trim()
  if (!given) return `VITE_API_BASE is not set for the production build, so reminders would be unavailable. ${fix}`

  let url: URL
  try {
    url = new URL(given)
  } catch {
    return `VITE_API_BASE is not a URL: "${given}". ${fix}`
  }
  if (url.protocol !== 'https:') {
    return `VITE_API_BASE must be an https:// URL (web push needs a secure origin), got "${given}". ${fix}`
  }

  // `localhost.` is the same host; the URL parser also writes 127.1 or 2130706433 as 127.0.0.1.
  const host = url.hostname.replace(/\.$/, '')
  if (isLoopback(host)) {
    return `VITE_API_BASE points at ${host}, which is this machine, not reachable from users' phones. ${fix}`
  }
  // A real public host has a dot (an IPv6 literal has none, and is no Worker address either).
  if (!host.includes('.')) {
    return `VITE_API_BASE host "${host}" has no dot, so it is not a public address. ${fix}`
  }
  // The app adds /v1/... itself: a path would 404. `?` and `#` can be empty in the parsed URL.
  if (url.pathname !== '/' || given.includes('?') || given.includes('#')) {
    return `VITE_API_BASE must be the Worker's address alone, with no path, query or hash, got "${given}". ${fix}`
  }
  return null
}
