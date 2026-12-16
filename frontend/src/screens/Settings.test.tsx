import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { version } from '../../package.json'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { parseBackup } from '../data/backup'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import { formatLocalTime, formatShortDate } from '../domain/format'
import type { BackupFile } from '../data/backup'
import { inAppNotifier, type ReminderState } from '../notify/notifier'
import { OpenCommandMenu } from '../features/commands/openMenu'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { stubMatchMedia } from '../test/matchMedia'
import { ToastProvider, useToast } from '../ui/Toast'
import { FINE_POINTER } from '../ui/useMediaQuery'
import { SettingsScreen } from './Settings'

// DONATE_URL is empty in the shipped config; one test sets it to see the Donate row.
const config = vi.hoisted(() => ({ donate: '' }))
vi.mock('../config', () => ({
  get DONATE_URL() {
    return config.donate
  },
  SOURCE_URL: 'https://github.com/takezo06/tabs-meds',
}))

// The data layer as written, unless a test makes a write fail (as a full disk or a closed
// db would), makes the backup read fail, or holds an undo at a gate until it opens.
const write = vi.hoisted(() => ({ fail: false, failBackup: false, undoGate: null as Promise<void> | null }))
vi.mock('../data/backup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/backup')>()
  return {
    ...actual,
    makeBackup: (now: number) => (write.failBackup ? Promise.reject(new Error('AbortError')) : actual.makeBackup(now)),
    replaceAllData: async (backup: Parameters<typeof actual.replaceAllData>[0]) => {
      if (write.fail) throw new Error('QuotaExceededError')
      const undo = await actual.replaceAllData(backup)
      return async () => {
        if (write.undoGate !== null) await write.undoGate
        await undo()
      }
    },
  }
})
const settingsWrite = vi.hoisted(() => ({ fail: false }))
vi.mock('../data/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/settings')>()
  return {
    ...actual,
    setSetting: ((key, value) =>
      settingsWrite.fail ? Promise.reject(new Error('QuotaExceededError')) : actual.setSetting(key, value)) as typeof actual.setSetting,
  }
})

/** A promise to hand out, and the function that settles it. */
function gate() {
  let open = () => {}
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

/** 10:00 on Friday 11 December 2026 in Asia/Manila, where tests run. */
const NOW = Date.parse('2026-12-11T10:00:00+08:00')
const HOUR = 60 * 60_000
const s = copy.settings

/** The time format's sample line, as Testing Library reads it: its no-break space a plain one. */
const example = (pref: 'device' | '12h' | '24h') => s.timeExample(formatLocalTime('20:00', pref)).replace(/\s+/g, ' ')

const NEWER_TOAST = 'Got it. Logged.'

/** Another screen's toast (Today's "Logged"), which replaces whatever toast is showing. */
function NewerToast() {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast({ message: NEWER_TOAST })}>
      Show a newer toast
    </button>
  )
}

function renderSettings() {
  return render(
    <NowProvider value={NOW}>
      <ToastProvider>
        <SettingsScreen />
        <NewerToast />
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

/**
 * Spies on URL.createObjectURL and revokeObjectURL. jsdom has neither, so each is defined
 * for the test first and removed after it.
 */
function spyObjectUrls() {
  for (const name of ['createObjectURL', 'revokeObjectURL'] as const) {
    if (name in URL) continue
    Object.defineProperty(URL, name, { value: () => {}, configurable: true, writable: true })
    onTestFinished(() => {
      Reflect.deleteProperty(URL, name)
    })
  }
  return {
    create: vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup'),
    revoke: vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}),
  }
}

/** Each link click's download name and address; jsdom would try to navigate. */
function spyLinkClicks() {
  const clicked: { download: string; href: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ download: this.download, href: this.href })
  })
  return clicked
}

beforeEach(async () => {
  await resetDb()
  document.documentElement.removeAttribute('data-theme')
  config.donate = ''
  write.fail = false
  write.failBackup = false
  write.undoGate = null
  settingsWrite.fail = false
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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
    const urls = spyObjectUrls()
    const clicked = spyLinkClicks()
    await showSettings()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // the revoke's delay; IndexedDB keeps its own clock
    onTestFinished(() => {
      vi.useRealTimers()
    })

    await act(async () => fireEvent.click(button(s.saveBackup)))

    await vi.waitFor(() => expect(clicked).toEqual([{ download: 'tabs-meds-backup-2026-12-11.json', href: 'blob:backup' }]))
    const blob = urls.create.mock.calls[0][0] as Blob
    expect(blob.type).toBe('application/json')
    const parsed = parseBackup(await blob.text())
    expect(parsed.ok && parsed.summary).toEqual({ meds: 1, logs: 1, exportedAt: NOW })
    expect(urls.revoke).not.toHaveBeenCalled() // the download is still starting
    act(() => vi.advanceTimersByTime(1000))
    expect(urls.revoke).toHaveBeenCalledWith('blob:backup')
  })

  it('says so when a backup file could not be made, and downloads nothing', async () => {
    await seedPhone()
    const urls = spyObjectUrls()
    const clicked = spyLinkClicks()
    write.failBackup = true
    await showSettings()

    await act(async () => fireEvent.click(button(s.saveBackup)))

    const message = await screen.findByText(s.saveError)
    expect(message.closest('[role="status"]')).not.toBeNull()
    expect(urls.create).not.toHaveBeenCalled()
    expect(clicked).toEqual([])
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
    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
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

  it('shows the toast and its Undo at once, while the reminder server is still busy, and keeps the server calls in order', async () => {
    await seedPhone()
    const stall = gate()
    const spies = spyNotifier()
    spies.cancelSnooze.mockImplementation(() => stall.promise)
    spies.snooze.mockImplementation(() => stall.promise)
    spies.syncSchedule.mockImplementation(() => stall.promise)
    await showSettings()

    await act(async () => fireEvent.click(button(s.deleteAll)))

    expect(await screen.findByText(s.deleted)).toBeInTheDocument()
    expect(await db.meds.count()).toBe(0)

    await act(async () => fireEvent.click(button(copy.common.undo)))

    // Undo waits for the data only: the toast leaves and the med is back, the server still busy.
    await waitFor(() => expect(screen.queryByRole('button', { name: copy.common.undo })).toBeNull())
    expect(await db.meds.count()).toBe(1)
    expect(spies.snooze).not.toHaveBeenCalled() // the Undo's calls wait for the wipe's to finish

    await act(async () => stall.open())

    await waitFor(() => expect(spies.syncSchedule).toHaveBeenCalledTimes(2))
    const [wipeSync, undoSync] = spies.syncSchedule.mock.invocationCallOrder
    expect(spies.cancelSnooze.mock.invocationCallOrder.every((order) => order < wipeSync)).toBe(true)
    expect(spies.snooze.mock.invocationCallOrder.every((order) => order > wipeSync && order < undoSync)).toBe(true)
    expect(ids(spies.snooze)).toEqual(['phone-snooze-ahead'])
  })

  it('keeps Restore and Delete all data off until the current snoozes are read, so none is left on the server', async () => {
    await seedPhone()

    renderSettings()

    expect(button(s.restore)).toBeDisabled()
    expect(button(s.deleteAll)).toBeDisabled()
    await screen.findByText(s.reminderState.unsupported)
    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
  })

  it('puts the theme back when it could not be saved, and logs only the kind of error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await showSettings()
    settingsWrite.fail = true

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.themeDark })))

    await waitFor(() => expect(document.documentElement).not.toHaveAttribute('data-theme'))
    expect(logged).toHaveBeenCalledWith('Saving the setting failed:', 'Error')
    expect(await getSetting('theme')).toBe('system')
    expect(screen.getByRole('radio', { name: s.themeSystem })).toBeChecked()
  })

  it('keeps showing the stored time format when a new one could not be saved, and logs only the kind of error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await showSettings()
    settingsWrite.fail = true

    await act(async () => fireEvent.click(screen.getByRole('radio', { name: s.time24 })))

    await waitFor(() => expect(logged).toHaveBeenCalledWith('Saving the setting failed:', 'Error'))
    expect(await getSetting('timeFormat')).toBe('device')
    expect(screen.getByRole('radio', { name: s.timeDevice })).toBeChecked()
    expect(screen.getByText(example('device'))).toBeInTheDocument()
  })

  it('turns Restore and Delete all data back on when a newer toast replaces the Undo toast', async () => {
    await seedPhone()
    await showSettings()
    await act(async () => fireEvent.click(button(s.deleteAll)))
    await screen.findByText(s.deleted)
    expect(button(s.deleteAll)).toBeDisabled()

    await act(async () => fireEvent.click(button('Show a newer toast')))

    expect(await screen.findByText(NEWER_TOAST)).toBeInTheDocument()
    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
  })

  it('keeps both off while an Undo runs, even when a newer toast replaces its toast', async () => {
    const phone = await seedPhone()
    const held = gate()
    write.undoGate = held.promise
    await showSettings()
    await act(async () => fireEvent.click(button(s.deleteAll)))
    await screen.findByText(s.deleted)
    await act(async () => fireEvent.click(button(copy.common.undo)))

    await act(async () => fireEvent.click(button('Show a newer toast')))

    expect(await screen.findByText(NEWER_TOAST)).toBeInTheDocument()
    expect(button(s.restore)).toBeDisabled()
    expect(button(s.deleteAll)).toBeDisabled()

    await act(async () => held.open())

    await waitFor(() => expect(button(s.restore)).toBeEnabled())
    expect(button(s.deleteAll)).toBeEnabled()
    expect(await db.meds.toArray()).toEqual([phone.med])
  })

  it('shows the version, the source link, the privacy line, and no Donate row when there is no donate link', async () => {
    await showSettings()

    expect(screen.getByText(s.version(version))).toBeInTheDocument()
    expect(version).toBe('0.1.0') // phase 1's release: About reads "Version 0.1.0"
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

describe('Settings: keyboard shortcuts', () => {
  const k = copy.commands

  it('lists the shortcuts and opens the command menu, with a mouse or trackpad', async () => {
    stubMatchMedia([FINE_POINTER])
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64')
    const openMenu = vi.fn()
    render(
      <NowProvider value={NOW}>
        <ToastProvider>
          <OpenCommandMenu.Provider value={openMenu}>
            <SettingsScreen />
          </OpenCommandMenu.Provider>
        </ToastProvider>
      </NowProvider>,
    )
    const section = await screen.findByRole('region', { name: k.shortcutsHeading })
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      s.remindersHeading,
      s.displayHeading,
      k.shortcutsHeading,
      s.dataHeading,
      s.aboutHeading,
    ])
    const rows = within(section)
      .getAllByRole('term')
      .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`)
    expect(rows).toEqual([
      `${k.openMenu}: Ctrl+K`,
      `${k.goTo('Today')}: G then T`,
      `${k.goTo('Meds')}: G then M`,
      `${k.goTo('History')}: G then H`,
      `${k.goTo('Settings')}: G then S`,
      `${copy.common.medNew}: N`,
    ])
    const button = within(section).getByRole('button', { name: k.openMenu })
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K')
    fireEvent.click(button)
    expect(openMenu).toHaveBeenCalledTimes(1)
  })

  it('writes the menu shortcut as ⌘K on a Mac', async () => {
    stubMatchMedia([FINE_POINTER])
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    renderSettings()
    const section = await screen.findByRole('region', { name: k.shortcutsHeading })
    expect(within(section).getByText('⌘K')).toBeInTheDocument()
    expect(within(section).getByRole('button', { name: k.openMenu })).toHaveAttribute('aria-keyshortcuts', 'Meta+K')
  })

  it('has no shortcuts section on a touch screen', async () => {
    stubMatchMedia([])
    await showSettings()
    expect(screen.queryByRole('heading', { name: k.shortcutsHeading })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: k.openMenu })).not.toBeInTheDocument()
  })
})
