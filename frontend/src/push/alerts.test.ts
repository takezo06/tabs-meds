// @vitest-environment node
// Worker code: no DOM, as in a service worker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { takeAlerts } from '../account/api'
import { deviceTimeZone } from '../clock'
import { db } from '../db/db'
import { formatTime } from '../text/format'
import { makeLinkView, seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { showInTurn, takeAlertNotes } from './alerts'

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
    expect(await takeAlertNotes()).toEqual([
      { title: `Mom hasn't logged the ${time(SLOT + 3_600_000)} dose yet.`, body: 'Tap to see their day.', tag: 'tabs-care-l1', url: '/people/l1' },
      { title: `ben hasn't logged the ${time(SLOT)} dose yet.`, body: 'Tap to see their day.', tag: 'tabs-care-l2', url: '/people/l2' },
    ])
  })

  it('asks nothing when signed out', async () => {
    expect(await takeAlertNotes()).toEqual([])
    await seedAccount({ state: 'signedOut' })
    expect(await takeAlertNotes()).toEqual([])
    expect(takeAlerts).not.toHaveBeenCalled()
  })

  it('has nothing to say when the request fails or finds nothing', async () => {
    await seedAccount()
    vi.mocked(takeAlerts).mockResolvedValueOnce({ ok: false, kind: 'network' })
    expect(await takeAlertNotes()).toEqual([])
    waiting()
    expect(await takeAlertNotes()).toEqual([])
  })
})

describe('showInTurn', () => {
  const note = { title: 't', body: 'b', tag: 'tabs-care-l1', url: '/people/l1' } as const

  it('leaves the plain reminder out when an alert shows', async () => {
    const [show, remind] = [vi.fn(async () => 1), vi.fn(async () => {})]
    await showInTurn(Promise.resolve([note]), show, remind)
    expect(show).toHaveBeenCalledWith([note])
    expect(remind).toHaveBeenCalledWith(true)
  })

  it('reminds after 5 seconds, and still shows an alert that comes later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const [show, remind] = [vi.fn(async (notes: unknown[]) => notes.length), vi.fn(async () => {})]
    let answer: (notes: (typeof note)[]) => void = () => {}
    const shown = showInTurn(new Promise((resolve) => (answer = resolve)), show, remind)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(remind).toHaveBeenCalledWith(false)
    expect(show).not.toHaveBeenCalled()
    answer([note])
    await shown
    expect(show).toHaveBeenCalledWith([note])
    expect(remind).toHaveBeenCalledTimes(1)
  })

  it('reminds when the alerts fail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const [show, remind] = [vi.fn(async () => 0), vi.fn(async () => {})]
    await showInTurn(Promise.reject(new Error('no')), show, remind)
    expect(remind).toHaveBeenCalledWith(false)
  })
})
