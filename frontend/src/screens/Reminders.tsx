import { errorKind } from '@tabs-meds/shared'
import { useEffect, useRef, useState, type JSX } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { useMeds } from '../data/meds'
import { useSetting } from '../data/settings'
import { formatTime } from '../text/format'
import { AllowSteps } from '../features/reminders/AllowSteps'
import { firstSlotAfter, hasSchedule } from '../features/reminders/firstSlot'
import { InstallGuide } from '../features/reminders/InstallGuide'
import { reminderStateChanged, useReminderState } from '../features/reminders/useReminderState'
import { useNotifier, type ReminderState } from '../notify/notifier'
import { isAt, Link, navigate } from '../router'
import { Button } from '../ui/Button'
import { IconAlert, IconBell } from '../ui/icons'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
import '../features/reminders/reminders.css'

const r = copy.reminders
const TODAY = { name: 'today' } as const
const REMINDERS = { name: 'reminders' } as const
/** Leaving goes to Today in place of this screen: Back from Today never comes back to the question. */
const toToday = () => navigate(TODAY, { replace: true })

/** What enable() said that the screen shows in place of the question. */
type Outcome = 'denied' | 'needsInstall' | 'unsupported'

/** Whether the browser's permission prompt was closed without an answer. */
function promptDismissed(): boolean {
  return typeof Notification !== 'undefined' && Notification.permission === 'default'
}

/**
 * /reminders (DESIGN.md §4, R114): turning reminders on. After the first med (?med=<id>) it asks
 * about that med's first dose ("Want a reminder at 8:00 AM for Metformin?"); from Today's line or
 * Settings it asks in general. Turn on asks the browser and the server (enable()), then says
 * "Reminders are on." on Today. Blocked: how to allow them in Chrome, then Continue. An iPhone
 * in Safari: the install guide. Already on, or not supported here: it says so, and Back to Today.
 * The heading is there from the first render; nothing else until the notifier has answered.
 */
export function RemindersScreen(): JSX.Element {
  const notifier = useNotifier()
  const toast = useToast()
  const state = useReminderState()
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  // Turn on was disabled while busy, so the browser took focus off it: it gets focus back once it is enabled again.
  const refocus = useRef(false)
  const mounted = useRef(true)
  const root = useRef<HTMLDivElement>(null)
  const lead = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  function turnOn() {
    if (busyRef.current) return
    busyRef.current = true
    // First, with nothing awaited before it: the browser asks only within the tap (R114).
    const answer = notifier.enable()
    setBusy(true)
    setFailed(false)
    answer
      .catch((error: unknown): ReminderState => {
        console.warn('Turning reminders on failed:', errorKind(error))
        return 'off'
      })
      .then((result) => {
        busyRef.current = false
        reminderStateChanged()
        // Left meanwhile (Not now, a tab, Back; the address tells, as the screen may still be
        // showing while the cross-fade starts): no redirect, and Settings shows the state.
        if (!mounted.current || !isAt(REMINDERS)) return
        setBusy(false)
        if (result === 'on') {
          toast({ message: r.on })
          toToday()
        } else if (result === 'off') {
          // A closed prompt is no failure: the question stays, as it was.
          if (!promptDismissed()) setFailed(true)
          refocus.current = true // after the render that enables it: a disabled button can't take focus
        } else {
          setOutcome(result)
        }
      })
  }

  // After the render that enabled Turn on again (focusing a disabled button does nothing). The
  // "Couldn't reach Tabs" line is still announced: it is in a role=alert region.
  useEffect(() => {
    if (!refocus.current || busy) return
    refocus.current = false
    root.current?.querySelector<HTMLElement>('[data-turn-on] button')?.focus()
  }, [busy])

  // A new view in place of the question: its first line takes focus, so it is read out.
  useEffect(() => {
    if (outcome !== null) lead.current?.focus()
  }, [outcome])

  // While enable() runs the question stays, whatever the state says meanwhile.
  const view: ReminderState | null = busy ? 'off' : (outcome ?? state)

  return (
    <div className="reminders" ref={root}>
      <Page title={r.title}>
        {view === 'off' ? (
          <Ask busy={busy} failed={failed} onTurnOn={turnOn} />
        ) : view === 'denied' ? (
          <div className="reminders-view page-blocks">
            <p className="reminders-lead" ref={lead} tabIndex={-1}>
              {copy.settings.reminderState.denied}
            </p>
            <AllowSteps />
            <div className="reminders-actions">
              <Button variant="primary" size="large" onPress={toToday}>
                {r.continue}
              </Button>
            </div>
          </div>
        ) : view === 'needsInstall' ? (
          <InstallGuide onDone={toToday} leadRef={lead} />
        ) : view === 'on' || view === 'unsupported' ? (
          <div className="reminders-view page-blocks">
            <p className="reminders-lead" ref={lead} tabIndex={-1}>
              {view === 'on' ? r.on : copy.settings.reminderState.unsupported}
            </p>
            <Link to={TODAY} className="reminders-link">
              {r.backToToday}
            </Link>
          </div>
        ) : null}
      </Page>
    </div>
  )
}

/**
 * The question, Turn on reminders and Not now. With ?med=<id> of an active med with a schedule,
 * it names that med and its first dose from now; otherwise it asks in general.
 */
function Ask({ busy, failed, onTurnOn }: { busy: boolean; failed: boolean; onTurnOn: () => void }): JSX.Element | null {
  const now = useNow()
  const meds = useMeds()
  const timeFormat = useSetting('timeFormat')
  const medId = new URLSearchParams(location.search).get('med')

  if (medId !== null && meds === undefined) return null // the med's name and time are on their way

  const tz = deviceTimeZone()
  const med = meds?.find((m) => m.id === medId && hasSchedule(m))
  const slotAt = med === undefined ? null : firstSlotAfter(med, now, tz)
  const question = med !== undefined && slotAt !== null ? r.ask(formatTime(slotAt, tz, timeFormat), med.name) : r.askAll

  return (
    <div className="reminders-view page-blocks">
      <p className="reminders-question">{question}</p>
      <div className="reminders-actions">
        <span data-turn-on="" className="reminders-turn-on">
          <Button variant="primary" size="large" onPress={onTurnOn} isDisabled={busy}>
            <IconBell />
            {busy ? r.turningOn : r.turnOn}
          </Button>
        </span>
        <Button variant="secondary" size="large" onPress={toToday}>
          {r.notNow}
        </Button>
      </div>
      {/* Always on the page, so screen readers announce a message as it appears in it. */}
      <div role="alert" className="reminders-alert">
        {failed ? (
          <p className="field-error">
            <IconAlert />
            {r.failed}
          </p>
        ) : null}
      </div>
    </div>
  )
}
