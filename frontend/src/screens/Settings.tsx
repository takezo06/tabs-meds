import { errorKind } from '@tabs-meds/shared'
import { useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react'
import { FileTrigger, Keyboard } from 'react-aria-components'
import { version } from '../../package.json'
import { signOut } from '../account/session'
import { accountsEnabled, getAccount, useAccount } from '../account/store'
import { deviceTimeZone, useNow } from '../clock'
import { DONATE_URL, SOURCE_URL } from '../config'
import { copy } from '../copy'
import { makeBackup, parseBackup, replaceAllData, type ParsedBackup } from '../data/backup'
import { getSetting, setSetting, useSetting } from '../data/settings'
import { useSnoozes } from '../data/snoozes'
import { todayDate } from '../domain/doses'
import { formatLocalTime, formatShortDate } from '../text/format'
import type { Settings, Snooze } from '../domain/types'
import { AccountSetting } from '../features/account/AccountSetting'
import { ariaKeyshortcuts, formatShortcut, isMacLike, SHORTCUTS, type Shortcut } from '../features/commands/keys'
import { OpenCommandMenu } from '../features/commands/openMenu'
import { RemindersSetting } from '../features/reminders/RemindersSetting'
import { useNotifier, type Notifier } from '../notify/notifier'
import { Button } from '../ui/Button'
import { ChoiceGroup, type Choice } from '../ui/ChoiceGroup'
import { IconAlert } from '../ui/icons'
import { Page } from '../ui/Page'
import { fadeToTheme } from '../ui/theme'
import { useToast } from '../ui/Toast'
import { FINE_POINTER, useMediaQuery } from '../ui/useMediaQuery'
import './settings.css'
import { download } from '../lib/download'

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

/**
 * Tells the reminder server that the local snoozes changed from `gone` to `kept`: each
 * gone one is cancelled, each kept one still ahead of `now` is sent, then the schedule.
 * A failure here is only logged: the data has changed either way.
 */
async function mirrorSnoozes(notifier: Notifier, gone: Snooze[], kept: Snooze[], now: number): Promise<void> {
  try {
    await Promise.all(gone.map((snooze) => notifier.cancelSnooze(snooze.id)))
    await Promise.all(kept.filter((snooze) => snooze.fireAt > now).map((snooze) => notifier.snooze(snooze)))
    await notifier.syncSchedule()
  } catch (error) {
    console.error('Reminder sync failed:', errorKind(error))
  }
}

// Every mirror waits for the one before it, so a quick Undo's cancels never reach the
// server before the sends of the replace it undoes. Each step catches its own errors
// (mirrorSnoozes), so one failure never stops the ones after it.
let mirroring: Promise<void> = Promise.resolve()

/**
 * Queues a mirror (see mirrorSnoozes) and returns at once: a toast and its Undo never
 * wait for the reminder server, which may be slow or offline.
 */
function queueMirror(notifier: Notifier, gone: Snooze[], kept: Snooze[], now: () => number): void {
  mirroring = mirroring.then(() => mirrorSnoozes(notifier, gone, kept, now()))
}

/**
 * Saves a setting. A failed write is logged by its kind only (never the value) and
 * `undo` runs, to put back what the page showed. The radio itself shows the stored value.
 */
function saveSetting<K extends 'theme' | 'timeFormat'>(key: K, value: Settings[K], undo: () => void = () => {}): void {
  setSetting(key, value).catch((error: unknown) => {
    console.error('Saving the setting failed:', errorKind(error))
    undo()
  })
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

const k = copy.commands

/** The shortcuts Settings lists, in the order it lists them (keys.ts has them all). */
const SHORTCUT_ROWS: readonly { label: string; shortcut: Shortcut }[] = [
  { label: k.openMenu, shortcut: SHORTCUTS.menu },
  { label: k.goTo(copy.nav.today), shortcut: SHORTCUTS.today },
  { label: k.goTo(copy.nav.meds), shortcut: SHORTCUTS.meds },
  { label: k.goTo(copy.nav.history), shortcut: SHORTCUTS.history },
  { label: k.goTo(copy.nav.people), shortcut: SHORTCUTS.people },
  { label: k.goTo(copy.nav.settings), shortcut: SHORTCUTS.settings },
  { label: copy.common.medNew, shortcut: SHORTCUTS.medNew },
]

/**
 * Keyboard shortcuts, on a computer with a mouse or trackpad only (a phone's screen stays as it
 * was; the shortcuts themselves work with any keyboard): each one, and a button that opens the
 * command menu.
 */
function KeyboardShortcuts(): JSX.Element {
  const openMenu = useContext(OpenCommandMenu)
  const signedIn = Boolean(useAccount())
  const mac = isMacLike()
  return (
    <Section heading={k.shortcutsHeading}>
      <dl className="settings-shortcuts list-card">
        {SHORTCUT_ROWS.filter(({ shortcut }) => signedIn || shortcut !== SHORTCUTS.people).map(({ label, shortcut }) => (
          <div key={label} className="settings-shortcut">
            <dt>{label}</dt>
            <dd>
              <Keyboard className="settings-keys">{formatShortcut(shortcut, mac)}</Keyboard>
            </dd>
          </div>
        ))}
      </dl>
      <p className="settings-line">{k.shortcutsNote}</p>
      <div className="settings-actions">
        <Button variant="secondary" onPress={() => openMenu?.()} keyshortcuts={ariaKeyshortcuts(SHORTCUTS.menu, mac)}>
          {k.openMenu}
        </Button>
      </div>
    </Section>
  )
}

export function SettingsScreen(): JSX.Element {
  const now = useNow()
  const notifier = useNotifier()
  const toast = useToast()
  const theme = useSetting('theme')
  const timeFormat = useSetting('timeFormat')
  const replacingNow = useReplacing()
  const [problem, setProblem] = useState<string | null>(null)
  const keyboardHints = useMediaQuery(FINE_POINTER)
  const signedIn = Boolean(useAccount())

  // The latest clock and snoozes, for the steps that run after an await, and for Undo.
  const latest = useRef({ now, snoozes: [] as Snooze[] })
  const snoozes = useSnoozes()
  useEffect(() => {
    latest.current = { now, snoozes: snoozes ?? latest.current.snoozes }
  }, [now, snoozes])
  // Off until the current snoozes are read, so a replace cancels every one of them on
  // the server; and from a replace until its toast is gone and its Undo has finished.
  const busy = replacingNow || snoozes === undefined

  const chooseTheme = (next: Settings['theme']) => {
    const previous = theme
    fadeToTheme(next)
    // Not saved: back to the theme that is stored (or, if even that can't be read, the one shown before).
    saveSetting('theme', next, () => void getSetting('theme').then(fadeToTheme, () => fadeToTheme(previous)))
  }

  const saveBackup = async () => {
    setProblem(null)
    try {
      const backup = await makeBackup(now)
      download(new Blob([JSON.stringify(backup)], { type: 'application/json' }), `tabs-meds-backup-${todayDate(now, deviceTimeZone())}.json`)
    } catch {
      setProblem(s.saveError)
    }
  }

  /**
   * Replaces all data with the backup, or wipes it (null), then shows the toast whose
   * Undo puts everything back. The reminder server follows each way. `wasSignedIn`: a wipe that
   * signed the device out first, which its toast says.
   */
  const replace = async (backup: Extract<ParsedBackup, { ok: true }> | null, wasSignedIn = false) => {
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
    queueMirror(notifier, before, after, () => latest.current.now)
    const tz = deviceTimeZone()
    // Free again once the toast has gone and no Undo of it is running: a newer toast can
    // replace this one mid-Undo, and a second replace must not overlap that Undo's write.
    let closed = false
    let undoing = false
    const release = () => {
      if (closed && !undoing) setReplacing(false)
    }
    toast({
      message:
        backup === null
          ? wasSignedIn
            ? s.deletedSignedIn
            : s.deleted
          : s.restored(
              backup.summary.meds,
              backup.summary.logs,
              formatShortDate(todayDate(backup.summary.exportedAt, tz), todayDate(latest.current.now, tz)),
            ),
      undo: async () => {
        undoing = true
        try {
          await undo()
          queueMirror(notifier, after, before, () => latest.current.now)
        } finally {
          undoing = false
          release()
        }
      },
      persistent: true,
      onClose: () => {
        closed = true
        release()
      },
    })
  }

  const restore = async (files: FileList | null) => {
    const file = files?.[0]
    if (file === undefined || replacing || snoozes === undefined) return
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
    if (replacing || snoozes === undefined) return
    setProblem(null)
    setReplacing(true)
    // Signed out first, whatever the account's state: what sync last agreed on must not outlive the
    // data, or the next sign-in would read the empty tables as "everything was deleted".
    let wasSignedIn: boolean
    try {
      wasSignedIn = (await getAccount()) !== undefined
      if (wasSignedIn) await signOut()
    } catch {
      setProblem(s.deleteError)
      setReplacing(false)
      return
    }
    await replace(null, wasSignedIn)
  }

  return (
    <Page title={s.title}>
      {accountsEnabled() ? (
        <Section heading={copy.account.heading}>
          <AccountSetting />
        </Section>
      ) : null}

      <Section heading={s.remindersHeading}>
        <RemindersSetting />
      </Section>

      <Section heading={s.displayHeading}>
        <div className="settings-fields">
          <ChoiceGroup label={s.theme} value={theme} onChange={chooseTheme} options={THEMES} />
          <div className="settings-field">
            <ChoiceGroup
              label={s.timeFormat}
              value={timeFormat}
              onChange={(next) => saveSetting('timeFormat', next)}
              options={TIME_FORMATS}
            />
            <p className="settings-example" aria-live="polite">
              {s.timeExample(formatLocalTime(SAMPLE_TIME, timeFormat))}
            </p>
          </div>
        </div>
      </Section>

      {keyboardHints ? <KeyboardShortcuts /> : null}

      <Section heading={s.dataHeading}>
        <p className="settings-line">{signedIn ? s.dataNoteSignedIn : s.dataNote}</p>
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
        <ul className="settings-links list-card">
          <li>
            <OutLink href={SOURCE_URL}>{s.source}</OutLink>
          </li>
          {DONATE_URL === '' ? null : (
            <li>
              <OutLink href={DONATE_URL}>{s.donate}</OutLink>
            </li>
          )}
        </ul>
        <p className="settings-line">{signedIn ? s.privacySignedIn : s.privacy}</p>
      </Section>
    </Page>
  )
}
