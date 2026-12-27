import { errorKind } from '@tabs-meds/shared'
import { useEffect, useRef, useState, type JSX } from 'react'
import { copy } from '../copy'
import { getSetting, setSetting } from '../data/settings'
import { formatAmount, formatTime, lookLabel } from '../text/format'
import type { Dose } from '../domain/types'
import { useDoseActions } from '../features/doses/actions'
import { usePressGuard } from '../features/doses/pressGuard'
import { useMissedDoses } from '../features/doses/useMissed'
import { isAt, navigate, parsePath } from '../router'
import { Button } from '../ui/Button'
import { IconCheck, IconSkip } from '../ui/icons'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { StatusChip } from '../ui/StatusChip'
import { useEnterOnChange } from '../ui/useEnterOnChange'
import './missed.css'
import { doseKey } from '../domain/doses'

const keyOf = (dose: Dose): string => doseKey(dose.med.id, dose.slotAt)

/**
 * R89, R90: "reviewed" means the misses that were listed, not the clock. Moves missedReviewedUntil up
 * to the latest slot among them, but to just before the earliest dose still Due now (in its hour or
 * snoozed): that one is asked about once it turns Missed, even when a later dose was listed, and a
 * listed dose may then be asked again (better than hiding one). Never back; nothing listed, no change.
 */
async function reviewUpTo(listed: Dose[], earliestOpen: number | null): Promise<void> {
  if (listed.length === 0) return
  const latest = Math.max(...listed.map((dose) => dose.slotAt))
  const mark = earliestOpen === null ? latest : Math.min(latest, earliestOpen - 1)
  if (mark > (await getSetting('missedReviewedUntil'))) await setSetting('missedReviewedUntil', mark)
}
const TODAY = { name: 'today' } as const
const MISSED = { name: 'missed' } as const
/** Back to Today, in place of this screen in the history: Back from Today never returns to it, emptied (E). */
const backToToday = () => navigate(TODAY, { replace: true })

/**
 * The missed-dose screen (DESIGN.md §4, kit "Missed dose"): the doses missed in the last 24 hours,
 * one at a time, oldest first. Take it now, Skip this dose, or Review later. Leaving it any way
 * counts as Review later: the misses it listed are not asked about again; a dose that turns Missed
 * later is, even one that was Due now when the screen was left (R89).
 */
export function MissedScreen(): JSX.Element {
  const data = useMissedDoses()
  const actions = useDoseActions(data)
  const root = useRef<HTMLDivElement>(null)
  const listed = useRef({ missed: data.missed, earliestOpen: data.earliestOpen })

  useEffect(() => {
    listed.current = { missed: data.missed, earliestOpen: data.earliestOpen }
  })

  // Leaving, by Review later, the back link, a finished list or the browser's back, stores the review.
  useEffect(
    () => () => {
      // Still on /missed: not a leave (StrictMode trying the cleanup in development).
      if (parsePath(location.pathname).name === 'missed') return
      reviewUpTo(listed.current.missed, listed.current.earliestOpen).catch((error: unknown) => {
        console.error('Saving the missed-dose review failed:', errorKind(error))
      })
    },
    [],
  )

  // Every dose asked about since the screen opened, for "2 of 3" while the list itself shrinks.
  const keys = data.missed.map(keyOf)
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  if (keys.some((key) => !seen.has(key))) setSeen(new Set([...seen, ...keys]))

  const current: Dose | undefined = data.missed[0]
  const currentKey = current === undefined ? null : keyOf(current)
  // R120: once an answer shows, the next dose takes this one's place: a tap just then is not for it.
  const settled = usePressGuard(currentKey)
  const allAnswered = !data.loading && current === undefined && seen.size > 0

  // After the last one, back to Today; its toast stays (it lives in App). Not if the person
  // left meanwhile (the browser's back): the screen may still show while the cross-fade starts.
  useEffect(() => {
    if (allAnswered && isAt(MISSED)) backToToday()
  }, [allAnswered])

  // Page's back link goes to Today in place of this screen too (E). A plain click only: a new tab or
  // window stays the browser's. Caught before the link's own handler, which then leaves it alone.
  useEffect(() => {
    const node = root.current
    if (node === null) return
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (!(event.target instanceof Element) || event.target.closest('.page-back') === null) return
      event.preventDefault()
      backToToday()
    }
    node.addEventListener('click', onClick, { capture: true })
    return () => node.removeEventListener('click', onClick, { capture: true })
  }, [])

  // The next dose takes the place of the one answered: its heading takes focus, so it is announced.
  const shownKey = useRef<string | null>(null)
  useEffect(() => {
    const before = shownKey.current
    shownKey.current = currentKey
    if (before !== null && currentKey !== null && before !== currentKey) {
      root.current?.querySelector<HTMLElement>('h1')?.focus()
    }
  }, [currentKey])

  // It comes from the right, as a next step does; the first one and the end of the list don't move.
  useEnterOnChange(root, currentKey, (before, after) => (before === null || after === null ? null : { x: 28 }))

  // Item 4 (P1): after a navigation here (the redirect from Today), focus must land on a heading
  // that already names the dose: one that first read the loading title would be announced as that.
  // So while loading, the screen has no heading at all (an exception to the shell's "heading on the
  // first render" rule): App then focuses <main>, and the heading takes focus from it once the
  // doses are in. On a first load App focuses nothing, and neither does this.
  const focusOnLoad = useRef(true)
  useEffect(() => {
    if (data.loading || !focusOnLoad.current) return
    focusOnLoad.current = false
    const main = root.current?.closest('main')
    if (main && document.activeElement === main) root.current?.querySelector<HTMLElement>('h1')?.focus()
  }, [data.loading])

  if (data.loading) return <div className="missed" ref={root} />

  if (current === undefined) {
    return (
      <div className="missed" ref={root}>
        <Page title={copy.missed.title} back={TODAY}>
          {allAnswered ? null : (
            <div className="missed-empty">
              <p>{copy.missed.nothingToReview}</p>
              <Button variant="primary" onPress={backToToday}>
                {copy.missed.backToToday}
              </Button>
            </div>
          )}
        </Page>
      </div>
    )
  }

  const total = seen.size
  const position = total - data.missed.length + 1
  const { med } = current
  const busy = actions.isTaking(current)
  const amount = formatAmount(med.amount, med.unit)

  return (
    <div className="missed" ref={root}>
      <Page
        title={copy.missed.youMissed(formatTime(current.slotAt, data.tz, data.timeFormat))}
        eyebrow={total > 1 ? copy.missed.position(position, total) : undefined}
        back={TODAY}
      >
        <p className="missed-status">
          <StatusChip status="missed" />
        </p>
        <p className="missed-question">{copy.missed.question}</p>
        <div className="missed-med">
          <MedIcon look={med.look} label={lookLabel(med.look, med.unit)} size={48} />
          <div className="missed-med-text">
            <p className="missed-med-name" translate="no">
              {med.name}
            </p>
            <p className="missed-med-amount">{med.note ? `${amount} · ${med.note}` : amount}</p>
          </div>
        </div>
        <div className="missed-foot">
          <p className="missed-help">{copy.missed.notSure}</p>
          <div className="missed-actions">
            <Button variant="primary" size="large" onPress={settled(() => void actions.log(current, 'taken', data.now))} isDisabled={busy}>
              <IconCheck />
              {copy.missed.take}
            </Button>
            <Button variant="secondary" size="large" onPress={settled(() => void actions.log(current, 'skipped', data.now))} isDisabled={busy}>
              <IconSkip />
              {copy.missed.skip}
            </Button>
            <Button variant="quiet" onPress={settled(backToToday)}>
              {copy.missed.reviewLater}
            </Button>
          </div>
        </div>
      </Page>
    </div>
  )
}
