// A production build without the Worker's address ships a build whose reminders are silently
// "unsupported" (the app has no server to subscribe to). So the build fails instead.
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1'])

/**
 * Checks `VITE_API_BASE` for the build that ships to users (`vite build` in production mode).
 * Returns an error message, or `null` when fine. Other modes are not checked: the dev server and
 * the e2e build run without an API server on purpose.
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
  if (LOOPBACK_HOSTS.has(url.hostname)) {
    return `VITE_API_BASE points at ${url.hostname}, which is not reachable from users' phones. ${fix}`
  }
  return null
}
