import { addDays } from '@tabs-meds/shared'
import { useCallback, useEffect, useRef, useState, type FormEvent, type JSX } from 'react'
import { Input, Label, Text, TextField } from 'react-aria-components'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { useSetting } from '../data/settings'
import { dayProgress, DUE_WINDOW_MS, doseKey, todayDate } from '../domain/doses'
import type { LocalDate } from '../domain/types'
import { DoseLine, DoseLineSkeleton } from '../features/people/DoseLine'
import { failureText } from '../features/people/failure'
import { endLink, setNickname } from '../people/links'
import { usePerson, type PersonDay } from '../people/personData'
import { Link, navigate } from '../router'
import { formatAgo } from '../text/ago'
import { formatFullDate, formatShortDate, formatTime } from '../text/format'
import { Button } from '../ui/Button'
import { Page } from '../ui/Page'
import { SkeletonBlock, SkeletonGroup } from '../ui/Skeleton'
import { useAnnounce, useToast } from '../ui/Toast'
import { useDelayed } from '../ui/useDelayed'
import '../features/medform/medform.css'
import '../features/people/people.css'

const p = copy.people

/** One person I care for: today, yesterday right below, then older days as asked for. Look only. */
export function PersonScreen({ linkId }: { linkId: string }): JSX.Element {
  const data = usePerson(linkId)
  const { status, person, days, problem } = data
  const loading = status === 'loading'
  const skeleton = useDelayed(loading)

  if (status === 'gone') {
    return (
      <Page title={p.title} back={{ name: 'people' }}>
        <div className="people-stack">
          <p role="status">{p.gone}</p>
          <div>
            <Link to={{ name: 'people' }} className="people-inline-link">
              {p.backToPeople}
            </Link>
          </div>
        </div>
      </Page>
    )
  }

  return (
    <Page title={person?.name ?? p.loading} back={{ name: 'people' }} busy={loading}>
      {days.length > 0 ? (
        <Days data={data} />
      ) : problem !== null ? (
        <div className="people-stack">
          <p className="field-error" role="alert">
            {problem === 'keyMismatch' ? p.errors.keyMismatch : p.loadFailed}
          </p>
          {problem === 'keyMismatch' ? null : (
            <Button variant="secondary" onPress={() => void data.retry()}>
              {p.tryAgain}
            </Button>
          )}
        </div>
      ) : skeleton ? (
        <PersonSkeleton />
      ) : null}
      {person === null ? null : <About person={person} />}
    </Page>
  )
}

type Data = ReturnType<typeof usePerson>

function Days({ data }: { data: Data }): JSX.Element | null {
  const now = useNow()
  const { person, days, lastSyncAt, loadedAt, problem } = data
  const timeFormat = useSetting('timeFormat')
  if (person === null || person.zone === null) return null
  const zone = person.zone
  const today = todayDate(now, zone)

  // They have not synced since a dose could have been logged: say so, not that they missed it.
  const behind =
    lastSyncAt !== null &&
    days.some((day) => day.rows.some(({ dose }) => dose.status === 'missed' && lastSyncAt < dose.slotAt + DUE_WINDOW_MS))
  const since = (at: number) => {
    const date = todayDate(at, zone)
    const time = formatTime(at, zone, timeFormat)
    return date === today ? time : copy.history.takenOn(formatShortDate(date, today), time)
  }

  return (
    <>
      <div className="person-head">
        <p>{lastSyncAt === null ? p.neverUpdated : behind ? p.noUpdateSince(since(lastSyncAt)) : p.updated(formatAgo(lastSyncAt, now))}</p>
        {problem !== null && loadedAt !== null ? (
          <p role="status">{problem === 'offline' ? p.offline(formatAgo(loadedAt, now)) : p.loadFailed}</p>
        ) : null}
        {zone !== deviceTimeZone() ? <p>{p.localTime(person.name)}</p> : null}
        {person.hasMeds ? null : <p>{p.noMeds(person.name)}</p>}
      </div>
      {days.map((day) => (
        <Day key={day.date} day={day} today={today} zone={zone} />
      ))}
      <More data={data} />
    </>
  )
}

function Day({ day, today, zone }: { day: PersonDay; today: LocalDate; zone: string }): JSX.Element {
  const timeFormat = useSetting('timeFormat')
  const title =
    day.date === today ? copy.format.today : day.date === addDays(today, -1) ? copy.format.yesterday : formatFullDate(day.date, today)
  const progress = dayProgress(day.rows.filter((row) => !row.asNeeded).map((row) => row.dose))
  return (
    <section className="history-day" aria-labelledby={`day-${day.date}`}>
      <div className="history-day-head">
        <h2 id={`day-${day.date}`} className="history-day-title">
          {title}
        </h2>
        {progress.total > 0 ? <p className="history-day-progress">{p.progress(progress.taken, progress.total)}</p> : null}
      </div>
      {day.rows.length === 0 ? (
        <p>{p.nothingThatDay}</p>
      ) : (
        <ul className="dose-list list-card">
          {day.rows.map((row) => (
            <li key={doseKey(row.dose.med.id, row.dose.slotAt)}>
              <DoseLine row={row} zone={zone} timeFormat={timeFormat} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Load more, and once it has been pressed, more days as the end comes near. The button stays for
 * keyboards and for when a load fails, and keeps its focus: the new days come in above it.
 */
function More({ data }: { data: Data }): JSX.Element {
  const { canLoadMore, loadingMore, moreFailed, loadMore, days } = data
  const announce = useAnnounce()
  const [pressed, setPressed] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const done = useRef<HTMLParagraphElement>(null)
  const skeleton = useDelayed(loadingMore)

  const load = useCallback(async () => {
    const added = await loadMore()
    if (added > 0) announce(p.moreLoaded(added))
  }, [loadMore, announce])

  useEffect(() => {
    const target = end.current
    if (!pressed || !canLoadMore || loadingMore || moreFailed || target === null) return
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect() // one load for this page of days
        void load()
      },
      { rootMargin: '400px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [pressed, canLoadMore, loadingMore, moreFailed, days.length, load])

  // The button goes with the last days: focus moves to the line that says so.
  useEffect(() => {
    if (pressed && !canLoadMore && document.activeElement === document.body) done.current?.focus()
  }, [pressed, canLoadMore])

  return (
    <div ref={end} className="person-more">
      {loadingMore && skeleton ? (
        <SkeletonGroup>
          <div className="dose-list list-card history-day">
            <DoseLineSkeleton />
            <DoseLineSkeleton />
          </div>
        </SkeletonGroup>
      ) : null}
      {moreFailed ? (
        <p className="field-error" role="alert">
          {p.loadFailed}
        </p>
      ) : null}
      {canLoadMore ? (
        <Button
          variant="secondary"
          onPress={() => {
            setPressed(true)
            void load()
          }}
        >
          {loadingMore ? p.loadingMore : p.loadMore}
        </Button>
      ) : (
        <p ref={done} tabIndex={-1} className="people-note">
          {p.start}
        </p>
      )}
    </div>
  )
}

function PersonSkeleton(): JSX.Element {
  return (
    <SkeletonGroup>
      <div className="person-head">
        <p>
          <SkeletonBlock width="10rem" />
        </p>
      </div>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="history-day">
          <div className="history-day-head">
            <div className="history-day-title">
              <SkeletonBlock width="7rem" />
            </div>
          </div>
          <div className="dose-list list-card">
            <DoseLineSkeleton />
            <DoseLineSkeleton />
            <DoseLineSkeleton />
          </div>
        </div>
      ))}
    </SkeletonGroup>
  )
}

/** My name for them, and a quiet way to stop. */
function About({ person }: { person: NonNullable<Data['person']> }): JSX.Element {
  const toast = useToast()
  const [name, setName] = useState<string | null>(null) // null until typed in: the stored one shows
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    await setNickname(person.link.accountId, name ?? person.nickname)
    setName(null)
    toast({ message: p.nameSaved })
  }

  async function stop() {
    if (busy) return
    setBusy(true)
    const result = await endLink(person.link)
    setBusy(false)
    if (!result.ok) return toast({ message: failureText(result.reason) })
    toast({ message: p.stopped(person.name) })
    navigate({ name: 'people' }, { replace: true })
  }

  return (
    <div className="person-end">
      <form className="people-search" onSubmit={(event) => void save(event)}>
        <TextField className="field" value={name ?? person.nickname} onChange={setName} autoComplete="off" maxLength={40}>
          <Label className="field-label">{p.nameFor(person.username)}</Label>
          <Input className="medform-input" />
          <Text slot="description" className="field-description">
            {p.nameHint}
          </Text>
        </TextField>
        <button type="submit" className="button button-secondary button-normal">
          {p.saveName}
        </button>
      </form>
      <div className="person-stop">
        <Button variant="danger" onPress={() => void stop()}>
          {p.stopCaring(person.name)}
        </Button>
      </div>
    </div>
  )
}
