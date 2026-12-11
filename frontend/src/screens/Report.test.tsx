import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { db } from '../db/db'
import { formatFullDate, formatShortDate, formatTime } from '../domain/format'
import type { Med } from '../domain/types'
import { makeLog, makeMed, resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { ReportScreen } from './Report'

const TZ = 'Asia/Manila'
const TODAY = '2026-12-05'
const at = (time: string, date = TODAY): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
const text = (words: string): string => words.replace(/\s+/g, ' ')
const day = (date: string) => formatFullDate(date, TODAY)

const metformin = makeMed({
  name: 'Metformin',
  periods: [{ schedule: { kind: 'daily', times: ['08:00', '23:30'] }, startDate: '2026-10-01', from: 0 } satisfies Med['periods'][number]],
})

function renderReport(search: string) {
  history.pushState(null, '', `/history/report${search}`)
  return render(
    <ToastProvider>
      <NowProvider value={at('14:30')}>
        <ReportScreen />
      </NowProvider>
    </ToastProvider>,
  )
}

const captions = () => [...document.querySelectorAll('caption')].map((caption) => text(caption.textContent ?? ''))

beforeEach(async () => {
  await resetDb()
  await db.meds.add(metformin)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Report', () => {
  it('titles the page, says which days it covers, and has a table for each day, newest first', async () => {
    await db.doseLogs.bulkAdd([
      makeLog({ medId: metformin.id, slotAt: at('08:00', '2026-12-04'), at: at('08:02', '2026-12-04') }),
      makeLog({ medId: metformin.id, slotAt: at('23:30', '2026-12-04'), at: at('00:05') }), // late, past midnight
    ])
    renderReport('?range=7')

    expect(screen.getByRole('heading', { level: 1, name: copy.history.reportTitle })).toBeInTheDocument()
    expect(await screen.findByText(copy.history.reportRange(day('2026-11-28'), day('2026-12-04')))).toBeInTheDocument()
    expect(await screen.findAllByRole('table')).toHaveLength(7)
    expect(captions()[0]).toBe(text(`${day('2026-12-04')} ${copy.history.progress(2, 2)}`))
    expect(captions().at(-1)).toBe(text(`${day('2026-11-28')} ${copy.history.progress(0, 2)}`))

    const yesterday = screen.getAllByRole('table')[0]
    expect(within(yesterday).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      copy.history.columns.time,
      copy.history.columns.med,
      copy.history.columns.amount,
      copy.history.columns.status,
      copy.history.columns.takenAt,
    ])
    for (const header of within(yesterday).getAllByRole('columnheader')) expect(header).toHaveAttribute('scope', 'col')
    const cells = within(yesterday)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell').map((cell) => text(cell.textContent ?? '')))
    expect(cells).toEqual([
      [text(time(at('08:00'))), 'Metformin', '1 tablet', 'Taken', text(time(at('08:02')))],
      [text(time(at('23:30'))), 'Metformin', '1 tablet', 'Taken', text(copy.history.takenOn(formatShortDate(TODAY, TODAY), time(at('00:05'))))],
    ])
  })

  it('keeps the table roles on every part, which the phone layout restyles (F)', async () => {
    renderReport('?range=7')

    const table = (await screen.findAllByRole('table'))[0]
    for (const group of table.querySelectorAll('thead, tbody')) expect(group).toHaveAttribute('role', 'rowgroup')
    for (const row of table.querySelectorAll('tr')) expect(row).toHaveAttribute('role', 'row')
    for (const header of table.querySelectorAll('th')) expect(header).toHaveAttribute('role', 'columnheader')
    for (const cell of table.querySelectorAll('td')) expect(cell).toHaveAttribute('role', 'cell')
  })

  it('shows an as-needed dose with the same Taken chip as History, and "As needed" for its time (H)', async () => {
    const ibuprofen = makeMed({ name: 'Ibuprofen', periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }] })
    await db.meds.add(ibuprofen)
    await db.doseLogs.add(makeLog({ medId: ibuprofen.id, slotAt: at('15:00', '2026-12-04'), at: at('15:00', '2026-12-04') }))
    renderReport('?range=7')

    const yesterday = (await screen.findAllByRole('table'))[0]
    const ibuprofenRow = within(yesterday).getByText('Ibuprofen').closest('tr') as HTMLElement
    expect(within(ibuprofenRow).getAllByRole('cell').map((cell) => text(cell.textContent ?? ''))).toEqual([
      copy.history.asNeeded,
      'Ibuprofen',
      '1 tablet',
      text(`Taken ${time(at('15:00'))}`),
      text(time(at('15:00'))),
    ])
    expect(ibuprofenRow.querySelector('.chip[data-status="taken"]')).not.toBeNull()
  })

  it('reads 30 days from a range it does not know', async () => {
    renderReport('?range=forever')

    expect(await screen.findByText(copy.history.reportRange(day('2026-11-05'), day('2026-12-04')))).toBeInTheDocument()
    expect(await screen.findAllByRole('table')).toHaveLength(30)
  })

  it('reads everything from range=all', async () => {
    renderReport('?range=all')

    expect(await screen.findByText(copy.history.reportRange(day('2026-10-01'), day('2026-12-04')))).toBeInTheDocument()
    expect(await screen.findAllByRole('table')).toHaveLength(65)
  })

  it('Print or save as PDF opens the print dialog; a link leads back to History', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderReport('?range=7')

    fireEvent.click(await screen.findByRole('button', { name: copy.history.print }))
    expect(print).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('link', { name: copy.nav.history })).toHaveAttribute('href', '/history')
  })

  it('says there is nothing to show when the days hold no dose', async () => {
    await db.meds.clear()
    renderReport('?range=30')

    expect(await screen.findByText(copy.history.reportNothing)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
