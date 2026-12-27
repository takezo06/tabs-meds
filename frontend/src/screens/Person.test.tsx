import { addDays, type LinkView, type Piece } from '@tabs-meds/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../account/api'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { db } from '../db/db'
import type { DoseLog, Med } from '../domain/types'
import { encodePiece } from '../sync/pieces'
import { fakeCrypto, makeLinkView, seedAccount } from '../test/account'
import { makeLog, makeMed, resetDb } from '../test/db'
import { formatTime } from '../text/format'
import { ToastProvider } from '../ui/Toast'
import { PersonScreen } from './Person'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)
vi.mock('../account/api')

const p = copy.people
const ZONE = 'Asia/Tokyo' // an hour ahead of the Manila the tests run in
const NOW = Date.parse('2026-12-05T14:30:00+09:00')
const at = (time: string, date = '2026-12-05') => Date.parse(`${date}T${time}:00+09:00`)
const clock = (ms: number) => formatTime(ms, ZONE, 'device').replace(/\s/g, ' ')

const med: Med = makeMed({
  id: 'med-1',
  createdAt: at('00:00', '2026-11-01'),
  periods: [{ schedule: { kind: 'daily', times: ['08:00', '12:00'] }, startDate: '2026-11-01', from: 0 }],
})

const keyring = (epoch: number) => ({ v: 1 as const, current: epoch, keys: { [epoch]: `mom-data-${epoch}` } })

async function grant(epoch: number): Promise<string> {
  const key = await fakeCrypto.linkKey('priv:ana', 'pub:mom')
  return fakeCrypto.seal(key, fakeCrypto.contexts.grant('account-mom', 'account-ana'), JSON.stringify(keyring(epoch)))
}

async function piece(id: string, json: string, epoch: number): Promise<Piece> {
  const sealed = await fakeCrypto.seal(`mom-data-${epoch}`, fakeCrypto.contexts.piece('account-mom', id, 1), json, epoch)
  return { id, version: 1, sealed, updatedAt: 0 }
}

/** Their server: meds, and a day piece for each UTC date that has logs. */
async function serve({ logs = [] as DoseLog[], epoch = 1, lastSyncAt = NOW - 5 * 60_000 } = {}) {
  const meds = await piece('meds', encodePiece({ v: 1, timeZone: ZONE, meds: [med] }), epoch)
  const days = new Map<string, DoseLog[]>()
  for (const log of logs) {
    const date = new Date(log.slotAt).toISOString().slice(0, 10)
    days.set(date, [...(days.get(date) ?? []), log])
  }
  const pieces = await Promise.all(
    [...days].map(([date, list]) => piece(`day-${date}`, encodePiece({ v: 1, logs: list, snoozes: [] }), epoch)),
  )
  vi.mocked(api.personPieces).mockImplementation(async (_token, _link, range) => ({
    ok: true,
    data: {
      meds: range.meds ? meds : null,
      days: pieces.filter((one) => one.id >= `day-${range.from}` && one.id <= `day-${range.to}`),
      lastSyncAt,
    },
  }))
}

let link: LinkView
const page = (now: number) => (
  <ToastProvider>
    <NowProvider value={now}>
      <PersonScreen linkId={link.linkId} />
    </NowProvider>
  </ToastProvider>
)
const show = () => render(page(NOW))

const requests = () => vi.mocked(api.personPieces).mock.calls.map((call) => call[2])
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
const today = () => screen.getByRole('region', { name: copy.format.today })

/** Fires every live observer as "the end is near". */
let observers: (() => void)[] = []
class FakeObserver {
  near: () => void
  constructor(callback: IntersectionObserverCallback) {
    this.near = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  observe() {
    observers.push(this.near)
  }
  disconnect() {
    observers = observers.filter((one) => one !== this.near)
  }
}

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
  observers = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  await seedAccount()
  link = makeLinkView({ sealedKeyring: await grant(1) })
  await db.links.put(link)
  await db.contacts.put({ accountId: 'account-mom', publicKey: 'pub:mom' })
  vi.mocked(api.listLinks).mockImplementation(async () => ({ ok: true, data: { links: [link] } }))
})
afterEach(() => vi.unstubAllGlobals())

describe('Person', () => {
  it('shows today then yesterday in their zone, with rows that are no buttons and never "Missed"', async () => {
    await serve({ logs: [makeLog({ medId: med.id, slotAt: at('08:00'), at: at('08:02') })] })
    show()
    await screen.findByRole('region', { name: copy.format.today })
    expect(headings().slice(0, 2)).toEqual([copy.format.today, copy.format.yesterday])
    expect(within(today()).queryByText(clock(at('08:00')))).not.toBeInTheDocument() // taken on time: only when it was taken
    expect(within(today()).getByText(clock(at('08:02')))).toBeInTheDocument()
    expect(within(today()).getByText(p.progress(1, 2))).toBeInTheDocument()
    expect(within(today()).getByText(p.notLogged)).toBeInTheDocument()
    expect(within(today()).queryByRole('button')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain(copy.status.missed)
    expect(screen.getByText(p.localTime('mom'))).toBeInTheDocument()
  })

  it('says there has been no update since, when they have not synced since a dose', async () => {
    await serve({ lastSyncAt: at('08:05') })
    show()
    expect(await screen.findByText((text) => text.replace(/\s/g, ' ') === p.noUpdateSince(clock(at('08:05'))))).toBeInTheDocument()
  })

  it('asks for older days only on Load more, one request per page, then one per page as the end nears', async () => {
    await serve()
    show()
    await screen.findByRole('button', { name: p.loadMore })
    // One request: the last 7 local days in any zone.
    expect(requests()).toEqual([{ from: '2026-11-28', to: '2026-12-06', meds: true }])
    expect(observers).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: p.loadMore }))
    await waitFor(() => expect(headings()).toHaveLength(14))
    expect(requests()[1]).toEqual({ from: addDays('2026-11-29', -8), to: '2026-11-29', meds: false })

    await waitFor(() => expect(observers).toHaveLength(1))
    const near = observers[0]
    await act(async () => {
      near()
      near() // seen twice before the answer: still one request
    })
    await waitFor(() => expect(headings()).toHaveLength(21))
    expect(requests()).toHaveLength(3)
  })

  it('fetches a changed key once and opens the days', async () => {
    await serve({ epoch: 2 })
    const fresh = { ...link, sealedKeyring: await grant(2) }
    vi.mocked(api.listLinks).mockResolvedValue({ ok: true, data: { links: [fresh] } })
    show()
    expect(await screen.findByRole('region', { name: copy.format.today })).toBeInTheDocument()
    expect(api.listLinks).toHaveBeenCalledTimes(1)
  })

  it.each([1, 3])('reads every day again when it was left open for %i days', async (days) => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    await serve({ lastSyncAt: NOW })
    const view = show()
    await screen.findByRole('region', { name: copy.format.today })

    const later = NOW + days * 86_400_000
    vi.setSystemTime(later)
    const logs = Array.from({ length: days + 1 }, (_, i) => addDays('2026-12-05', i)).flatMap((date) =>
      ['08:00', '12:00'].map((time) => makeLog({ medId: 'med-1', slotAt: at(time, date), at: at(time, date) })),
    )
    await serve({ logs, lastSyncAt: later })
    view.rerender(page(later))
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(within(today()).queryByText(p.notLogged)).toBeNull())
    for (const region of screen.getAllByRole('region').slice(0, days + 1)) {
      expect(within(region).queryByText(p.notLogged)).toBeNull()
    }
    vi.useRealTimers()
  })

  it('clears their data when access has ended', async () => {
    await serve()
    show()
    await screen.findByRole('region', { name: copy.format.today })
    vi.mocked(api.personPieces).mockResolvedValue({ ok: false, kind: 'gone', status: 404 })
    vi.mocked(api.listLinks).mockResolvedValue({ ok: true, data: { links: [] } })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(await screen.findByText(p.gone)).toBeInTheDocument()
    expect(screen.queryByText(med.name)).not.toBeInTheDocument()
  })
})
