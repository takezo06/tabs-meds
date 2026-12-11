import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { db } from '../../db/db'
import { formatTime } from '../../domain/format'
import type { Med } from '../../domain/types'
import { navigate } from '../../router'
import { makeMed, makeSnooze, resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'
import { resetTakeGuard } from './actions'
import { InAppReminder } from './InAppReminder'

const TZ = 'Asia/Manila'
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
const SECOND = 1000

const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]
const metformin = makeMed({ name: 'Metformin', periods: daily('08:00') })
const vitaminD = makeMed({ name: 'Vitamin D', unit: 'capsule', periods: daily('08:00') })

function tree(now: number) {
  return (
    <ToastProvider>
      <NowProvider value={now}>
        <InAppReminder />
      </NowProvider>
    </ToastProvider>
  )
}

/** Mounts the reminder at `now` once the data has loaded; `setNow` moves the clock. */
async function renderReminder(now: number) {
  const view = render(tree(now))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20)) // the live queries settle
  })
  return { ...view, setNow: (next: number) => view.rerender(tree(next)) }
}

const banner = () => screen.queryByRole('region', { name: /^Time for/ })
let vibrate: ReturnType<typeof vi.fn>

beforeEach(async () => {
  await resetDb()
  resetTakeGuard() // the guard is app-wide (R74): no dose stays guarded from one test to the next
  vibrate = vi.fn(() => true)
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'vibrate')
})

describe('InAppReminder', () => {
  it('shows one banner when the clock crosses the slot, vibrates once, and never shows it again after Close', async () => {
    await db.meds.add(metformin)
    const { setNow } = await renderReminder(at('07:59'))
    expect(banner()).toBeNull()

    setNow(at('08:00') + 30 * SECOND)
    const shown = await screen.findByRole('region', { name: copy.today.timeFor('Metformin', '1 tablet') })
    expect(within(shown).getByRole('button', { name: copy.today.take })).toBeInTheDocument()
    expect(within(shown).getByRole('button', { name: copy.today.snooze })).toBeInTheDocument()
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(vibrate).toHaveBeenCalledWith(200)

    setNow(at('08:01'))
    expect(screen.getAllByRole('region', { name: /^Time for/ })).toHaveLength(1)
    expect(vibrate).toHaveBeenCalledTimes(1)

    fireEvent.click(within(shown).getByRole('button', { name: copy.common.close }))
    expect(banner()).toBeNull()
    setNow(at('08:01') + 30 * SECOND)
    expect(banner()).toBeNull()
  })

  it('shows again once when the snooze fires', async () => {
    await db.meds.add(metformin)
    const { setNow } = await renderReminder(at('07:59'))
    setNow(at('08:00') + 30 * SECOND)

    fireEvent.click(within(await screen.findByRole('region', { name: /^Time for/ })).getByRole('button', { name: copy.today.snooze }))
    expect(banner()).toBeNull()
    await waitFor(async () => expect(await db.snoozes.toArray()).toHaveLength(1))
    const [{ fireAt }] = await db.snoozes.toArray()

    setNow(fireAt - SECOND)
    expect(banner()).toBeNull()
    setNow(fireAt + 20 * SECOND)
    expect(await screen.findByRole('region', { name: /^Time for/ })).toBeInTheDocument()
    expect(vibrate).toHaveBeenCalledTimes(2)
  })

  it('does not show for a slot already past when it mounts', async () => {
    await db.meds.add(metformin)
    const { setNow } = await renderReminder(at('08:05'))

    setNow(at('08:05') + 30 * SECOND)
    expect(banner()).toBeNull()
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('shows one banner for two meds at the same minute, and Take logs both', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    const { setNow } = await renderReminder(at('07:59'))

    setNow(at('08:00') + 30 * SECOND)
    const shown = await screen.findByRole('region', { name: copy.today.timeForGroup(time(at('08:00'))) })
    expect(screen.getAllByRole('region', { name: /^Time for/ })).toHaveLength(1)

    fireEvent.click(within(shown).getByRole('button', { name: copy.today.take }))
    await waitFor(async () => expect(await db.doseLogs.toArray()).toHaveLength(2))
    expect(banner()).toBeNull()
  })

  it('stays quiet on the med form: no banner, no vibration, and nothing that came due there pops up later (A)', async () => {
    await db.meds.add(metformin)
    const { setNow } = await renderReminder(at('07:59'))

    act(() => navigate({ name: 'medNew' }))
    setNow(at('08:00') + 30 * SECOND)
    await settle()
    expect(banner()).toBeNull()
    expect(vibrate).not.toHaveBeenCalled()

    act(() => navigate({ name: 'today' }))
    setNow(at('08:01'))
    await settle()
    expect(banner()).toBeNull()
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('shows two groups that come due in the same tick one after the other, each with its vibration (B)', async () => {
    const amlodipine = makeMed({ name: 'Amlodipine', periods: daily('08:15') })
    await db.meds.bulkAdd([metformin, amlodipine])
    await db.snoozes.add(makeSnooze({ medId: metformin.id, slotAt: at('08:00'), fireAt: at('08:15') }))
    const { setNow } = await renderReminder(at('08:14'))

    setNow(at('08:15') + 30 * SECOND)
    const first = await screen.findByRole('region', { name: /^Time for/ })
    expect(screen.getAllByRole('region', { name: /^Time for/ })).toHaveLength(1)
    const firstName = within(first).getAllByText(/^Time for/)[0].textContent
    fireEvent.click(within(first).getByRole('button', { name: copy.common.close }))

    const second = await screen.findByRole('region', { name: /^Time for/ })
    expect(within(second).getAllByText(/^Time for/)[0].textContent).not.toBe(firstName)
    expect([firstName, within(second).getAllByText(/^Time for/)[0].textContent].sort()).toEqual(
      [copy.today.timeFor('Amlodipine', '1 tablet'), copy.today.timeFor('Metformin', '1 tablet')].sort(),
    )
    expect(vibrate).toHaveBeenCalledTimes(2)
    fireEvent.click(within(second).getByRole('button', { name: copy.common.close }))
    expect(banner()).toBeNull()
  })

  it('never replaces an open banner: a new one waits until it is closed (B)', async () => {
    const amlodipine = makeMed({ name: 'Amlodipine', periods: daily('08:15') })
    await db.meds.bulkAdd([metformin, amlodipine])
    const { setNow } = await renderReminder(at('07:59'))

    setNow(at('08:00') + 30 * SECOND)
    await screen.findByRole('region', { name: copy.today.timeFor('Metformin', '1 tablet') })
    setNow(at('08:15') + 30 * SECOND)
    await settle()
    const open = screen.getByRole('region', { name: /^Time for/ })
    expect(open).toHaveAccessibleName(copy.today.timeFor('Metformin', '1 tablet'))

    fireEvent.click(within(open).getByRole('button', { name: copy.common.close }))
    expect(await screen.findByRole('region', { name: copy.today.timeFor('Amlodipine', '1 tablet') })).toBeInTheDocument()
    expect(vibrate).toHaveBeenCalledTimes(2)
  })

  it("reminds after midnight when yesterday's 23:30 dose's snooze runs out (R55)", async () => {
    const losartan = makeMed({ name: 'Losartan', periods: daily('23:30') })
    await db.meds.add(losartan)
    await db.snoozes.add(makeSnooze({ medId: losartan.id, slotAt: at('23:30', '2026-12-04'), fireAt: at('00:10') }))
    const { setNow } = await renderReminder(at('00:09'))

    setNow(at('00:10') + 30 * SECOND)
    expect(await screen.findByRole('region', { name: copy.today.timeFor('Losartan', '1 tablet') })).toBeInTheDocument()
  })
})

/** Lets the live queries and effects settle. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}
