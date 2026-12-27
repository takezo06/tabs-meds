import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import { refreshLinks } from '../people/links'
import { syncNow } from '../sync/accountSync'
import { seedAccount } from '../test/account'
import { makeLog, makeMed, resetDb } from '../test/db'
import { linkDevice, reportAlerts } from './alertState'
import { endSession } from './api'
import { clearAccount, getAccount, patchAccount } from './store'
import { runAccountTick, startAccountTick } from './tick'

vi.mock('../sync/accountSync', () => ({ syncNow: vi.fn() }))
vi.mock('../people/links', () => ({ refreshLinks: vi.fn() }))
vi.mock('./alertState', () => ({ linkDevice: vi.fn(), reportAlerts: vi.fn() }))
vi.mock('./api', () => ({ endSession: vi.fn() }))

const steps = { syncNow: vi.mocked(syncNow), refreshLinks: vi.mocked(refreshLinks), linkDevice: vi.mocked(linkDevice), reportAlerts: vi.mocked(reportAlerts) }

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  steps.syncNow.mockReset().mockResolvedValue('ok')
  for (const step of [steps.refreshLinks, steps.linkDevice, steps.reportAlerts]) step.mockReset().mockResolvedValue(undefined)
  vi.mocked(endSession).mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('runAccountTick', () => {
  it('does nothing without an account, or without a server', async () => {
    await runAccountTick(1)
    await seedAccount()
    vi.stubEnv('VITE_API_BASE', '')
    await runAccountTick(1)
    expect(steps.syncNow).not.toHaveBeenCalled()
  })

  it('runs every step, with the time it was given', async () => {
    await seedAccount()
    await runAccountTick(5)
    expect(steps.syncNow).toHaveBeenCalledWith(5)
    expect(steps.refreshLinks).toHaveBeenCalledOnce()
    expect(steps.linkDevice).toHaveBeenCalledOnce()
    expect(steps.reportAlerts).toHaveBeenCalledWith(5)
  })

  it.each(['offline', 'failed', 'updateNeeded'] as const)('reports no alerts after a sync that ended %s', async (result) => {
    await seedAccount()
    steps.syncNow.mockResolvedValue(result)
    await runAccountTick(1)
    expect(steps.refreshLinks).toHaveBeenCalledOnce()
    expect(steps.reportAlerts).not.toHaveBeenCalled()
  })

  it('goes on after a step that fails, logs its kind only, and never rejects', async () => {
    await seedAccount()
    steps.refreshLinks.mockRejectedValue(new TypeError('ana.reyes'))
    await runAccountTick(1)
    expect(steps.reportAlerts).toHaveBeenCalledOnce()
    expect(vi.mocked(console.error).mock.calls).toEqual([['Account tick:', 'links', 'failed:', 'TypeError']])
  })

  it('runs one round at a time, and one more for all the calls made meanwhile', async () => {
    await seedAccount()
    let finish = () => {}
    steps.syncNow.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve('ok'))))
    const first = runAccountTick(1)
    await vi.waitFor(() => expect(steps.syncNow).toHaveBeenCalledOnce())
    const later = [runAccountTick(2), runAccountTick(4), runAccountTick(3)]
    expect(steps.syncNow).toHaveBeenCalledOnce()
    finish()
    await Promise.all([first, ...later])
    expect(steps.syncNow.mock.calls).toEqual([[1], [4]])
  })

  it('ends a session left from an offline sign-out, trying again until the server has heard', async () => {
    await setSetting('sessionToEnd', 'old-token')
    vi.mocked(endSession).mockResolvedValueOnce({ ok: false, kind: 'network' })
    await runAccountTick(1)
    expect(await getSetting('sessionToEnd')).toBe('old-token')
    vi.mocked(endSession).mockResolvedValueOnce({ ok: false, kind: 'gone', status: 401 })
    await runAccountTick(2)
    expect(await getSetting('sessionToEnd')).toBeNull()
    expect(vi.mocked(endSession).mock.calls).toEqual([['old-token'], ['old-token']])
  })
})

describe('startAccountTick', () => {
  it('runs at the start, and again 2 s after a dose is logged', async () => {
    await seedAccount()
    const stop = startAccountTick()
    try {
      await vi.waitFor(() => expect(steps.syncNow).toHaveBeenCalledOnce())
      await db.doseLogs.add(makeLog())
      await vi.waitFor(() => expect(steps.syncNow).toHaveBeenCalledTimes(2), { timeout: 4_000 })
    } finally {
      stop()
    }
  })

  it('leaves updateNeeded once: this page may be the new version', async () => {
    await seedAccount({ state: 'updateNeeded' })
    const stop = startAccountTick()
    await vi.waitFor(() => expect(steps.syncNow).toHaveBeenCalled())
    stop()
    expect((await getAccount())?.state).toBe('ok')
  })
})

describe('the account store', () => {
  it('clearAccount removes the account and what is kept for it, and no med', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await seedAccount()
    await db.syncPieces.add({ id: 'meds', version: 1, base: '{}' })
    await db.contacts.add({ accountId: 'x', publicKey: 'pub:x' })
    await clearAccount()
    expect(await Promise.all([db.account.count(), db.syncPieces.count(), db.contacts.count()])).toEqual([0, 0, 0])
    expect(await db.meds.toArray()).toEqual([med])
  })

  it('patchAccount does nothing when signed out', async () => {
    await patchAccount({ cursor: '5:meds' })
    expect(await getAccount()).toBeUndefined()
  })
})
