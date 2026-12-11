import { useEffect, useId, useRef, useState, type JSX } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { restartMed, useMeds } from '../data/meds'
import type { Undo } from '../data/snoozes'
import { useSetting } from '../data/settings'
import { formatAmount, scheduleSummary } from '../domain/format'
import type { Med } from '../domain/types'
import { afterWrite, logWriteFailure, undoWith } from '../features/medform/actions'
import { useNotifier } from '../notify/notifier'
import { Link, navigate, pathOf } from '../router'
import { Button } from '../ui/Button'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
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
    <Button variant="primary" onPress={() => navigate({ name: 'medNew' })}>
      {t.addMed}
    </Button>
  )

  if (meds !== undefined && meds.length === 0) {
    return (
      <Page title={t.title}>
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
    <Page title={t.title}>
      {/* While loading, only the title shows: nothing to add a med beside yet. */}
      {meds === undefined ? null : (
        <div ref={list}>
          <div className="meds-add">{add}</div>
          <MedSection heading={t.active} meds={scheduled} onRestarted={setRestarted} />
          <MedSection heading={t.asNeeded} meds={asNeeded} onRestarted={setRestarted} />
          <MedSection heading={t.finished} meds={finished} onRestarted={setRestarted} />
        </div>
      )}
    </Page>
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
      <ul className="meds-list">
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
