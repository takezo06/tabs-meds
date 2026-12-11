import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, type JSX } from 'react'
import { nowForEvent } from '../../clock'
import { copy } from '../../copy'
import { getSetting, setSetting } from '../../data/settings'
import type { Med } from '../../domain/types'
import { Link } from '../../router'
import { Button } from '../../ui/Button'
import { useToast } from '../../ui/Toast'
import { errorKind } from '../doses/actions'
import { hasSchedule } from './firstSlot'
import { useReminderState } from './useReminderState'
import './reminders.css'

const r = copy.reminders
const HIDE_FOR_MS = 7 * 24 * 60 * 60_000

/**
 * Today's one calm line when reminders can't reach this phone while Tabs is closed (R116):
 * "Reminders are off · Turn on", and Hide ("Hide for a week" to screen readers). Only when they are off, blocked or need the
 * app installed, and some med has a time to remind of; never for a browser that can't do it at
 * all (it would nag about something nobody can fix), and nothing until the state and the stored
 * "hidden until" are known, so it never flashes.
 */
export function RemindersOff({ meds, now }: { meds: readonly Med[]; now: number }): JSX.Element | null {
  const state = useReminderState()
  const hiddenUntil = useLiveQuery(() => getSetting('remindersHiddenUntil'))
  const toast = useToast()
  const root = useRef<HTMLDivElement>(null)

  const off = state === 'off' || state === 'denied' || state === 'needsInstall'
  if (!off || hiddenUntil === undefined || hiddenUntil >= now || !meds.some(hasSchedule)) return null

  async function hide() {
    // The line goes away with this button: focus goes to the screen's heading, not to the page.
    const heading = root.current?.closest('main')?.querySelector<HTMLElement>('h1')
    try {
      await setSetting('remindersHiddenUntil', nowForEvent() + HIDE_FOR_MS)
    } catch (error) {
      console.error('Hiding the reminders line failed:', errorKind(error))
      toast({ message: r.saveFailed })
      return
    }
    heading?.focus()
  }

  return (
    <div className="reminders-off" ref={root}>
      <p className="reminders-off-text">
        {r.offLine}
        <span aria-hidden="true"> {r.separator}</span>
      </p>
      <Link to={{ name: 'reminders' }} className="reminders-link">
        {r.turnOnShort}
      </Link>
      <Button variant="quiet" onPress={() => void hide()}>
        {/* "Hide" on screen; "Hide for a week" to screen readers, whole, so the name never
            depends on how a browser joins a space across elements. */}
        <span aria-hidden="true">{r.hide}</span>
        <span className="visually-hidden">{r.hideName}</span>
      </Button>
    </div>
  )
}
