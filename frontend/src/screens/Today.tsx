import { addDays } from '@tabs-meds/shared'
import { useId, useState, type CSSProperties, type JSX } from 'react'
import { copy } from '../copy'
import { dayProgress, doseKey, dosesOnDate, lastDayOfCourse, nextGroup } from '../domain/doses'
import { formatFullDate, formatTime } from '../text/format'
import type { Dose } from '../domain/types'
import { useDoseActions } from '../features/doses/actions'
import { AsNeeded } from '../features/doses/AsNeeded'
import { useDayCelebration } from '../features/doses/celebration'
import { DoseRow, DoseRowSkeleton } from '../features/doses/DoseRow'
import { LogSheet } from '../features/doses/LogSheet'
import { NextCard, NextCardSkeleton } from '../features/doses/NextCard'
import { useTodayDoses, type TodayData } from '../features/doses/useToday'
import { RemindersOff } from '../features/reminders/RemindersOff'
import { navigate } from '../router'
import { Button } from '../ui/Button'
import { IconCheck } from '../ui/icons'
import { IllustrationEmpty } from '../ui/illustrations'
import { Page } from '../ui/Page'
import { SkeletonBlock, SkeletonGroup } from '../ui/Skeleton'
import { useDelayed } from '../ui/useDelayed'
import '../features/doses/doses.css'

/**
 * Today (DESIGN.md §4, kit "Today"): the date, how many doses are taken, the Next card (or All
 * done), every dose of the day, and the as-needed meds. "Did I take it?" in one look.
 */
export function TodayScreen(): JSX.Element {
  const day = useTodayDoses()
  const actions = useDoseActions(day)
  const [sheetDose, setSheetDose] = useState<Dose | null>(null)
  const listTitleId = useId()
  const eyebrow = formatFullDate(day.today, day.today)
  const showSkeleton = useDelayed(day.loading)
  // Hooks before the early returns: while loading there are no doses, so nothing is all done.
  const progress = dayProgress(day.todayDoses)
  const celebrating = useDayCelebration(day.today, progress)

  // The heading is there from the first render (App focuses it after a navigation); the page's
  // content is busy until the data is in, and a skeleton of it shows if that takes over 300 ms.
  if (day.loading) {
    return (
      <Page title={copy.today.title} eyebrow={eyebrow} busy>
        {showSkeleton ? <TodaySkeleton /> : null}
      </Page>
    )
  }

  if (day.meds.length === 0) {
    return (
      <Page title={copy.today.title} eyebrow={eyebrow} busy={false}>
        <div className="today-empty">
          <IllustrationEmpty />
          <p className="today-empty-text">{copy.today.empty}</p>
          <Button variant="primary" size="large" onPress={() => navigate({ name: 'medNew' })}>
            {copy.today.addFirst}
          </Button>
        </div>
      </Page>
    )
  }

  const group = nextGroup(day.ahead)
  const lastDays = day.meds.filter((med) => med.status === 'active' && lastDayOfCourse(med, day.today))

  return (
    <Page title={copy.today.title} eyebrow={eyebrow} busy={false}>
      {progress.total > 0 ? <Progress taken={progress.taken} total={progress.total} /> : null}
      <RemindersOff meds={day.meds} now={day.now} />
      {lastDays.map((med) => (
        <p key={med.id} className="today-quiet">
          {copy.today.lastDay(med.name)}
        </p>
      ))}

      {group !== null ? (
        <NextCard group={group} day={day} actions={actions} />
      ) : progress.allDone ? (
        <AllDone celebrate={celebrating} />
      ) : day.todayDoses.length === 0 ? (
        <p className="today-quiet">{nothingTodayText(day)}</p>
      ) : null}

      {day.todayDoses.length > 0 ? (
        <section className="today-section" aria-labelledby={listTitleId}>
          <h2 id={listTitleId} className="today-section-title">
            {copy.today.allDoses}
          </h2>
          <ul className="dose-list list-card" data-celebrate={celebrating || undefined}>
            {day.todayDoses.map((dose, index) => (
              <li key={doseKey(dose.med.id, dose.slotAt)} style={{ '--i': Math.min(index, 7) } as CSSProperties}>
                <DoseRow dose={dose} tz={day.tz} onPress={setSheetDose} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <AsNeeded day={day} actions={actions} />
      <LogSheet dose={sheetDose} onClose={() => setSheetDose(null)} data={day} />
    </Page>
  )
}

/** "2 of 4 taken": a bar of one segment per dose, the taken ones filled, then the words, which name it. */
function Progress({ taken, total }: { taken: number; total: number }): JSX.Element {
  const labelId = useId()
  const words = copy.today.progress(taken, total)
  return (
    <div className="today-progress">
      <div
        className="progress-bar"
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={taken}
        aria-valuetext={words}
      >
        {Array.from({ length: total }, (_, index) => (
          <span key={index} className="progress-step" data-done={index < taken || undefined} />
        ))}
      </div>
      <p id={labelId} className="progress-words">
        {words}
      </p>
    </div>
  )
}

/**
 * Today while it loads, as a typical day: the progress bar, the Next card and three dose rows, in
 * the containers the loaded screen uses, so nothing jumps when the data arrives.
 */
export function TodaySkeleton(): JSX.Element {
  return (
    <SkeletonGroup>
      <div className="today-progress">
        <div className="progress-bar">
          {Array.from({ length: 4 }, (_, index) => (
            <SkeletonBlock key={index} width="1.75rem" height="0.5rem" />
          ))}
        </div>
        <p className="progress-words">
          <SkeletonBlock width="6rem" />
        </p>
      </div>
      <NextCardSkeleton />
      <div className="today-section">
        <div className="today-section-title">
          <SkeletonBlock width="9rem" />
        </div>
        <div className="dose-list list-card">
          {Array.from({ length: 3 }, (_, index) => (
            <DoseRowSkeleton key={index} />
          ))}
        </div>
      </div>
    </SkeletonGroup>
  )
}

/**
 * In place of the Next card once every dose of the day is taken or skipped (kit "All done").
 * `celebrate`: the once-a-day seal plays (features/doses/celebration.ts, doses.css).
 */
function AllDone({ celebrate }: { celebrate: boolean }): JSX.Element {
  return (
    <div className="all-done" data-celebrate={celebrate || undefined}>
      <span className="all-done-mark">
        <IconCheck />
      </span>
      <div>
        <p className="all-done-title">{copy.today.allDone}</p>
        <p className="all-done-ingat">{copy.today.ingat}</p>
      </div>
    </div>
  )
}

/**
 * The line for a day with no doses. When a dose comes tomorrow (a med added after its time
 * today: schedules apply from the moment they are saved), it says when, so a new med never
 * looks as if it didn't save.
 */
function nothingTodayText(day: TodayData): string {
  const tomorrow = dosesOnDate(day.meds, [], [], addDays(day.today, 1), day.tz, day.now)
  if (tomorrow.length === 0) return copy.today.nothingToday
  const first = Math.min(...tomorrow.map((dose) => dose.slotAt))
  return copy.today.nextTomorrow(formatTime(first, day.tz, day.timeFormat))
}
