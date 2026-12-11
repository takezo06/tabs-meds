import { useEffect, useRef, useState, type JSX } from 'react'
import { copy } from '../../copy'
import { formatAmount, formatTime } from '../../domain/format'
import type { Dose } from '../../domain/types'
import { useRoute } from '../../router'
import { Banner } from '../../ui/Banner'
import { useDoseActions } from './actions'
import { useTodayDoses, type TodayData } from './useToday'
import './doses.css'

/** Screens the banner never covers: the med form, mid-task, and the missed-dose screen, which asks already. */
const QUIET_ROUTES = new Set(['medNew', 'medEdit', 'missed'])

/** A reminder waiting to show: its slot, and the time (slot or snooze end) that brought it. */
type Trigger = { slotAt: number; at: number }

/**
 * The in-app reminder (phase 1's only reminder; spec "In-app reminder"): while the page is
 * visible, a dose coming due or a snooze running out shows one calm Banner for its slot,
 * "Time for Metformin, 1 tablet." or "Time for your 1:00 PM meds", with Take and Snooze 10 min,
 * and a short vibration where the phone has one. No sound, ever.
 *
 * A trigger counts when the clock passes it while the page is visible on a screen that allows
 * reminders: after the last time this saw, at or before now. On start, on coming back to the page
 * and on leaving a quiet screen, that last time is now, so nothing already past pops up (the
 * missed-dose screen deals with those). One banner at a time: the others wait in trigger order and
 * show, each with its vibration, after Take, Snooze or Close (B). A new one never replaces the open
 * one. Each slot and trigger shows once. Mounted once in App, above every screen.
 */
export function InAppReminder(): JSX.Element | null {
  const route = useRoute()
  const quiet = QUIET_ROUTES.has(route.name)
  const day = useTodayDoses()
  const actions = useDoseActions(day)
  const [queue, setQueue] = useState<Trigger[]>([])
  const lastSeen = useRef<number | null>(null)
  const shown = useRef(new Set<string>())
  const buzzed = useRef<string | null>(null)

  // Hidden: whatever comes due meanwhile is not a reminder once the page is back.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') lastSeen.current = null
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  useEffect(() => {
    if (day.loading) return
    // A quiet screen is like a hidden page (A): nothing comes due there, now or later.
    if (quiet || document.visibilityState !== 'visible') {
      lastSeen.current = null
      return
    }
    const since = lastSeen.current
    lastSeen.current = day.now
    if (since === null || day.now <= since) return
    const passed = passedTriggers(day, since, shown.current)
    if (passed.length > 0) setQueue((waiting) => [...waiting, ...passed.filter((hit) => !waiting.some((each) => each.slotAt === hit.slotAt))])
  }, [day, quiet])

  const groupOf = (slotAt: number) => day.ahead.filter((dose) => dose.slotAt === slotAt && isOpen(dose))
  // The first that still has a dose to take (one taken elsewhere meanwhile drops out).
  const current = queue.find((trigger) => groupOf(trigger.slotAt).length > 0) ?? null
  const currentKey = current === null || quiet ? null : `${current.slotAt}|${current.at}`

  // Each banner vibrates once, when it first shows.
  useEffect(() => {
    if (currentKey === null || buzzed.current === currentKey) return
    buzzed.current = currentKey
    navigator.vibrate?.(200)
  }, [currentKey])

  if (current === null || quiet) return null
  const group = groupOf(current.slotAt)
  /** Done with this banner: it and any that lost their doses meanwhile leave the queue. */
  const next = () => setQueue((waiting) => waiting.filter((each) => each !== current && groupOf(each.slotAt).length > 0))

  const first = group[0]
  const title =
    group.length === 1
      ? copy.today.timeFor(first.med.name, formatAmount(first.med.amount, first.med.unit))
      : copy.today.timeForGroup(formatTime(first.slotAt, day.tz, day.timeFormat))

  return (
    <div className="reminder">
      <Banner
        title={title}
        actions={[
          {
            label: copy.today.take,
            variant: 'primary',
            onPress: () => {
              next()
              void actions.take(group)
            },
          },
          {
            label: copy.today.snooze,
            onPress: () => {
              next()
              void actions.snooze(group)
            },
          },
        ]}
        onDismiss={next}
      />
    </div>
  )
}

/** A dose still to take: not logged, and Due now. */
function isOpen(dose: Dose): boolean {
  return dose.log === undefined && dose.status === 'due'
}

/**
 * The triggers in (since, now] that have not shown yet, one per slot (its latest), in trigger
 * order, marking them shown: a slot coming due, or a snooze of one of its doses running out.
 */
function passedTriggers(day: TodayData, since: number, shown: Set<string>): Trigger[] {
  const bySlot = new Map<number, Trigger>()
  for (const dose of day.ahead) {
    if (!isOpen(dose)) continue
    const snoozes = day.snoozes.filter((snooze) => snooze.medId === dose.med.id && snooze.slotAt === dose.slotAt)
    for (const at of [dose.slotAt, ...snoozes.map((snooze) => snooze.fireAt)]) {
      if (at <= since || at > day.now) continue
      const key = `${dose.slotAt}|${at}`
      if (shown.has(key)) continue
      shown.add(key)
      const held = bySlot.get(dose.slotAt)
      if (held === undefined || at > held.at) bySlot.set(dose.slotAt, { slotAt: dose.slotAt, at })
    }
  }
  return [...bySlot.values()].sort((a, b) => a.at - b.at || a.slotAt - b.slotAt)
}
