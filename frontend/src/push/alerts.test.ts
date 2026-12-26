// @vitest-environment node
// Worker code: no DOM, as in a service worker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { takeAlerts } from '../account/api'
import { deviceTimeZone } from '../clock'
import { db } from '../db/db'
import { formatTime } from '../text/format'
import { makeLinkView, seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { takeAlertNotes } from './alerts'

vi.mock('../account/api', () => ({ takeAlerts: vi.fn() }))

const SLOT = Date.parse('2026-12-05T00:00:00Z')
const time = (at: number) => formatTime(at, deviceTimeZone(), 'device')

const waiting = (...alerts: { linkId: string; username: string; slotAt: number }[]) =>
  vi.mocked(takeAlerts).mockResolvedValue({ ok: true, data: { alerts } })

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
  vi.mocked(takeAlerts).mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('takeAlertNotes', () => {
  it('writes one note per person, about the latest slot, by my name for them', async () => {
    await seedAccount()
    await db.links.put(makeLinkView({ linkId: 'l1' }))
    await db.contacts.put({ accountId: 'account-mom', publicKey: 'pub:mom', nickname: 'Mom' })
    waiting(
      { linkId: 'l1', username: 'mom', slotAt: SLOT + 3_600_000 },
      { linkId: 'l1', username: 'mom', slotAt: SLOT },
      { linkId: 'l2', username: 'ben', slotAt: SLOT },
    )
    expect(await takeAlertNotes(SLOT)).toEqual([
      { title: `Mom hasn't logged the ${time(SLOT + 3_600_000)} dose yet.`, body: 'Tap to see their day.', tag: 'tabs-care-l1', url: '/people/l1' },
      { title: `ben hasn't logged the ${time(SLOT)} dose yet.`, body: 'Tap to see their day.', tag: 'tabs-care-l2', url: '/people/l2' },
    ])
  })

  it('asks nothing when signed out', async () => {
    expect(await takeAlertNotes(SLOT)).toEqual([])
    await seedAccount({ state: 'signedOut' })
    expect(await takeAlertNotes(SLOT)).toEqual([])
    expect(takeAlerts).not.toHaveBeenCalled()
  })

  it('has nothing to say when the request fails or finds nothing', async () => {
    await seedAccount()
    vi.mocked(takeAlerts).mockResolvedValueOnce({ ok: false, kind: 'network' })
    expect(await takeAlertNotes(SLOT)).toEqual([])
    waiting()
    expect(await takeAlertNotes(SLOT)).toEqual([])
  })

  it('gives up after 5 seconds', async () => {
    await seedAccount()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let asked = () => {}
    const started = new Promise<void>((resolve) => (asked = resolve))
    vi.mocked(takeAlerts).mockImplementation(() => {
      asked()
      return new Promise(() => {})
    })
    const notes = takeAlertNotes(SLOT)
    await started
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await notes).toEqual([])
  })
})
