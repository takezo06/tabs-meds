import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { db } from '../../db/db'
import { formatTime } from '../../domain/format'
import type { Med } from '../../domain/types'
import { navigate } from '../../router'
import { makeMed, resetDb } from '../../test/db'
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

  it('is hidden on the med form', async () => {
    await db.meds.add(metformin)
    const { setNow } = await renderReminder(at('07:59'))

    act(() => navigate({ name: 'medNew' }))
    setNow(at('08:00') + 30 * SECOND)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(banner()).toBeNull()
  })
})
