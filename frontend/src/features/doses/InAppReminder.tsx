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

/**
 * The in-app reminder (phase 1's only reminder; spec "In-app reminder"): while the page is
 * visible, a dose coming due or a snooze running out shows one calm Banner for its slot,
 * "Time for Metformin, 1 tablet." or "Time for your 1:00 PM meds", with Take and Snooze 10 min,
 * and a short vibration where the phone has one. No sound, ever.
 *
 * A trigger shows when the clock passes it while the page is visible: after the last time this
 * saw, at or before now. On start and on coming back to the page, that last time is now, so
 * nothing already past pops up (the missed-dose screen deals with those). Each slot and trigger
 * shows once. Mounted once in App, above every screen.
 */
export function InAppReminder(): JSX.Element | null {
  const route = useRoute()
  const day = useTodayDoses()
  const actions = useDoseActions(day)
  const [slotAt, setSlotAt] = useState<number | null>(null)
  const lastSeen = useRef<number | null>(null)
  const shown = useRef(new Set<string>())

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
    if (document.visibilityState !== 'visible') {
      lastSeen.current = null
      return
    }
    const since = lastSeen.current
    lastSeen.current = day.now
    if (since === null || day.now <= since) return
    const hit = passedTrigger(day, since, shown.current)
    if (hit === null) return
    setSlotAt(hit)
    navigator.vibrate?.(200)
  }, [day])

  const group = slotAt === null ? [] : day.ahead.filter((dose) => dose.slotAt === slotAt && isOpen(dose))
  if (group.length === 0 || QUIET_ROUTES.has(route.name)) return null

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
              setSlotAt(null)
              void actions.take(group)
            },
          },
          {
            label: copy.today.snooze,
            onPress: () => {
              setSlotAt(null)
              void actions.snooze(group)
            },
          },
        ]}
        onDismiss={() => setSlotAt(null)}
      />
    </div>
  )
}

/** A dose still to take: not logged, and Due now. */
function isOpen(dose: Dose): boolean {
  return dose.log === undefined && dose.status === 'due'
}

/**
 * The slot of the latest trigger in (since, now] that has not shown yet, marking it shown: a slot
 * coming due, or a snooze of one of its doses running out. Null when there is none.
 */
function passedTrigger(day: TodayData, since: number, shown: Set<string>): number | null {
  let hit: { slotAt: number; at: number } | null = null
  for (const dose of day.ahead) {
    if (!isOpen(dose)) continue
    const snoozes = day.snoozes.filter((snooze) => snooze.medId === dose.med.id && snooze.slotAt === dose.slotAt)
    for (const trigger of [dose.slotAt, ...snoozes.map((snooze) => snooze.fireAt)]) {
      if (trigger <= since || trigger > day.now) continue
      const key = `${dose.slotAt}|${trigger}`
      if (shown.has(key)) continue
      shown.add(key)
      if (hit === null || trigger > hit.at) hit = { slotAt: dose.slotAt, at: trigger }
    }
  }
  return hit?.slotAt ?? null
}
