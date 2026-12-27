import { useEffect, useId, useRef, useState, type JSX, type ReactNode, type Ref } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { restartMed, useMeds } from '../data/meds'
import type { Undo } from '../data/snoozes'
import { useSetting } from '../data/settings'
import { formatAmount, scheduleSummary } from '../text/format'
import type { Med } from '../domain/types'
import { ariaKeyshortcuts, SHORTCUTS } from '../features/commands/keys'
import { logWriteFailure } from '../features/medform/actions'
import { afterWrite, undoWith } from '../features/reminders/queue'
import { useNotifier } from '../notify/notifier'
import { Link, navigate, pathOf } from '../router'
import { Button } from '../ui/Button'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { SkeletonBlock, SkeletonGroup } from '../ui/Skeleton'
import { useToast } from '../ui/Toast'
import { useChangeCount } from '../ui/useChangeCount'
import { useDelayed } from '../ui/useDelayed'
import './meds.css'

const t = copy.meds

/** The current period: the last one (a med always has one). */
const currentOf = (med: Med) => med.periods[med.periods.length - 1]

const byName = (a: Med, b: Med) => a.name.localeCompare(b.name)

/**
 * The Meds tab: Add a med at the top, then the meds in three sections (Active, As
 * needed, Finished), each sorted by name and shown only when it has a med. Each row
 * opens the med's edit page; a finished one also has Restart beside it.
 */
export function MedsScreen(): JSX.Element {
  const meds = useMeds()
  const showSkeleton = useDelayed(meds === undefined)
  const list = useRef<HTMLDivElement>(null)
  // A med just restarted from its row: its Restart is gone, so focus follows the med to Active.
  const restarted = useRef<string | null>(null)
  const setRestarted = (id: string) => {
    restarted.current = id
  }

  // Once the list shows the med as active again (the live query has caught up).
  useEffect(() => {
    const id = restarted.current
    if (id === null || meds?.find((med) => med.id === id)?.status !== 'active') return
    restarted.current = null
    list.current?.querySelector<HTMLElement>(`a[href="${pathOf({ name: 'medEdit', id })}"]`)?.focus()
  }, [meds])

  const add = (
    <Button variant="primary" onPress={() => navigate({ name: 'medNew' })} keyshortcuts={ariaKeyshortcuts(SHORTCUTS.medNew, false)}>
      {t.addMed}
    </Button>
  )

  if (meds !== undefined && meds.length === 0) {
    return (
      <Page title={t.title} busy={false}>
        <div className="meds-empty">
          <p>{t.empty}</p>
          {add}
        </div>
      </Page>
    )
  }

  const active = meds?.filter((med) => med.status === 'active') ?? []
  const scheduled = active.filter((med) => currentOf(med).schedule.kind !== 'asNeeded').sort(byName)
  const asNeeded = active.filter((med) => currentOf(med).schedule.kind === 'asNeeded').sort(byName)
  const finished = meds?.filter((med) => med.status === 'finished').sort(byName) ?? []

  return (
    <Page title={t.title} busy={meds === undefined}>
      {/* While loading, the title shows, and a skeleton of the list after 300 ms: nothing to add a med beside yet. */}
      {meds === undefined ? (
        showSkeleton ? (
          <MedsSkeleton />
        ) : null
      ) : (
        <MedLists meds={meds} listRef={list}>
          <div className="meds-add">{add}</div>
          <MedSection heading={t.active} meds={scheduled} onRestarted={setRestarted} />
          <MedSection heading={t.asNeeded} meds={asNeeded} onRestarted={setRestarted} />
          <MedSection heading={t.finished} meds={finished} onRestarted={setRestarted} />
        </MedLists>
      )}
    </Page>
  )
}

/** The loaded list. Once it changes on screen (a Restart, an Undo), a row that appears settles in (meds.css). */
function MedLists({ meds, listRef, children }: { meds: Med[]; listRef: Ref<HTMLDivElement>; children: ReactNode }): JSX.Element {
  const live = useChangeCount(meds.map((med) => `${med.id}:${med.status}`).join('|')) > 0
  return (
    <div ref={listRef} className="page-blocks" data-live={live || undefined}>
      {children}
    </div>
  )
}

/**
 * The list while it loads, as a typical one: Add a med, then a section of three rows, in the
 * containers the loaded list uses, so nothing jumps when the meds arrive.
 */
export function MedsSkeleton(): JSX.Element {
  return (
    <SkeletonGroup>
      <div className="meds-add">
        <SkeletonBlock height="var(--target-large)" />
      </div>
      <div className="meds-section">
        {/* An h2 as in the section: meds.css styles the heading by element. Hidden with the rest. */}
        <h2>
          <SkeletonBlock width="6rem" />
        </h2>
        <div className="meds-list list-card">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="meds-item">
              <div className="meds-row">
                <SkeletonBlock width="40px" height="40px" />
                <span className="meds-row-text">
                  <span className="meds-row-name">
                    <SkeletonBlock width="9rem" />
                  </span>
                  <span className="meds-row-detail">
                    <SkeletonBlock width="12rem" />
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonGroup>
  )
}

/** A heading over its meds, or nothing when there are none. */
function MedSection({
  heading,
  meds,
  onRestarted,
}: {
  heading: string
  meds: Med[]
  onRestarted: (id: string) => void
}): JSX.Element | null {
  const id = useId()
  if (meds.length === 0) return null
  return (
    <section className="meds-section" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      <ul className="meds-list list-card">
        {meds.map((med) => (
          <li key={med.id} className="meds-item">
            <MedRow med={med} />
            {med.status === 'finished' ? <RestartButton med={med} onRestarted={onRestarted} /> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One med: its picture, name, amount and schedule, all one link to its edit page. */
function MedRow({ med }: { med: Med }): JSX.Element {
  const timeFormat = useSetting('timeFormat')
  return (
    <Link to={{ name: 'medEdit', id: med.id }} className="meds-row">
      {/* Decorative: the name is right beside it. */}
      <MedIcon look={med.look} label={null} />
      <span className="meds-row-text">
        <span className="meds-row-name" translate="no">
          {med.name}
        </span>{' '}
        <span className="meds-row-detail">
          {/* The spaces stay outside the hidden dot, so the link's name never reads "tabletEvery". */}
          {formatAmount(med.amount, med.unit)} <span aria-hidden="true">{t.separator}</span>{' '}
          {scheduleSummary(currentOf(med), timeFormat)}
        </span>
      </span>
    </Link>
  )
}

/**
 * Restart for a finished med, one tap: a toast with Undo. Off while it runs, so a
 * double tap restarts once. A write that fails says so, and the button comes back.
 */
function RestartButton({ med, onRestarted }: { med: Med; onRestarted: (id: string) => void }): JSX.Element {
  const now = useNow()
  const notifier = useNotifier()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  async function restart() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let undo: Undo
    try {
      undo = await restartMed(med.id, now, deviceTimeZone())
    } catch (error) {
      logWriteFailure(error)
      busyRef.current = false
      setBusy(false)
      toast({ message: t.saveFailed })
      return
    }
    // The row moves to Active and this button goes: focus follows the med.
    onRestarted(med.id)
    toast({ message: t.restarted(med.name), undo: undoWith(notifier, undo) })
    afterWrite(notifier)
  }

  return (
    <Button variant="secondary" onPress={() => void restart()} isDisabled={busy}>
      <span aria-hidden="true">{t.restart}</span>
      <span className="visually-hidden">{t.restartMed(med.name)}</span>
    </Button>
  )
}
