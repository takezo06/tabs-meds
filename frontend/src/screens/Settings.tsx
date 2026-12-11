import { useEffect, useId, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react'
import { FileTrigger } from 'react-aria-components'
import { version } from '../../package.json'
import { deviceTimeZone, useNow } from '../clock'
import { DONATE_URL, SOURCE_URL } from '../config'
import { copy } from '../copy'
import { makeBackup, parseBackup, replaceAllData, type ParsedBackup } from '../data/backup'
import { setSetting, useSetting } from '../data/settings'
import { useSnoozes } from '../data/snoozes'
import { todayDate } from '../domain/doses'
import { formatLocalTime, formatShortDate } from '../domain/format'
import type { Settings, Snooze } from '../domain/types'
import { useNotifier, type Notifier, type ReminderState } from '../notify/notifier'
import { Button } from '../ui/Button'
import { ChoiceGroup, type Choice } from '../ui/ChoiceGroup'
import { IconAlert } from '../ui/icons'
import { Page } from '../ui/Page'
import { applyTheme } from '../ui/theme'
import { useToast } from '../ui/Toast'
import './settings.css'

const s = copy.settings

const THEMES: readonly Choice<Settings['theme']>[] = [
  { value: 'system', label: s.themeSystem, description: s.themeSystemNote },
  { value: 'light', label: s.themeLight },
  { value: 'dark', label: s.themeDark },
]

const TIME_FORMATS: readonly Choice<Settings['timeFormat']>[] = [
  { value: 'device', label: s.timeDevice },
  { value: '12h', label: s.time12 },
  { value: '24h', label: s.time24 },
]

/** The sample time under Time format: 8 in the evening, "8:00 PM" or "20:00". */
const SAMPLE_TIME = '20:00'

/** How long a saved backup's object URL lives: long enough for any browser to start the download. */
const REVOKE_AFTER_MS = 1000

// Restore and Delete all data are off from the press until that toast closes, so a
// second replace can never take the first one's Undo off the screen (rulings R38, R40).
// Kept outside the screen: the toast, and its Undo, outlive it.
let replacing = false
const replacingListeners = new Set<() => void>()

function setReplacing(value: boolean): void {
  replacing = value
  for (const listener of replacingListeners) listener()
}

function subscribeReplacing(listener: () => void): () => void {
  replacingListeners.add(listener)
  return () => replacingListeners.delete(listener)
}

const useReplacing = (): boolean => useSyncExternalStore(subscribeReplacing, () => replacing)

/** The notifier's state, once it has answered; null until then. */
function useReminderState(notifier: Notifier): ReminderState | null {
  const [state, setState] = useState<ReminderState | null>(null)
  useEffect(() => {
    let current = true
    void notifier.state().then((next) => {
      if (current) setState(next)
    })
    return () => {
      current = false
    }
  }, [notifier])
  return state
}

/**
 * Tells the reminder server that the local snoozes changed from `gone` to `kept`: each
 * gone one is cancelled, each kept one still ahead of `now` is sent, then the schedule.
 * A failure here is only logged: the data has changed either way, and its toast and
 * Undo must still show.
 */
async function mirrorSnoozes(notifier: Notifier, gone: Snooze[], kept: Snooze[], now: number): Promise<void> {
  try {
    await Promise.all(gone.map((snooze) => notifier.cancelSnooze(snooze.id)))
    await Promise.all(kept.filter((snooze) => snooze.fireAt > now).map((snooze) => notifier.snooze(snooze)))
    await notifier.syncSchedule()
  } catch (error) {
    console.error('Reminder sync failed:', error instanceof Error ? error.name : typeof error)
  }
}

/** Downloads `text` as a JSON file named `name`. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
}

/** A section with its own heading, which names it for screen readers. */
function Section({ heading, children }: { heading: string; children: ReactNode }): JSX.Element {
  const id = useId()
  return (
    <section className="settings-section" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      {children}
    </section>
  )
}

/** A link that opens in a new tab, and says so to screen readers. */
function OutLink({ href, children }: { href: string; children: string }): JSX.Element {
  return (
    <a className="settings-link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> {s.newTab}</span>
    </a>
  )
}

export function SettingsScreen(): JSX.Element {
  const now = useNow()
  const notifier = useNotifier()
  const toast = useToast()
  const theme = useSetting('theme')
  const timeFormat = useSetting('timeFormat')
  const reminderState = useReminderState(notifier)
  const busy = useReplacing()
  const [problem, setProblem] = useState<string | null>(null)

  // The latest clock and snoozes, for the steps that run after an await, and for Undo.
  const latest = useRef({ now, snoozes: [] as Snooze[] })
  const snoozes = useSnoozes()
  useEffect(() => {
    latest.current = { now, snoozes: snoozes ?? latest.current.snoozes }
  }, [now, snoozes])

  const chooseTheme = (next: Settings['theme']) => {
    applyTheme(next)
    void setSetting('theme', next)
  }

  const saveBackup = async () => {
    setProblem(null)
    try {
      const backup = await makeBackup(now)
      download(`tabs-meds-backup-${todayDate(now, deviceTimeZone())}.json`, JSON.stringify(backup))
    } catch {
      setProblem(s.saveError)
    }
  }

  /**
   * Replaces all data with the backup, or wipes it (null), then shows the toast whose
   * Undo puts everything back. The reminder server follows each way.
   */
  const replace = async (backup: Extract<ParsedBackup, { ok: true }> | null) => {
    const before = latest.current.snoozes
    const after = backup?.backup.snoozes ?? []
    let undo: () => Promise<void>
    try {
      undo = await replaceAllData(backup?.backup ?? null)
    } catch {
      setProblem(backup === null ? s.deleteError : s.restoreError)
      setReplacing(false)
      return
    }
    await mirrorSnoozes(notifier, before, after, latest.current.now)
    const tz = deviceTimeZone()
    toast({
      message:
        backup === null
          ? s.deleted
          : s.restored(
              backup.summary.meds,
              backup.summary.logs,
              formatShortDate(todayDate(backup.summary.exportedAt, tz), todayDate(latest.current.now, tz)),
            ),
      undo: async () => {
        await undo()
        await mirrorSnoozes(notifier, after, before, latest.current.now)
      },
      persistent: true,
      onClose: () => setReplacing(false),
    })
  }

  const restore = async (files: FileList | null) => {
    const file = files?.[0]
    if (file === undefined || replacing) return
    setProblem(null)
    setReplacing(true)
    let parsed: ParsedBackup
    try {
      parsed = parseBackup(await file.text())
    } catch {
      parsed = { ok: false, reason: 'not_json' } // the file could not be read at all
    }
    if (!parsed.ok) {
      setProblem(s.restoreFailed[parsed.reason])
      setReplacing(false)
      return
    }
    await replace(parsed)
  }

  const deleteAll = async () => {
    if (replacing) return
    setProblem(null)
    setReplacing(true)
    await replace(null)
  }

  return (
    <Page title={s.title}>
      <Section heading={s.remindersHeading}>
        <p className="settings-line">{reminderState === null ? null : s.reminderState[reminderState]}</p>
      </Section>

      <Section heading={s.displayHeading}>
        <div className="settings-fields">
          <ChoiceGroup label={s.theme} value={theme} onChange={chooseTheme} options={THEMES} />
          <div className="settings-field">
            <ChoiceGroup
              label={s.timeFormat}
              value={timeFormat}
              onChange={(next) => void setSetting('timeFormat', next)}
              options={TIME_FORMATS}
            />
            <p className="settings-example" aria-live="polite">
              {s.timeExample(formatLocalTime(SAMPLE_TIME, timeFormat))}
            </p>
          </div>
        </div>
      </Section>

      <Section heading={s.dataHeading}>
        <p className="settings-line">{s.dataNote}</p>
        <div className="settings-actions">
          <Button variant="secondary" onPress={() => void saveBackup()}>
            {s.saveBackup}
          </Button>
          <FileTrigger acceptedFileTypes={['.json', 'application/json']} onSelect={(files) => void restore(files)}>
            {/* FileTrigger opens the file picker on press. */}
            <Button variant="secondary" isDisabled={busy} onPress={() => {}}>
              {s.restore}
            </Button>
          </FileTrigger>
        </div>
        {/* Always on the page, so screen readers announce a message as it appears in it. */}
        <div role="status" className="settings-status">
          {problem === null ? null : (
            <p className="field-error">
              <IconAlert />
              {problem}
            </p>
          )}
        </div>
        <div className="settings-danger">
          <Button variant="danger" isDisabled={busy} onPress={() => void deleteAll()}>
            {s.deleteAll}
          </Button>
        </div>
      </Section>

      <Section heading={s.aboutHeading}>
        <p className="settings-line">{s.version(version)}</p>
        <ul className="settings-links">
          <li>
            <OutLink href={SOURCE_URL}>{s.source}</OutLink>
          </li>
          {DONATE_URL === '' ? null : (
            <li>
              <OutLink href={DONATE_URL}>{s.donate}</OutLink>
            </li>
          )}
        </ul>
        <p className="settings-line">{s.privacy}</p>
      </Section>
    </Page>
  )
}
