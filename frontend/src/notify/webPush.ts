import type { PushSubscriptionJSON } from '@tabs-meds/shared'
import { deviceTimeZone, nowForEvent } from '../clock'
import { getSetting, setSetting } from '../data/settings'
import { getVapidKey, registerDevice } from '../sync/api'
import { enqueue, flushOutbox, startOutboxTriggers } from '../sync/outbox'
import type { Notifier, ReminderState } from './notifier'

// Reminders while the app is closed, by web push (DESIGN.md 4 and 6.9). The server knows only the
// phone's push subscription, its time zone and its TimeRule[] (no med names); every change goes
// through the outbox, which sends it when it can. Failures are logged by kind only: never
// endpoints, keys, tokens, ids or med names. No user-visible strings here (I1 owns them).

/** How long enable() waits for the service worker before giving up. */
const READY_TIMEOUT_MS = 10_000

/**
 * Safari on an iPhone, iPad or iPod, in a browser tab rather than the app added to the Home
 * Screen: push works there only once installed (R96). An iPad may say it is a Mac (iPadOS):
 * MacIntel with a touch screen gives it away.
 */
export function isIosBrowserTab(): boolean {
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!ios) return false
  const standalone =
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return !standalone
}

/** Whether this browser can do web push at all. */
const supportsPush = () => 'PushManager' in window && typeof Notification !== 'undefined'

/** R97: needsInstall, unsupported, denied, then on only with a stored device and a live subscription. */
async function state(): Promise<ReminderState> {
  try {
    if (isIosBrowserTab()) return 'needsInstall'
    if (!supportsPush()) return 'unsupported'
    if (Notification.permission === 'denied') return 'denied'
    if ((await getSetting('device')) === null) return 'off'
    // getRegistration, never `ready`: `ready` does not settle while no worker is registered.
    const registration = await navigator.serviceWorker?.getRegistration()
    return (await registration?.pushManager.getSubscription()) ? 'on' : 'off'
  } catch (error) {
    logFailure('state', errorName(error))
    return 'off'
  }
}

/**
 * R98: asks for permission, subscribes with the server's key, registers the phone (or, when it is
 * registered already, sends the new subscription) and queues the rules. Call it straight from a
 * click: the permission prompt is the first thing it does, with nothing awaited before it.
 */
async function enable(): Promise<ReminderState> {
  if (isIosBrowserTab()) return 'needsInstall'
  if (!supportsPush()) return 'unsupported'
  try {
    // Safari drops the user gesture at the first await, so this call comes first. Old Safari
    // answers through a callback and returns undefined: that reads as no answer ('off').
    const asked: Promise<NotificationPermission | undefined> = Promise.resolve(Notification.requestPermission())
    const permission = await asked
    if (permission === 'denied') return 'denied'
    if (permission !== 'granted') return 'off' // the prompt was dismissed

    const registration = await workerReady()
    if (registration === null) {
      logFailure('serviceWorker', 'none')
      return 'off'
    }
    const vapid = await getVapidKey()
    if (!vapid.ok) {
      logFailure('vapidKey', vapid.kind, vapid.status)
      return 'off'
    }

    let subscription: PushSubscription
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(vapid.data.key),
      })
    } catch (error) {
      logFailure('subscribe', errorName(error))
      return 'off'
    }

    if ((await getSetting('device')) !== null) {
      await enqueue({ kind: 'putSubscription' }, nowForEvent())
      await enqueue({ kind: 'putRules' }, nowForEvent())
    } else {
      const json = subscriptionJson(subscription)
      const registered = json === null ? null : await registerDevice({ subscription: json, timeZone: deviceTimeZone() })
      if (registered === null || !registered.ok) {
        logFailure('register', registered === null ? 'noKeys' : registered.kind, registered?.status)
        await unsubscribe(subscription)
        return 'off'
      }
      const { deviceId, token } = registered.data
      await setSetting('device', { deviceId, token, vapidKey: vapid.data.key })
      await enqueue({ kind: 'putRules' }, nowForEvent())
    }

    // Send what was queued now; whatever is left goes later and does not change the answer.
    try {
      await flushOutbox(nowForEvent())
    } catch (error) {
      logFailure('flush', errorName(error))
    }
    return await state()
  } catch (error) {
    logFailure('enable', errorName(error))
    return 'off'
  }
}

/** The web push notifier: schedule and snooze changes go to the server through the outbox. */
export const webPushNotifier: Notifier = {
  state,
  enable,
  syncSchedule: () => enqueue({ kind: 'putRules' }, nowForEvent()),
  snooze: (s) => enqueue({ kind: 'createSnooze', snoozeId: s.id, fireAt: s.fireAt }, nowForEvent()),
  cancelSnooze: (id) => enqueue({ kind: 'deleteSnooze', snoozeId: id }, nowForEvent()),
}

/**
 * Dose times follow the phone's current zone, so the server's rules must too: when the zone is
 * not the one last seen, store it and send the rules again (a no-op without a device).
 */
export async function checkTimeZone(): Promise<void> {
  const timeZone = deviceTimeZone()
  if ((await getSetting('lastTimeZone')) === timeZone) return
  await setSetting('lastTimeZone', timeZone)
  await webPushNotifier.syncSchedule()
}

/**
 * What main.tsx starts once the app is up with the web push notifier: the outbox triggers, and a
 * time zone check now and whenever the page is visible again. Nothing is awaited by the caller;
 * failures are logged by kind. Returns a function that stops it all (for tests).
 */
export function startReminderSync(): () => void {
  const check = () => {
    checkTimeZone().catch((error: unknown) => logFailure('timeZone', errorName(error)))
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') check()
  }
  const stopTriggers = startOutboxTriggers()
  document.addEventListener('visibilitychange', onVisibilityChange)
  check()
  return () => {
    stopTriggers()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

/** The service worker's registration once it is active, or null when none comes within READY_TIMEOUT_MS. */
async function workerReady(): Promise<ServiceWorkerRegistration | null> {
  const container = navigator.serviceWorker
  if (container === undefined) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), READY_TIMEOUT_MS)
  })
  try {
    return await Promise.race([container.ready, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** A base64url string (the server's VAPID key) as the bytes applicationServerKey takes. */
function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

/** The subscription as the server takes it, or null when a part is missing. */
function subscriptionJson(subscription: PushSubscription): PushSubscriptionJSON | null {
  const json = subscription.toJSON()
  const endpoint = json.endpoint
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!endpoint || !p256dh || !auth) return null
  return { endpoint, keys: { p256dh, auth } }
}

/** Best effort: a subscription the server never heard of is dropped again. */
async function unsubscribe(subscription: PushSubscription): Promise<void> {
  try {
    await subscription.unsubscribe()
  } catch (error) {
    logFailure('unsubscribe', errorName(error))
  }
}

const errorName = (error: unknown): string => (error instanceof Error || error instanceof DOMException ? error.name : typeof error)

/** Logs a failed step by kinds (and status) only. */
function logFailure(step: string, kind: string, status?: number): void {
  console.warn('Web push:', step, kind, ...(status === undefined ? [] : [status]))
}
