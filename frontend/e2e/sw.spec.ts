import { expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { copy } from '../src/copy'
import type { Med, Snooze } from '../src/domain/types'
import { seed } from './helpers'

// The built service worker (src/sw.ts): it installs and controls the app, keeps the app working
// offline, and acts on a reminder's buttons. Pushes and clicks are dispatched as synthetic events
// inside the worker: there is no push service here. The worker reads the real clock, so this spec
// leaves the page's clock alone and seeds a dose due at the real minute.

const TZ = 'Asia/Manila' // playwright.config.ts

/** A med taken daily at the current minute in Manila, so its dose is Due now, whenever this runs. */
function dueNow(): { med: Med; slotAt: number; now: number } {
  const now = Date.now()
  const slotAt = Math.floor(now / 60_000) * 60_000
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(slotAt)
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(slotAt)
  const med: Med = {
    id: 'metformin',
    name: 'Metformin',
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: [time] }, startDate: date, from: 0 }],
    status: 'active',
    createdAt: 0,
  }
  return { med, slotAt, now }
}

/** Opens the app and waits until the service worker controls the page; returns the worker. */
async function openControlled(page: Page, context: BrowserContext): Promise<Worker> {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible() // R75
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toMatch(/\/sw\.js$/)
  const [worker] = context.serviceWorkers()
  return worker ?? context.waitForEvent('serviceworker')
}

/** Seeds one dose due now, with misses already reviewed so the app stays on Today. */
async function seedDueDose(page: Page): Promise<{ med: Med; slotAt: number }> {
  const { med, slotAt, now } = dueNow()
  await seed(page, { meds: [med], settings: { missedReviewedUntil: now } })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect(page.getByRole('progressbar', { name: copy.today.progress(0, 1) })).toBeVisible()
  return { med, slotAt }
}

/** Every row of one table of the app's database, read in the page. */
async function rows<T>(page: Page, store: 'doseLogs' | 'snoozes'): Promise<T[]> {
  return page.evaluate(
    (store) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open('tabs-meds')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const read = db.transaction(store).objectStore(store).getAll()
          read.onsuccess = () => {
            db.close()
            resolve(read.result as T[])
          }
          read.onerror = () => reject(read.error)
        }
      }),
    store,
  )
}

/**
 * Dispatches a synthetic notificationclick in the worker with `action` and the notification's data,
 * and waits for everything the worker handed to waitUntil. A synthetic event's own waitUntil throws
 * (only trusted events may extend), so this one collects the promises instead. Resolves to whether
 * the worker closed the notification.
 */
async function clickNotification(
  worker: Worker,
  action: string,
  data: { doses: { medId: string; slotAt: number }[]; url: string },
): Promise<boolean> {
  return worker.evaluate(
    async ({ action, data }) => {
      let closed = false
      const pending: Promise<unknown>[] = []
      const event = new Event('notificationclick')
      Object.defineProperties(event, {
        action: { value: action },
        notification: { value: { data, close: () => (closed = true) } },
        waitUntil: { value: (promise: Promise<unknown>) => pending.push(promise) },
      })
      self.dispatchEvent(event)
      await Promise.all(pending)
      return closed
    },
    { action, data },
  )
}

test('the built service worker installs and controls the app', async ({ page, context }) => {
  const worker = await openControlled(page, context)

  expect(worker.url()).toMatch(/\/sw\.js$/)
})

test('the app opens offline after one visit, on any screen', async ({ page, context }) => {
  await openControlled(page, context)

  await context.setOffline(true)
  try {
    await page.goto('/today')
    await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
    await page.goto('/meds')
    await expect(page.getByRole('heading', { level: 1, name: copy.meds.title })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: copy.meds.title })).toBeVisible()
  } finally {
    await context.setOffline(false)
  }
})

test("a reminder's Taken button logs the dose, and Today shows it", async ({ page, context }) => {
  const worker = await openControlled(page, context)
  const { med, slotAt } = await seedDueDose(page)
  const before = Date.now()

  const closed = await clickNotification(worker, 'taken', { doses: [{ medId: med.id, slotAt }], url: '/today' })

  expect(closed).toBe(true)
  const logs = await rows<{ medId: string; slotAt: number; action: string; at: number }>(page, 'doseLogs')
  expect(logs).toHaveLength(1)
  expect(logs[0]).toMatchObject({ medId: med.id, slotAt, action: 'taken' })
  expect(logs[0].at).toBeGreaterThanOrEqual(before)
  // The open app hears of the worker's write (Dexie tells every context of the database): no reload.
  await expect(page.getByRole('progressbar', { name: copy.today.progress(1, 1) })).toBeVisible()
})

test('a push shows the reminder built on the phone, and its Snooze button snoozes the dose', async ({ page, context }) => {
  const worker = await openControlled(page, context)
  const { med, slotAt } = await seedDueDose(page)

  // Headless Chromium refuses showNotification even with the permission granted, so the worker's
  // registration records what it is asked to show instead.
  const shown = await worker.evaluate(async () => {
    const calls: { title: string; options: unknown }[] = []
    const registration = (self as unknown as { registration: ServiceWorkerRegistration }).registration
    Object.defineProperty(registration, 'showNotification', {
      configurable: true,
      value: async (title: string, options: unknown) => {
        calls.push({ title, options })
      },
    })
    const pending: Promise<unknown>[] = []
    const event = new Event('push')
    Object.defineProperties(event, {
      data: { value: null }, // the server's ping carries nothing
      waitUntil: { value: (promise: Promise<unknown>) => pending.push(promise) },
    })
    try {
      self.dispatchEvent(event)
      await Promise.all(pending)
    } finally {
      delete (registration as { showNotification?: unknown }).showNotification
    }
    return calls
  })

  expect(shown).toStrictEqual([
    {
      title: copy.push.timeFor('Metformin', '1 tablet'),
      options: {
        body: '',
        tag: 'tabs-dose',
        renotify: true,
        icon: '/icon.svg',
        data: { doses: [{ medId: med.id, slotAt }], url: '/today' },
        actions: [
          { action: 'taken', title: copy.push.taken },
          { action: 'snooze', title: copy.push.snooze },
        ],
      },
    },
  ])

  const before = Date.now()
  const closed = await clickNotification(worker, 'snooze', { doses: [{ medId: med.id, slotAt }], url: '/today' })

  expect(closed).toBe(true)
  const snoozes = await rows<Snooze>(page, 'snoozes')
  expect(snoozes).toHaveLength(1)
  expect(snoozes[0]).toMatchObject({ medId: med.id, slotAt })
  expect(snoozes[0].fireAt).toBeGreaterThanOrEqual(before + 10 * 60_000)
  expect(await rows(page, 'doseLogs')).toStrictEqual([])
})
