import { expect, type BrowserContext, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { seed } from './helpers'

// The push side of the e2e specs (Tasks I1 and P2): the test-only API base (R94), a stand-in for
// the browser's push service (headless Chromium has none) and an API that answers for the server.

/** One request to the API, as `answer` sees it. */
export interface ApiCall {
  method: string
  /** The URL's path, e.g. /v1/devices/device-1/rules. */
  path: string
  /** The request body as sent (JSON text), or null. */
  body: string | null
}

export interface WebPushOptions {
  permission?: 'granted' | 'denied'
  /**
   * Answers a request in place of the default server: a status (and JSON body), 'offline' for a
   * network failure (not counted as answered), or undefined for the default answer.
   */
  answer?: (call: ApiCall) => { status: number; json?: unknown } | 'offline' | undefined
}

/** The server's VAPID public key: any 65 bytes starting with 4 (an uncompressed P-256 point), base64url. */
const VAPID_KEY = Buffer.from([4, ...Array.from({ length: 64 }, (_, i) => i + 1)]).toString('base64url')

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
}

/**
 * Web push for this page: the API base points at api.test, which this spec answers; the push
 * service is a stand-in whose subscription lives for the tab (sessionStorage), and with
 * `permission: 'denied'` the browser says notifications are blocked. Returns the requests the API
 * answered, as "METHOD /path", in order.
 */
export async function useWebPush(
  page: Page,
  context: BrowserContext,
  { permission = 'granted', answer }: WebPushOptions = {},
): Promise<string[]> {
  const calls: string[] = []
  if (permission === 'granted') await context.grantPermissions(['notifications'])
  await page.addInitScript(
    ({ permission }) => {
      localStorage.setItem('tabs-e2e-api-base', 'http://api.test')
      // Headless Chromium's shell reads Notification.permission as 'denied' whatever was granted,
      // while requestPermission() answers as granted. Here it reads what the browser last answered,
      // as a real browser's does ('default' until it is asked), or 'denied' when blocked.
      const ANSWER = 'e2e-notification-permission'
      const ask = Notification.requestPermission.bind(Notification)
      Object.defineProperty(Notification, 'permission', {
        get: () => (permission === 'denied' ? 'denied' : (sessionStorage.getItem(ANSWER) ?? 'default')),
      })
      Notification.requestPermission = async () => {
        if (permission === 'denied') return 'denied'
        const answer = await ask()
        sessionStorage.setItem(ANSWER, answer)
        return answer
      }
      const KEY = 'e2e-push-subscription'
      const subscription = () => ({
        endpoint: 'https://push.test/subscription',
        options: { applicationServerKey: null },
        toJSON: () => ({ endpoint: 'https://push.test/subscription', keys: { p256dh: 'p256dh-key', auth: 'auth-key' } }),
        unsubscribe: async () => {
          sessionStorage.removeItem(KEY)
          return true
        },
      })
      PushManager.prototype.subscribe = async function () {
        sessionStorage.setItem(KEY, '1')
        return subscription() as unknown as PushSubscription
      }
      PushManager.prototype.getSubscription = async function () {
        return (sessionStorage.getItem(KEY) ? subscription() : null) as unknown as PushSubscription | null
      }
    },
    { permission },
  )
  await page.route('http://api.test/v1/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const own = answer?.({ method: request.method(), path, body: request.postData() })
    if (own === 'offline') return route.abort('internetdisconnected')
    calls.push(`${request.method()} ${path}`)
    if (own !== undefined) return route.fulfill({ status: own.status, headers: CORS, ...(own.json === undefined ? {} : { json: own.json }) })
    if (path === '/v1/vapid-public-key') return route.fulfill({ status: 200, headers: CORS, json: { key: VAPID_KEY } })
    if (path === '/v1/devices') return route.fulfill({ status: 201, headers: CORS, json: { deviceId: 'device-1', token: 'token-1' } })
    if (path.endsWith('/rules')) return route.fulfill({ status: 200, headers: CORS, json: { nextFireAt: null } })
    return route.fulfill({ status: 204, headers: CORS })
  })
  return calls
}

/**
 * Gives the phone its network back: requests go through again and the page hears `online`, once,
 * as a phone's does, whatever the machine running the tests. Chromium takes the online state from
 * the machine, and setOffline(false) only lifts Playwright's emulation: on a machine with no
 * network (a sandbox, a container without one) the page stays offline and never hears `online`.
 * So the page's online state is also set by CDP, on a session left open (closing it lifts the
 * override). A throughput other than -1 is what makes it an override: all defaults would clear it.
 */
export async function backOnline(page: Page, context: BrowserContext): Promise<void> {
  await context.setOffline(false)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.overrideNetworkState', { offline: false, latency: 0, downloadThroughput: 1e9, uploadThroughput: 1e9 })
}

/** Adds Metformin through the first run, daily at 10:00 AM, with no look. */
export async function addFirstMed(page: Page) {
  const m = copy.meds
  await seed(page, {}) // the account offer counts as shown: account.spec.ts is about that
  await page.getByRole('button', { name: copy.today.addFirst }).click()
  await page.getByRole('textbox', { name: m.name }).fill('Metformin')
  await page.getByRole('button', { name: m.next }).click()
  await expect(page.getByRole('heading', { level: 1, name: m.whenTitle })).toBeVisible()
  await page.getByRole('button', { name: m.next }).click()
  await expect(page.getByRole('heading', { level: 1, name: m.lookTitle })).toBeVisible()
  await page.getByRole('button', { name: m.skip }).click()
}
