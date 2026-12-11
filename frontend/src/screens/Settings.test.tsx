import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { version } from '../../package.json'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { parseBackup } from '../data/backup'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import { formatLocalTime, formatShortDate } from '../domain/format'
import type { BackupFile } from '../data/backup'
import { inAppNotifier, type ReminderState } from '../notify/notifier'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { SettingsScreen } from './Settings'

// DONATE_URL is empty in the shipped config; one test sets it to see the Donate row.
const config = vi.hoisted(() => ({ donate: '' }))
vi.mock('../config', () => ({
  get DONATE_URL() {
    return config.donate
  },
  SOURCE_URL: 'https://github.com/takezo06/tabs-meds',
}))

// replaceAllData as written, unless a test makes its write fail (failWrite), as a full disk or a closed db would.
const write = vi.hoisted(() => ({ fail: false }))
vi.mock('../data/backup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/backup')>()
  return {
    ...actual,
    replaceAllData: (backup: Parameters<typeof actual.replaceAllData>[0]) =>
      write.fail ? Promise.reject(new Error('QuotaExceededError')) : actual.replaceAllData(backup),
  }
})

/** 10:00 on Friday 11 December 2026 in Asia/Manila, where tests run. */
const NOW = Date.parse('2026-12-11T10:00:00+08:00')
const HOUR = 60 * 60_000
const s = copy.settings

/** The time format's sample line, as Testing Library reads it: its no-break space a plain one. */
const example = (pref: 'device' | '12h' | '24h') => s.timeExample(formatLocalTime('20:00', pref)).replace(/\s+/g, ' ')

function renderSettings() {
  return render(
    <NowProvider value={NOW}>
      <ToastProvider>
        <SettingsScreen />
      </ToastProvider>
    </NowProvider>,
  )
}

/** Renders Settings and waits until it has read the notifier and the stored settings. */
async function showSettings() {
  const view = renderSettings()
  await screen.findByText(s.reminderState.unsupported)
  await act(async () => {}) // the stored settings' first read
  return view
}

const button = (name: string) => screen.getByRole('button', { name })
const fileInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[type="file"]')!

async function chooseFile(container: HTMLElement, text: string) {
  const file = new File([text], 'backup.json', { type: 'application/json' })
  await act(async () => {
    fireEvent.change(fileInput(container), { target: { files: [file] } })
  })
}

/** A valid backup file: one med, two logs, a snooze that fires in an hour and one long past. */
function backupFile(): BackupFile {
  const med = makeMed({ id: 'file-med', name: 'Amlodipine' })
  return {
    app: 'tabs-meds',
    version: 1,
    exportedAt: Date.parse('2026-12-09T09:00:00+08:00'),
    meds: [med],
    doseLogs: [
      makeLog({ id: 'file-log-1', medId: med.id, slotAt: Date.parse('2026-12-08T08:00:00+08:00') }),
      makeLog({ id: 'file-log-2', medId: med.id, slotAt: Date.parse('2026-12-09T08:00:00+08:00') }),
    ],
    snoozes: [
      makeSnooze({ id: 'file-snooze-ahead', medId: med.id, slotAt: NOW, fireAt: NOW + HOUR }),
      makeSnooze({ id: 'file-snooze-past', medId: med.id, slotAt: NOW - 48 * HOUR, fireAt: NOW - 47 * HOUR }),
    ],
    settings: { theme: 'dark', timeFormat: '24h' },
  }
}

/** This phone's data before a restore or a wipe: one med, a log, a snooze ahead and one past. */
async function seedPhone() {
  const med = makeMed({ id: 'phone-med' })
  const snoozes = [
    makeSnooze({ id: 'phone-snooze-ahead', medId: med.id, slotAt: NOW, fireAt: NOW + 2 * HOUR }),
    makeSnooze({ id: 'phone-snooze-past', medId: med.id, slotAt: NOW - 72 * HOUR, fireAt: NOW - 71 * HOUR }),
  ]
  await db.meds.add(med)
  await db.doseLogs.add(makeLog({ id: 'phone-log', medId: med.id }))
  await db.snoozes.bulkAdd(snoozes)
  return { med, snoozes }
}

function spyNotifier() {
  return {
    cancelSnooze: vi.spyOn(inAppNotifier, 'cancelSnooze'),
    snooze: vi.spyOn(inAppNotifier, 'snooze'),
    syncSchedule: vi.spyOn(inAppNotifier, 'syncSchedule'),
  }
}

type Spies = ReturnType<typeof spyNotifier>

/** syncSchedule ran last: after every cancelSnooze and snooze of the same step. */
function expectSyncLast(spies: Spies) {
  const sync = Math.max(...spies.syncSchedule.mock.invocationCallOrder)
  const others = [...spies.cancelSnooze.mock.invocationCallOrder, ...spies.snooze.mock.invocationCallOrder]
  expect(others.every((order) => order < sync)).toBe(true)
}

function clearSpies(spies: Spies) {
  spies.cancelSnooze.mockClear()
  spies.snooze.mockClear()
  spies.syncSchedule.mockClear()
}

const ids = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(([arg]) => (typeof arg === 'string' ? arg : (arg as { id: string }).id)).sort()

beforeEach(async () => {
  await resetDb()
  document.documentElement.removeAttribute('data-theme')
  config.donate = ''
  write.fail = false
})

afterEach(() => {
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-theme')
})

describe('Settings', () => {
  it('shows Reminders, Display, Your data and About, in that order', async () => {
    await showSettings()

    expect(screen.getByRole('heading', { level: 1, name: s.title })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      s.remindersHeading,
      s.displayHeading,
      s.dataHeading,
      s.aboutHeading,
    ])
    expect(screen.getByText(s.dataNote)).toBeInTheDocument()
  })

  it.each<ReminderState>(['on', 'off', 'denied', 'needsInstall', 'unsupported'])(
    'says in words what reminders do when the notifier is %s',
    async (state) => {
      vi.spyOn(inAppNotifier, 'state').mockResolvedValue(state)

      renderSettings()

      expect(await screen.findByText(s.reminderState[state])).toBeInTheDocument()
    },
  )

  it('applies and stores the theme at once', async () => {
    await showSettings()

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.themeDark })))

    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(await getSetting('theme')).toBe('dark')
    await waitFor(() => expect(screen.getByRole('radio', { name: s.themeDark })).toBeChecked())

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.themeSystem })))

    expect(document.documentElement).not.toHaveAttribute('data-theme')
    expect(await getSetting('theme')).toBe('system')
  })

  it('shows the stored theme and time format as chosen', async () => {
    await setSetting('theme', 'light')
    await setSetting('timeFormat', '12h')

    await showSettings()

    await waitFor(() => expect(screen.getByRole('radio', { name: s.themeLight })).toBeChecked())
    expect(screen.getByRole('radio', { name: s.time12 })).toBeChecked()
  })

  it('stores the time format and shows a sample time in it', async () => {
    await showSettings()
    expect(screen.getByText(example('device'))).toBeInTheDocument()

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.time24 })))

    expect(await screen.findByText(example('24h'))).toBeInTheDocument()
    expect(await getSetting('timeFormat')).toBe('24h')

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.time12 })))

    expect(await screen.findByText(example('12h'))).toBeInTheDocument()
    expect(await getSetting('timeFormat')).toBe('12h')
  })

  it('saves a backup file named for today that restores', async () => {
    await seedPhone()
    const blobs: Blob[] = []
    const clicked: { download: string; href: string }[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      return 'blob:backup'
    })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href })
    })
    await showSettings()

    await act(async () => fireEvent.click(button(s.saveBackup)))

    await waitFor(() => expect(clicked).toEqual([{ download: 'tabs-meds-backup-2026-12-11.json', href: 'blob:backup' }]))
    expect(blobs[0].type).toBe('application/json')
    const parsed = parseBackup(await blobs[0].text())
    expect(parsed.ok && parsed.summary).toEqual({ meds: 1, logs: 1, exportedAt: NOW })
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:backup'), { timeout: 3000 })
  })

  it.each([
    ['not_json', 'this is not json'],
    ['not_tabs', JSON.stringify({ app: 'something-else' })],
    ['newer_version', JSON.stringify({ app: 'tabs-meds', version: 2 })],
    ['invalid', JSON.stringify({ app: 'tabs-meds', version: 1 })],
  ] as const)('says why a %s file was not restored, and changes nothing', async (reason, text) => {
    const { med } = await seedPhone()
    const spies = spyNotifier()
    const { container } = await showSettings()

    await chooseFile(container, text)

    const message = await screen.findByText(s.restoreFailed[reason])
    expect(message.closest('[role="status"]')).not.toBeNull()
    expect(await db.meds.toArray()).toEqual([med])
    expect(spies.cancelSnooze).not.toHaveBeenCalled()
    expect(spies.snooze).not.toHaveBeenCalled()
    expect(spies.syncSchedule).not.toHaveBeenCalled()
    expect(button(s.restore)).toBeEnabled()
    expect(button(s.deleteAll)).toBeEnabled()
  })

  it('restores a backup with a toast and Undo, and the notifier follows both ways', async () => {
    const phone = await seedPhone()
    const file = backupFile()
    const spies = spyNotifier()
    const { container } = await showSettings()

    await chooseFile(container, JSON.stringify(file))

    const toast = await screen.findByText(s.restored(1, 2, formatShortDate('2026-12-09', '2026-12-11')))
    expect(toast.textContent).toBe('Restored 1 med and 2 doses from 9 Dec.')
    expect(await db.meds.toArray()).toEqual(file.meds)
    expect(await getSetting('theme')).toBe('dark')
    // The old snoozes leave the server, the file's still ahead go to it, then the schedule.
    await waitFor(() => expect(spies.syncSchedule).toHaveBeenCalledTimes(1))
    expect(ids(spies.cancelSnooze)).toEqual(['phone-snooze-ahead', 'phone-snooze-past'])
    expect(ids(spies.snooze)).toEqual(['file-snooze-ahead'])
    expectSyncLast(spies)
    expect(button(s.restore)).toBeDisabled()
    expect(button(s.deleteAll)).toBeDisabled()
    clearSpies(spies)

    await act(async () => fireEvent.click(button(copy.common.undo)))

    await waitFor(() => expect(spies.syncSchedule).toHaveBeenCalledTimes(1))
    expect(await db.meds.toArray()).toEqual([phone.med])
    expect(ids(spies.cancelSnooze)).toEqual(['file-snooze-ahead', 'file-snooze-past'])
    expect(ids(spies.snooze)).toEqual(['phone-snooze-ahead'])
    expectSyncLast(spies)
    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
  })

  it('deletes all data with a toast and Undo, and the notifier follows both ways', async () => {
    const phone = await seedPhone()
    await setSetting('theme', 'dark')
    const spies = spyNotifier()
    await showSettings()

    await act(async () => fireEvent.click(button(s.deleteAll)))

    expect(await screen.findByText(s.deleted)).toBeInTheDocument()
    expect(await db.meds.count()).toBe(0)
    expect(await db.snoozes.count()).toBe(0)
    expect(await getSetting('theme')).toBe('system')
    await waitFor(() => expect(spies.syncSchedule).toHaveBeenCalledTimes(1))
    expect(ids(spies.cancelSnooze)).toEqual(['phone-snooze-ahead', 'phone-snooze-past'])
    expect(spies.snooze).not.toHaveBeenCalled()
    expectSyncLast(spies)
    clearSpies(spies)

    await act(async () => fireEvent.click(button(copy.common.undo)))

    await waitFor(() => expect(spies.syncSchedule).toHaveBeenCalledTimes(1))
    expect(await db.meds.toArray()).toEqual([phone.med])
    expect(await db.snoozes.count()).toBe(2)
    expect(await getSetting('theme')).toBe('dark')
    expect(spies.cancelSnooze).not.toHaveBeenCalled()
    expect(ids(spies.snooze)).toEqual(['phone-snooze-ahead'])
    expectSyncLast(spies)
  })

  it('keeps Restore and Delete all data off until the toast closes, so its Undo is never lost', async () => {
    await seedPhone()
    await showSettings()

    await act(async () => fireEvent.click(button(s.deleteAll)))

    await screen.findByText(s.deleted)
    expect(button(s.restore)).toBeDisabled()
    expect(button(s.deleteAll)).toBeDisabled()

    await act(async () => fireEvent.click(button(copy.common.close)))

    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
    expect(await db.meds.count()).toBe(0) // Close keeps the deletion
  })

  it.each([
    ['Restore', s.restoreError],
    ['Delete all data', s.deleteError],
  ] as const)('%s: when the write fails, says so, changes nothing and turns the buttons back on', async (action, message) => {
    const { med } = await seedPhone()
    const spies = spyNotifier()
    const { container } = await showSettings()
    write.fail = true

    if (action === 'Restore') await chooseFile(container, JSON.stringify(backupFile()))
    else await act(async () => fireEvent.click(button(s.deleteAll)))

    const shown = await screen.findByText(message)
    expect(shown.closest('[role="status"]')).not.toBeNull()
    expect(await db.meds.toArray()).toEqual([med])
    expect(await db.snoozes.count()).toBe(2)
    expect(screen.queryByRole('button', { name: copy.common.undo })).toBeNull()
    expect(spies.cancelSnooze).not.toHaveBeenCalled()
    expect(spies.snooze).not.toHaveBeenCalled()
    expect(spies.syncSchedule).not.toHaveBeenCalled()
    expect(button(s.restore)).toBeEnabled()
    expect(button(s.deleteAll)).toBeEnabled()
  })

  it('shows the version, the source link, the privacy line, and no Donate row when there is no donate link', async () => {
    await showSettings()

    expect(screen.getByText(s.version(version))).toBeInTheDocument()
    const source = screen.getByRole('link', { name: new RegExp(`^${s.source}`) })
    expect(source).toHaveAttribute('href', 'https://github.com/takezo06/tabs-meds')
    expect(source).toHaveAttribute('target', '_blank')
    expect(source).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(s.privacy)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: new RegExp(`^${s.donate}`) })).toBeNull()
  })

  it('shows a Donate link when there is a donate link', async () => {
    config.donate = 'https://example.org/donate'

    await showSettings()

    const about = screen.getByRole('region', { name: s.aboutHeading })
    expect(within(about).getByRole('link', { name: new RegExp(`^${s.donate}`) })).toHaveAttribute(
      'href',
      'https://example.org/donate',
    )
  })
})
