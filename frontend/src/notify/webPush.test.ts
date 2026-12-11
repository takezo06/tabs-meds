import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { logDose } from '../data/logs'
import { getSetting, setSetting } from '../data/settings'
import { snoozeDose } from '../data/snoozes'
import { db } from '../db/db'
import type { FetchFn } from '../sync/api'
import { flushOutbox } from '../sync/outbox'
import { makeMed, makeSnooze, resetDb } from '../test/db'
import { checkTimeZone, isIosBrowserTab, startReminderSync, webPushNotifier } from './webPush'

const BASE = 'https://api.test'
const dev = { deviceId: 'd6f1c0de-0000-4000-8000-000000000001', token: 'tok_SECRET-123', vapidKey: 'vapid' }
const REGISTERED = { deviceId: 'd6f1c0de-0000-4000-8000-000000000002', token: 'tok_NEW-SECRET-456' }

/** A key whose base64url form has '-' or '_' and needs padding back: the conversion is tested, not assumed. */
const VAPID_BYTES = Uint8Array.from([4, 0xfb, 0xff, 0xbf, 1, 2, 3, 0xfe])
const VAPID_KEY = btoa(String.fromCharCode(...VAPID_BYTES)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const subscriptionJson = { endpoint: 'https://push.example/abc', expirationTime: null, keys: { p256dh: 'p256', auth: 'auth' } }

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

interface FakeSubscription {
  toJSON: () => typeof subscriptionJson
  unsubscribe: Mock<() => Promise<boolean>>
}

interface FakeBrowser {
  /** Notification.permission now. */
  permission: NotificationPermission
  /** What the permission prompt answers. */
  answer: NotificationPermission
  subscription: FakeSubscription | null
  subscribeError: Error | null
  requestPermission: Mock<() => Promise<NotificationPermission>>
  subscribe: Mock<(options: PushSubscriptionOptionsInit) => Promise<FakeSubscription>>
  unsubscribe: Mock<() => Promise<boolean>>
}

/**
 * A browser with Notification, PushManager and a service worker container. `worker: false`: no
 * worker is registered, so `ready` never settles and getRegistration finds none.
 */
function fakeBrowser({ worker = true }: { worker?: boolean } = {}): FakeBrowser {
  const browser: FakeBrowser = {
    permission: 'default',
    answer: 'granted',
    subscription: null,
    subscribeError: null,
    requestPermission: vi.fn(async () => {
      browser.permission = browser.answer
      return browser.answer
    }),
    subscribe: vi.fn(async () => {
      if (browser.subscribeError !== null) throw browser.subscribeError
      browser.subscription = { toJSON: () => subscriptionJson, unsubscribe: browser.unsubscribe }
      return browser.subscription
    }),
    unsubscribe: vi.fn(async () => {
      browser.subscription = null
      return true
    }),
  }
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {
    get permission() {
      return browser.permission
    },
    requestPermission: browser.requestPermission,
  })
  const registration = { pushManager: { getSubscription: async () => browser.subscription, subscribe: browser.subscribe } }
  const container = worker
    ? { ready: Promise.resolve(registration), getRegistration: async () => registration }
    : { ready: new Promise<never>(() => {}), getRegistration: async () => undefined }
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container })
  return browser
}

interface Call {
  method: string
  path: string
  authorization: string | null
  body: unknown
}

type Route = 'vapid' | 'register' | 'rules' | 'subscription' | 'snoozes'

/**
 * Stubs the global fetch with a recording backend. Each route answers as the real one does on
 * success, unless `answers` gives it a status (or 'throw': offline).
 */
function server(answers: Partial<Record<Route, number | 'throw'>> = {}): Call[] {
  const calls: Call[] = []
  const f: FetchFn = async (input, init) => {
    const path = input.slice(BASE.length)
    calls.push({
      method: init.method ?? 'GET',
      path,
      authorization: new Headers(init.headers).get('Authorization'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    const route: Route =
      path === '/v1/vapid-public-key'
        ? 'vapid'
        : path === '/v1/devices'
          ? 'register'
          : path.endsWith('/rules')
            ? 'rules'
            : path.endsWith('/subscription')
              ? 'subscription'
              : 'snoozes'
    const answer = answers[route]
    if (answer === 'throw') throw new TypeError('Failed to fetch')
    if (answer !== undefined) return new Response(null, { status: answer })
    switch (route) {
      case 'vapid':
        return Response.json({ key: VAPID_KEY })
      case 'register':
        return Response.json(REGISTERED, { status: 201 })
      case 'rules':
        return Response.json({ nextFireAt: null })
      default:
        return new Response(null, { status: 204 })
    }
  }
  vi.stubGlobal('fetch', f)
  return calls
}

const outbox = () => db.outbox.orderBy('id').toArray()
const kinds = async () => (await outbox()).map((item) => item.kind)

/** A phone whose matchMedia says whether the app runs installed (standalone). */
function displayMode(standalone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: standalone && query === '(display-mode: standalone)', media: query }))
}

let logs: ReturnType<typeof vi.spyOn>[] = []
const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls))

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('VITE_API_BASE', BASE)
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  Reflect.deleteProperty(navigator, 'standalone')
  Reflect.deleteProperty(navigator, 'maxTouchPoints')
  // Nothing here may log an endpoint, a token, an id or a key.
  for (const secret of [dev.token, dev.deviceId, REGISTERED.token, REGISTERED.deviceId, 'api.test', 'push.example', VAPID_KEY]) {
    expect(logged()).not.toContain(secret)
  }
})

describe('isIosBrowserTab (R96)', () => {
  it('is an iPhone Safari tab, not the installed app', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    displayMode(false)
    expect(isIosBrowserTab()).toBe(true)
    displayMode(true)
    expect(isIosBrowserTab()).toBe(false)
  })

  it('an iPhone app opened from the Home Screen (navigator.standalone) is not a tab', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })
    expect(isIosBrowserTab()).toBe(false)
  })

  it('works without matchMedia', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    expect(isIosBrowserTab()).toBe(true)
  })

  it('finds an iPad that says it is a Mac (iPadOS): MacIntel with touch', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPAD_AS_MAC)
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    // jsdom has no maxTouchPoints of its own.
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 })
    expect(isIosBrowserTab()).toBe(true)
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 }) // a real Mac
    expect(isIosBrowserTab()).toBe(false)
  })

  it('is not an Android phone', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID_CHROME)
    expect(isIosBrowserTab()).toBe(false)
  })
})

describe('state (R97)', () => {
  it('an iPhone Safari tab needs installing first', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    expect(await webPushNotifier.state()).toBe('needsInstall')
  })

  it('a browser without PushManager is unsupported', async () => {
    expect(await webPushNotifier.state()).toBe('unsupported')
  })

  it('a blocked permission is denied, even with a device and a subscription', async () => {
    const browser = fakeBrowser()
    await setSetting('device', dev)
    browser.subscription = { toJSON: () => subscriptionJson, unsubscribe: browser.unsubscribe }
    browser.permission = 'denied'
    expect(await webPushNotifier.state()).toBe('denied')
  })

  it('a stored device and a live subscription is on', async () => {
    const browser = fakeBrowser()
    browser.permission = 'granted'
    await setSetting('device', dev)
    browser.subscription = { toJSON: () => subscriptionJson, unsubscribe: browser.unsubscribe }
    expect(await webPushNotifier.state()).toBe('on')
  })

  it('a device without a subscription, or a subscription without a device, is off', async () => {
    const browser = fakeBrowser()
    browser.permission = 'granted'
    await setSetting('device', dev)
    expect(await webPushNotifier.state()).toBe('off')

    await setSetting('device', null)
    browser.subscription = { toJSON: () => subscriptionJson, unsubscribe: browser.unsubscribe }
    expect(await webPushNotifier.state()).toBe('off')
  })

  it('no service worker is off, without waiting for one (ready never settles)', async () => {
    fakeBrowser({ worker: false })
    await setSetting('device', dev)
    expect(await webPushNotifier.state()).toBe('off')
  })

  it('an error is off, logged by its kind only', async () => {
    fakeBrowser()
    await setSetting('device', dev)
    const failure = Object.assign(new Error(`broken ${subscriptionJson.endpoint}`), { name: 'InvalidStateError' })
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: () => Promise.reject(failure) },
    })
    expect(await webPushNotifier.state()).toBe('off')
    expect(logged()).toContain('InvalidStateError')
  })
})

describe('enable (R98)', () => {
  it('asks for permission first, before anything is awaited (Safari drops the gesture otherwise)', async () => {
    const browser = fakeBrowser()
    const calls = server()
    const answer = webPushNotifier.enable()
    expect(browser.requestPermission).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(0)
    await answer
  })

  it('happy path: subscribes with the server key, registers, stores the device and sends the rules', async () => {
    expect(VAPID_KEY).toMatch(/[-_]/)
    const browser = fakeBrowser()
    const calls = server()
    await db.meds.add(makeMed())

    expect(await webPushNotifier.enable()).toBe('on')

    expect(browser.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: VAPID_BYTES })
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['GET', '/v1/vapid-public-key'],
      ['POST', '/v1/devices'],
      ['PUT', `/v1/devices/${REGISTERED.deviceId}/rules`],
    ])
    expect(calls[1].body).toEqual({ subscription: { endpoint: subscriptionJson.endpoint, keys: subscriptionJson.keys }, timeZone: 'Asia/Manila' })
    expect(calls[2].authorization).toBe(`Bearer ${REGISTERED.token}`)
    expect(calls[2].body).toMatchObject({ timeZone: 'Asia/Manila', rules: [{ kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }] })
    expect(await getSetting('device')).toEqual({ ...REGISTERED, vapidKey: VAPID_KEY })
    expect(await outbox()).toEqual([])
  })

  it('queues putRules: when the rules do not go through yet, reminders are still on and the rules wait', async () => {
    fakeBrowser()
    server({ rules: 503 })
    expect(await webPushNotifier.enable()).toBe('on')
    expect(await kinds()).toEqual(['putRules'])
  })

  it('on an iPhone Safari tab, says needsInstall without asking', async () => {
    const browser = fakeBrowser()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    const calls = server()
    expect(await webPushNotifier.enable()).toBe('needsInstall')
    expect(browser.requestPermission).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  it('without PushManager, says unsupported without asking', async () => {
    const calls = server()
    expect(await webPushNotifier.enable()).toBe('unsupported')
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['denied', 'denied'],
    ['default', 'off'], // the prompt was dismissed
  ] as const)('a prompt answered %s gives %s, and nothing is sent or stored', async (answer, expected) => {
    const browser = fakeBrowser()
    browser.answer = answer
    const calls = server()
    expect(await webPushNotifier.enable()).toBe(expected)
    expect(calls).toHaveLength(0)
    expect(browser.subscribe).not.toHaveBeenCalled()
    expect(await getSetting('device')).toBeNull()
  })

  it('no service worker within 10 s is off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fakeBrowser({ worker: false })
    const calls = server()
    let answer: string | undefined
    void webPushNotifier.enable().then((state) => (answer = state))
    await vi.advanceTimersByTimeAsync(9_999)
    expect(answer).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(answer).toBe('off')
    expect(calls).toHaveLength(0)
  })

  it('offline: off, nothing subscribed or stored', async () => {
    const browser = fakeBrowser()
    server({ vapid: 'throw' })
    expect(await webPushNotifier.enable()).toBe('off')
    expect(browser.subscribe).not.toHaveBeenCalled()
    expect(await getSetting('device')).toBeNull()
    expect(await outbox()).toEqual([])
  })

  it('a server error for the key is off', async () => {
    fakeBrowser()
    server({ vapid: 503 })
    expect(await webPushNotifier.enable()).toBe('off')
    expect(await getSetting('device')).toBeNull()
  })

  it('a subscribe that throws is off, and the phone is not registered', async () => {
    const browser = fakeBrowser()
    browser.subscribeError = new DOMException('push service down', 'AbortError')
    const calls = server()
    expect(await webPushNotifier.enable()).toBe('off')
    expect(calls.map((call) => call.path)).toEqual(['/v1/vapid-public-key'])
    expect(await getSetting('device')).toBeNull()
    expect(logged()).toContain('AbortError')
  })

  it.each([500, 429, 'throw'] as const)('a registration that fails (%s) unsubscribes, stores nothing and is off', async (answer) => {
    const browser = fakeBrowser()
    server({ register: answer })
    expect(await webPushNotifier.enable()).toBe('off')
    expect(browser.unsubscribe).toHaveBeenCalledTimes(1)
    expect(browser.subscription).toBeNull()
    expect(await getSetting('device')).toBeNull()
    expect(await outbox()).toEqual([])
  })

  it('re-enabling with a stored device sends the subscription and rules, and never registers again', async () => {
    fakeBrowser()
    await setSetting('device', dev)
    const calls = server()
    expect(await webPushNotifier.enable()).toBe('on')
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['GET', '/v1/vapid-public-key'],
      ['PUT', `/v1/devices/${dev.deviceId}/subscription`],
      ['PUT', `/v1/devices/${dev.deviceId}/rules`],
    ])
    expect(calls[1]).toMatchObject({
      authorization: `Bearer ${dev.token}`,
      body: { subscription: { endpoint: subscriptionJson.endpoint, keys: subscriptionJson.keys } },
    })
    expect(await getSetting('device')).toEqual(dev)
  })
})

describe('schedule and snooze changes', () => {
  it('syncSchedule, snooze and cancelSnooze queue putRules, createSnooze and deleteSnooze', async () => {
    await setSetting('device', dev)
    const snooze = makeSnooze({ fireAt: Date.now() + 600_000 })
    await webPushNotifier.syncSchedule()
    await webPushNotifier.snooze(snooze)
    await webPushNotifier.cancelSnooze('another-snooze')
    expect(await outbox()).toMatchObject([
      { kind: 'putRules' },
      { kind: 'createSnooze', snoozeId: snooze.id, fireAt: snooze.fireAt, attempts: 0 },
      { kind: 'deleteSnooze', snoozeId: 'another-snooze' },
    ])
  })

  it('queues nothing while reminders are off (no device)', async () => {
    await webPushNotifier.syncSchedule()
    await webPushNotifier.snooze(makeSnooze())
    await webPushNotifier.cancelSnooze('s')
    expect(await outbox()).toEqual([])
  })

  it('snoozing a dose queues createSnooze; logging it once that went out queues deleteSnooze', async () => {
    await setSetting('device', dev)
    const med = makeMed()
    await db.meds.add(med)
    const slotAt = Date.parse('2026-12-11T08:00:00+08:00')

    const snooze = await snoozeDose(med.id, slotAt, Date.now())
    await webPushNotifier.snooze(snooze)
    expect(await outbox()).toMatchObject([{ kind: 'createSnooze', snoozeId: snooze.id, fireAt: snooze.fireAt }])

    const calls = server()
    expect(await flushOutbox(Date.now())).toEqual({ sent: 1, left: 0 })
    expect(calls.map((call) => call.method)).toEqual(['POST'])

    const { cancelled } = await logDose(med.id, slotAt, 'taken', Date.now())
    for (const gone of cancelled) await webPushNotifier.cancelSnooze(gone.id)
    expect(await outbox()).toMatchObject([{ kind: 'deleteSnooze', snoozeId: snooze.id }])
  })

  it('logging a snoozed dose before its createSnooze went out just drops the create', async () => {
    await setSetting('device', dev)
    const med = makeMed()
    await db.meds.add(med)
    const slotAt = Date.parse('2026-12-11T08:00:00+08:00')
    await webPushNotifier.snooze(await snoozeDose(med.id, slotAt, Date.now()))
    const { cancelled } = await logDose(med.id, slotAt, 'taken', Date.now())
    for (const gone of cancelled) await webPushNotifier.cancelSnooze(gone.id)
    expect(await outbox()).toEqual([])
  })
})

describe('time zone changes', () => {
  it('a first start stores the zone and queues putRules', async () => {
    await setSetting('device', dev)
    await checkTimeZone()
    expect(await getSetting('lastTimeZone')).toBe('Asia/Manila')
    expect(await kinds()).toEqual(['putRules'])
  })

  it('a change of zone stores the new one and queues putRules', async () => {
    await setSetting('device', dev)
    await setSetting('lastTimeZone', 'Asia/Tokyo')
    await checkTimeZone()
    expect(await getSetting('lastTimeZone')).toBe('Asia/Manila')
    expect(await kinds()).toEqual(['putRules'])
  })

  it('the same zone queues nothing', async () => {
    await setSetting('device', dev)
    await setSetting('lastTimeZone', 'Asia/Manila')
    await checkTimeZone()
    expect(await outbox()).toEqual([])
  })

  it('without a device, the zone is stored and nothing is queued', async () => {
    await checkTimeZone()
    expect(await getSetting('lastTimeZone')).toBe('Asia/Manila')
    expect(await outbox()).toEqual([])
  })
})

describe('startReminderSync (main.tsx)', () => {
  it('starts the outbox triggers and checks the zone on start and whenever the page is visible again, until stopped', async () => {
    await setSetting('device', dev)
    await setSetting('lastTimeZone', 'Asia/Tokyo')
    const calls = server()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const rulesSent = () => calls.filter((call) => call.path.endsWith('/rules')).length

    const stop = startReminderSync()
    await vi.waitFor(() => expect(rulesSent()).toBe(1))
    await vi.waitFor(async () => expect(await outbox()).toEqual([]))
    expect(await getSetting('lastTimeZone')).toBe('Asia/Manila')

    // The phone travelled while the app was in the background.
    await setSetting('lastTimeZone', 'Asia/Tokyo')
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(rulesSent()).toBe(1)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(rulesSent()).toBe(2))
    await vi.waitFor(async () => expect(await outbox()).toEqual([]))

    stop()
    await setSetting('lastTimeZone', 'Asia/Tokyo')
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(rulesSent()).toBe(2)
    expect(await getSetting('lastTimeZone')).toBe('Asia/Tokyo')
  })
})

/** Lets pending work (timers, IndexedDB callbacks) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
