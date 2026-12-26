import Dexie from 'dexie'
import { errorKind } from '@tabs-meds/shared'
import { nowForEvent } from '../clock'
import { getSetting, setSetting } from '../data/settings'
import { refreshLinks } from '../people/links'
import { syncNow } from '../sync/accountSync'
import { linkDevice, reportAlerts } from './alertState'
import { endSession } from './api'
import { accountsEnabled, getAccount, patchAccount } from './store'

// Keeps a signed-in device in step with the server: the open page and the service worker both run
// it. Each step stands alone, so one that fails never stops the next. Logs name the step and the
// error's kind only. No DOM APIs in runAccountTick: the service worker runs it.

/** The Web Lock every context's tick holds, so two of them never merge at the same time. */
const TICK_LOCK = 'tabs-meds-account'
const EVERY_MS = 60_000
const AFTER_CHANGE_MS = 2_000

let running: Promise<void> | null = null
let rerun: Promise<void> | null = null
let rerunNow = 0

/**
 * One round: end a session left over from an offline sign-out, sync, links, this device's push id,
 * and the alert report. Never rejects. A call made while one runs gets one more round after it
 * (calls made meanwhile share that one).
 */
export function runAccountTick(now: number): Promise<void> {
  if (!accountsEnabled()) return Promise.resolve()
  if (running === null) {
    running = alone(() => tickOnce(now)).finally(() => {
      running = null
    })
    return running
  }
  rerunNow = Math.max(rerunNow, now)
  rerun ??= running.then(() => {
    const next = rerunNow
    rerun = null
    rerunNow = 0
    return runAccountTick(next)
  })
  return rerun
}

async function alone(run: () => Promise<void>): Promise<void> {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks
  try {
    await (locks === undefined ? run() : locks.request(TICK_LOCK, run))
  } catch (error) {
    logFailure('lock', error)
  }
}

async function tickOnce(now: number): Promise<void> {
  await step('end session', endOldSession)
  if ((await step('account', getAccount)) === undefined) return
  const synced = await step('sync', () => syncNow(now))
  if (synced === 'none' || synced === 'signedOut') return
  await step('links', refreshLinks)
  await step('device', linkDevice)
  // A device that is behind would report doses as not logged that another one has logged.
  if (synced === 'ok') await step('alerts', () => reportAlerts(now))
}

/** Signed out while offline: the server still holds that session, and would go on alerting this phone. */
async function endOldSession(): Promise<void> {
  const token = await getSetting('sessionToEnd')
  if (token === null) return
  const result = await endSession(token)
  if (result.ok || result.kind === 'gone' || result.kind === 'rejected') await setSetting('sessionToEnd', null)
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run()
  } catch (error) {
    logFailure(name, error)
    return undefined
  }
}

function logFailure(name: string, error: unknown): void {
  console.error('Account tick:', name, 'failed:', errorKind(error))
}

/**
 * The page's triggers (main.tsx): at the start, when the browser comes online, when the page is
 * visible again, every minute while it is, and 2 s after a change to the meds, logs or snoozes (in
 * any tab). The tick's own writes to those tables cause one more round, which finds nothing to do.
 * Returns a function that stops it all.
 */
export function startAccountTick(): () => void {
  if (!accountsEnabled()) return () => {}
  let afterChange: ReturnType<typeof setTimeout> | undefined
  const run = () => void runAccountTick(nowForEvent())
  const runIfVisible = () => {
    if (document.visibilityState === 'visible') run()
  }
  const onChange = (parts: object) => {
    if (!Object.keys(parts).some((part) => /\/tabs-meds\/(?:meds|doseLogs|snoozes)\//.test(part))) return
    clearTimeout(afterChange)
    afterChange = setTimeout(run, AFTER_CHANGE_MS)
  }

  window.addEventListener('online', run)
  document.addEventListener('visibilitychange', runIfVisible)
  Dexie.on('storagemutated', onChange)
  const every = setInterval(runIfVisible, EVERY_MS)
  void step('state', leaveUpdateNeeded).then(run)

  return () => {
    clearTimeout(afterChange)
    clearInterval(every)
    window.removeEventListener('online', run)
    document.removeEventListener('visibilitychange', runIfVisible)
    Dexie.on.storagemutated.unsubscribe(onChange)
  }
}

/** This page may be the new version the piece was waiting for. If it is not, the next sync says so again. */
async function leaveUpdateNeeded(): Promise<void> {
  if ((await getAccount())?.state === 'updateNeeded') await patchAccount({ state: 'ok' })
}
