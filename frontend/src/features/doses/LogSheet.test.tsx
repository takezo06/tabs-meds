import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { db } from '../../db/db'
import { formatTime } from '../../domain/format'
import type { Dose, Med } from '../../domain/types'
import { makeMed, resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'
import { resetTakeGuard } from './actions'
import { LogSheet } from './LogSheet'
import { useTodayDoses } from './useToday'
import { logDose } from '../../data/logs'

vi.mock('../../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/logs')>()
  return { ...actual, logDose: vi.fn(actual.logDose) }
})

const TZ = 'Asia/Manila'
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')

/** The sheet as Today opens it: on Today's data. */
function TodayLogSheet({ dose, onClose }: { dose: Dose; onClose: () => void }) {
  return <LogSheet dose={dose} onClose={onClose} data={useTodayDoses()} />
}

const losartan: Med = makeMed({
  name: 'Losartan',
  periods: [{ schedule: { kind: 'daily', times: ['23:30'] }, startDate: '2026-12-01', from: 0 }],
})

function renderSheet(dose: Dose, now: number, onClose = vi.fn()) {
  render(
    <ToastProvider>
      <NowProvider value={now}>
        <TodayLogSheet dose={dose} onClose={onClose} />
      </NowProvider>
    </ToastProvider>,
  )
  return onClose
}

const part = (name: 'hour' | 'minute' | 'AM/PM') => screen.getByRole('spinbutton', { name: new RegExp(`^${name},`) })

/** Sets the time field: hour and minute typed, AM/PM set by its first letter. */
function setTime(hour: string, minute: string, half: 'a' | 'p') {
  act(() => part('hour').focus())
  for (const data of `${hour}${minute}${half}`) {
    act(() => {
      const focused = document.activeElement as HTMLElement
      focused.dispatchEvent(new InputEvent('beforeinput', { data, inputType: 'insertText', bubbles: true, cancelable: true }))
    })
  }
}

const pressTaken = () => fireEvent.click(screen.getByRole('button', { name: copy.today.markTaken }))

beforeEach(async () => {
  await resetDb()
  resetTakeGuard() // the guard is app-wide (R74): no dose stays guarded from one test to the next
  await db.meds.add(losartan)
})

describe('LogSheet: the time a dose was taken (R17)', () => {
  const lateDose: Dose = { med: losartan, slotAt: at('23:30', '2026-12-04'), status: 'missed' }

  it('titles the sheet with the med and its time, and starts the field at now', () => {
    renderSheet(lateDose, at('00:20'))

    expect(screen.getByRole('dialog', { name: copy.today.sheetTitle('Losartan', time(lateDose.slotAt)) })).toBeInTheDocument()
    expect(screen.getAllByRole('spinbutton').map((p) => p.textContent)).toEqual(['12', '20', 'AM'])
  })

  it("logs 00:05 for last night's 23:30 dose as just after midnight, on the next date", async () => {
    const onClose = renderSheet(lateDose, at('00:20'))

    setTime('12', '05', 'a')
    pressTaken()

    expect(onClose).toHaveBeenCalled()
    await waitFor(async () => expect(await db.doseLogs.toArray()).toMatchObject([{ slotAt: lateDose.slotAt, at: at('00:05') }]))
  })

  it('logs 23:45 for the same dose on its own date', async () => {
    renderSheet(lateDose, at('00:20'))

    setTime('11', '45', 'p')
    pressTaken()

    await waitFor(async () =>
      expect(await db.doseLogs.toArray()).toMatchObject([{ slotAt: lateDose.slotAt, at: at('23:45', '2026-12-04') }]),
    )
  })

  // R71: a reading counts only from 12 hours before the slot to 24 hours after it.
  it("asks for a time that has passed for 8:30 PM picked at 8:00 PM for today's 9:00 PM dose, and logs nothing", async () => {
    const tonight: Dose = { med: losartan, slotAt: at('21:00'), status: 'later' }
    const onClose = renderSheet(tonight, at('20:00'))

    setTime('8', '30', 'p')
    pressTaken()

    expect(await screen.findByText(copy.today.pickPast)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(await db.doseLogs.toArray()).toEqual([])
  })

  it('logs 9:00 PM on the same day for an 8:00 AM dose taken late that evening', async () => {
    const morning: Dose = { med: losartan, slotAt: at('08:00'), status: 'missed' }
    renderSheet(morning, at('21:30'))

    setTime('9', '00', 'p')
    pressTaken()

    await waitFor(async () => expect(await db.doseLogs.toArray()).toMatchObject([{ slotAt: morning.slotAt, at: at('21:00') }]))
  })

  it('logs 7:30 AM for an 8:00 AM dose taken early', async () => {
    const morning: Dose = { med: losartan, slotAt: at('08:00'), status: 'due' }
    renderSheet(morning, at('08:10'))

    setTime('7', '30', 'a')
    pressTaken()

    await waitFor(async () => expect(await db.doseLogs.toArray()).toMatchObject([{ slotAt: morning.slotAt, at: at('07:30') }]))
  })

  it('asks for a time that has passed when every reading of it is still ahead, and logs nothing', async () => {
    const tomorrow: Dose = { med: losartan, slotAt: at('23:30', '2026-12-06'), status: 'later' }
    const onClose = renderSheet(tomorrow, at('08:00'))

    setTime('9', '00', 'a')
    pressTaken()

    expect(await screen.findByText(copy.today.pickPast)).toBeInTheDocument()
    expect(part('hour')).toHaveFocus() // the field, which the message describes
    expect(onClose).not.toHaveBeenCalled()
    expect(await db.doseLogs.toArray()).toEqual([])
  })

  it('asks for a time while the field is incomplete, and logs nothing', async () => {
    const onClose = renderSheet(lateDose, at('00:20'))

    act(() => part('minute').focus())
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    pressTaken()

    expect(await screen.findByText(copy.today.enterTime)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('starts the field at the time a taken dose was taken, so Taken keeps it as it was (H)', () => {
    const taken: Dose = {
      ...lateDose,
      status: 'taken',
      log: { id: 'l', medId: losartan.id, slotAt: lateDose.slotAt, action: 'taken', at: at('23:42', '2026-12-04') },
    }
    renderSheet(taken, at('09:00'))

    expect(screen.getAllByRole('spinbutton').map((p) => p.textContent)).toEqual(['11', '42', 'PM'])
  })

  it('a failed Taken says so, logs the kind only, and can be tried again (R85)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logDose).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    renderSheet(lateDose, at('09:00'))

    fireEvent.click(screen.getByRole('button', { name: copy.today.markTaken }))
    await waitFor(() => expect(document.querySelector('.toast[data-open]')).toHaveTextContent(copy.today.writeFailed))
    expect(error.mock.calls.flat().map(String).join(' ')).not.toContain('Losartan')
    expect(await db.doseLogs.toArray()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: copy.today.markTaken })) // the guard let go
    await waitFor(async () => expect(await db.doseLogs.toArray()).toHaveLength(1))
    error.mockRestore()
  })

  it('takes a time just passed as passed, though the screen last ticked before it (C, R88)', async () => {
    // The real clock: the screen's time (useNow) last moved at 8:04:50; Taken is pressed at 8:05:10.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(at('08:04') + 50_000)
      const morning: Dose = { med: losartan, slotAt: at('08:00'), status: 'due' }
      render(
        <ToastProvider>
          <TodayLogSheet dose={morning} onClose={vi.fn()} />
        </ToastProvider>,
      )
      expect(screen.getAllByRole('spinbutton').map((p) => p.textContent)).toEqual(['8', '04', 'AM'])

      vi.setSystemTime(at('08:05') + 10_000)
      setTime('8', '05', 'a')
      pressTaken()

      await waitFor(async () => expect(await db.doseLogs.toArray()).toMatchObject([{ slotAt: morning.slotAt, at: at('08:05') }]))
      expect(screen.queryByText(copy.today.pickPast)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers Clear only for a logged dose', () => {
    const taken: Dose = {
      ...lateDose,
      status: 'taken',
      log: { id: 'l', medId: losartan.id, slotAt: lateDose.slotAt, action: 'taken', at: lateDose.slotAt },
    }
    renderSheet(taken, at('00:20'))

    expect(within(screen.getByRole('dialog')).getByRole('button', { name: copy.today.clear })).toBeInTheDocument()
  })
})
