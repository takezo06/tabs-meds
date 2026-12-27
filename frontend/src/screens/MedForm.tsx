import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type JSX, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { addMed, deleteMed, finishMed, medCount, restartMed, updateMed, useMeds, type MedInput } from '../data/meds'
import { deleteSnooze, snoozesForMed, type Undo } from '../data/snoozes'
import { sameSchedule, todayDate } from '../domain/doses'
import type { Med, Snooze } from '../domain/types'
import { logWriteFailure } from '../features/medform/actions'
import { afterWrite, queueReminders, undoWith } from '../features/reminders/queue'
import { offerRemindersAfterFirstSave } from '../features/reminders/firstSave'
import {
  draftToInput,
  medDraft,
  newDraft,
  scheduleDraft,
  STEP_FIELDS,
  tidyTimes,
  type MedDraft,
} from '../features/medform/draft'
import { LookStep } from '../features/medform/LookStep'
import { NameStep } from '../features/medform/NameStep'
import { ScheduleStep } from '../features/medform/ScheduleStep'
import { validateMedInput, type MedErrors } from '../features/medform/validate'
import { useNotifier } from '../notify/notifier'
import { isAt, Link, navigate } from '../router'
import { Button } from '../ui/Button'
import { haptic } from '../ui/haptics'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
import { useEnterOnChange } from '../ui/useEnterOnChange'
import '../features/medform/medform.css'

// Every screen gives its <h1> tabIndex={-1} (Page does): App moves focus there after a
// navigation, so screen readers announce the screen.
/** Adds a med when `id` is undefined, else edits that med. */
export function MedFormScreen({ id }: { id?: string }) {
  if (id !== undefined) return <EditMedScreen id={id} />
  return <AddMed />
}

const STEPS = 3
type Step = 1 | 2 | 3

const TITLES: Record<Step, string> = {
  1: copy.meds.whatTitle,
  2: copy.meds.whenTitle,
  3: copy.meds.lookTitle,
}

/** The errors of `errors` that belong to the fields of `step`. */
function stepErrors(errors: MedErrors, step: Step): MedErrors {
  return Object.fromEntries(STEP_FIELDS[step - 1].flatMap((key) => (errors[key] ? [[key, errors[key]]] : [])))
}

/**
 * Add a med in three steps, which is also the first run: what (name, amount, kind),
 * when (schedule, note, dates) and how it looks. One route; the step lives here, and
 * Back keeps every entry. Next checks only the step's own fields: an error shows next
 * to its field in words and takes focus, and from then on the step's errors follow
 * the fields as they change. Save (or Skip, with no look) adds the med, goes to Today
 * with a toast, then updates the reminders without waiting for them.
 */
function AddMed(): JSX.Element {
  const now = useNow()
  const notifier = useNotifier()
  const toast = useToast()
  // False once the person has left this screen (R113: a late redirect must not follow them).
  const mounted = useRef(true)
  const [step, setStep] = useState<Step>(1)
  const [draft, setDraft] = useState<MedDraft>(() => newDraft(now, deviceTimeZone()))
  // The step whose errors show, once Next or Save was pressed on it.
  const [checked, setChecked] = useState<Step | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const page = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  // Bumped when a press finds errors: focus then moves to the first of them.
  const [errorPress, setErrorPress] = useState(0)
  const shownStep = useRef(step)

  // validateMedInput takes the year on the phone: dates may run 5 years ahead of it.
  const thisYear = Number(todayDate(now, deviceTimeZone()).slice(0, 4))
  const errors: MedErrors = checked === step ? stepErrors(allErrors(draft, thisYear), step) : {}

  const change = (update: Partial<MedDraft>) => setDraft((current) => ({ ...current, ...update }))

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The name field takes focus when the flow opens. In an effect, so after App has
  // focused the heading on arriving here: the field wins, and its label is read out.
  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  // A new step starts at the top with its heading focused, as a new screen does.
  useLayoutEffect(() => {
    if (shownStep.current === step) return
    shownStep.current = step
    window.scrollTo(0, 0)
    page.current?.querySelector<HTMLElement>('h1')?.focus()
  }, [step])

  // The next step comes from the right, the one before from the left, as screens do.
  useEnterOnChange(page, step, (before, after) => ({ x: after > before ? 28 : -28 }))

  // After a press that found errors: focus the first field with one, in screen order.
  useEffect(() => {
    if (errorPress === 0) return
    const field = page.current?.querySelector('[data-invalid]')
    const target = field?.querySelector<HTMLElement>(
      'input:not([type="hidden"]), [role="spinbutton"], button:not([disabled])',
    )
    target?.focus()
  }, [errorPress])

  function next() {
    const tidied = step === 2 ? { ...draft, times: tidyTimes(draft.times) } : draft
    if (tidied !== draft) setDraft(tidied)
    setChecked(step)
    if (Object.keys(stepErrors(allErrors(tidied, thisYear), step)).length > 0) {
      setErrorPress((n) => n + 1)
      return
    }
    setChecked(null)
    setStep((step + 1) as Step)
  }

  function back() {
    setChecked(null)
    setStep((step - 1) as Step)
  }

  async function save(withLook: boolean) {
    if (savingRef.current) return
    const result = validateMedInput(draftToInput(draft, withLook), thisYear)
    if (!result.ok) {
      // Each step was checked on Next, so this is rare: go to the first step with an error.
      const first = ([1, 2, 3] as const).find((s) => Object.keys(stepErrors(result.errors, s)).length > 0) ?? 1
      setStep(first)
      setChecked(first)
      setErrorPress((n) => n + 1)
      return
    }
    savingRef.current = true
    setSaving(true)
    // No med at all before this one (finished ones count): the first run. Counted now, not from
    // the list query, which may not have loaded yet when a quick first save is pressed.
    let firstMed: boolean
    let added: Med
    try {
      firstMed = (await medCount()) === 0
      added = await addMed(result.input, now)
    } catch {
      savingRef.current = false
      setSaving(false)
      toast({ message: copy.meds.saveFailed })
      return
    }
    if (firstMed) {
      // The very first med: a warm line with a check that draws itself, and a soft double pulse.
      toast({ message: copy.meds.welcome(result.input.name), mark: true })
      haptic('done')
    } else {
      toast({ message: copy.meds.added(result.input.name) })
    }
    // R113: after the first med with a time, offer reminders when they are off (the
    // toast still shows). The notifier gets a second at most; then Today, as always.
    // Someone who left during that second (a tab, Back) stays where they went: the address
    // tells, as the form may still be on screen while the cross-fade to their choice starts.
    // The same holds for the writes above: a tab tapped while they ran wins.
    const stayed = () => mounted.current && isAt({ name: 'medNew' })
    if (firstMed && result.input.schedule.kind !== 'asNeeded') {
      const offer = await offerRemindersAfterFirstSave(notifier)
      if (!stayed()) {
        // Left already: no redirect.
      } else if (offer) {
        navigate({ name: 'reminders' }, { replace: true, search: `?med=${encodeURIComponent(added.id)}` })
      } else {
        navigate({ name: 'today' })
      }
    } else if (stayed()) {
      navigate({ name: 'today' })
    }
    // R81: the reminders never hold up the screen. The med is saved; the notifier
    // shows its own state, and a failure is logged by its kind only, never a name.
    afterWrite(notifier)
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (step < STEPS) next()
  }

  return (
    <div ref={page}>
      <Page title={TITLES[step]} eyebrow={copy.meds.step(step, STEPS)} back={step === 1 ? { name: 'today' } : undefined}>
        <form className="medform page-blocks" noValidate onSubmit={onSubmit}>
          {step === 1 ? <NameStep draft={draft} onChange={change} errors={errors} nameRef={nameRef} /> : null}
          {step === 2 ? <ScheduleStep draft={draft} onChange={change} errors={errors} /> : null}
          {step === 3 ? <LookStep draft={draft} onChange={change} errorMessage={errors.look} /> : null}
          <div className="medform-actions">
            {step > 1 ? (
              <Button variant="secondary" onPress={back} isDisabled={saving}>
                {copy.meds.back}
              </Button>
            ) : null}
            {step === 3 ? (
              <>
                <Button variant="secondary" onPress={() => void save(false)} isDisabled={saving}>
                  {copy.meds.skip}
                </Button>
                <Button variant="primary" onPress={() => void save(true)} isDisabled={saving}>
                  {copy.meds.save}
                </Button>
              </>
            ) : (
              <Button variant="primary" onPress={next}>
                {copy.meds.next}
              </Button>
            )}
          </div>
        </form>
      </Page>
    </div>
  )
}

/** Every error of the draft as it stands, its look included, from validateMedInput. */
function allErrors(draft: MedDraft, thisYear: number): MedErrors {
  const result = validateMedInput(draftToInput(draft), thisYear)
  return result.ok ? {} : result.errors
}

/**
 * Edit med (/meds/:id): the med's name as the title, "Edit med" above it, and a way
 * back to Meds. The same Page shows while the meds load and when the med is gone, so
 * the heading App focused on arrival stays the focused one.
 */
function EditMedScreen({ id }: { id: string }): JSX.Element {
  const meds = useMeds()
  const med = meds?.find((m) => m.id === id)
  return (
    <Page title={med?.name ?? copy.meds.editTitle} eyebrow={med ? copy.meds.editTitle : undefined} back={{ name: 'meds' }}>
      {med ? <EditMed med={med} /> : null}
      {meds !== undefined && med === undefined ? (
        <p className="medform-missing">
          {copy.meds.notFound} <Link to={{ name: 'meds' }}>{copy.meds.goToMeds}</Link>
        </p>
      ) : null}
    </Page>
  )
}

/** A section of the edit page: the add flow's question for that step as its heading. */
function EditSection({
  heading,
  headingRef,
  children,
}: {
  heading: string
  headingRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}): JSX.Element {
  const id = useId()
  return (
    <section className="medform-section" aria-labelledby={id}>
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {heading}
      </h2>
      {children}
    </section>
  )
}

/**
 * The add flow's three sections on one page, filled from the med, then Save; then
 * Finish (an active med) and, at the very bottom, Delete. A finished med's schedule
 * can't change (R32): its section holds one line and Restart instead.
 *
 * Save checks every field at once: errors show next to their fields in words, the
 * first takes focus, and from then on they follow the fields. Each action turns the
 * buttons off while it runs, says so if its write fails (R85), and shows its toast
 * (with Undo for Finish, Restart and Delete) before the reminders hear of it (R81).
 */
function EditMed({ med }: { med: Med }): JSX.Element {
  const t = copy.meds
  const now = useNow()
  const notifier = useNotifier()
  const toast = useToast()
  const tz = deviceTimeZone()
  const current = med.periods[med.periods.length - 1]
  const finished = med.status === 'finished'
  const thisYear = Number(todayDate(now, tz).slice(0, 4))

  const [draft, setDraft] = useState<MedDraft>(() => medDraft(med, now, tz))
  const [checked, setChecked] = useState(false)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  // Bumped when Save finds errors: focus then moves to the first of them.
  const [errorPress, setErrorPress] = useState(0)
  // Restart goes with the line it sits on: focus moves to the schedule's heading instead.
  const whenHeading = useRef<HTMLHeadingElement>(null)
  const restartedHere = useRef(false)
  // False once the person has left this screen. With the address, it tells whether they are
  // still here after a write: someone who left (a tab, Back) meanwhile stays where they went (R113).
  const mounted = useRef(true)
  const stayed = () => mounted.current && isAt({ name: 'medEdit', id: med.id })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // A Restart, here or by its Undo, gives the med another current period: the schedule
  // fields follow it, so a Save keeps the restarted schedule and its start today.
  const periodKey = `${med.status}:${med.periods.length}`
  const [shownPeriod, setShownPeriod] = useState(periodKey)
  if (shownPeriod !== periodKey) {
    setShownPeriod(periodKey)
    setDraft((d) => ({ ...d, ...scheduleDraft(current, now, tz) }))
  }

  /**
   * The draft as the med to save. A finished med keeps its schedule and dates as
   * stored, unchecked: only its other fields are on the page.
   */
  function check(d: MedDraft): ReturnType<typeof validateMedInput> {
    if (!finished) return validateMedInput(draftToInput(d), thisYear)
    const { endDate: _end, ...own } = draftToInput(d)
    const result = validateMedInput({ ...own, schedule: { kind: 'asNeeded' }, startDate: todayDate(now, tz) }, thisYear)
    if (!result.ok) return result
    const { schedule, startDate, endDate } = current
    const input: MedInput = { ...result.input, schedule, startDate, ...(endDate === undefined ? {} : { endDate }) }
    return { ok: true, input }
  }

  const checkedResult = checked ? check(draft) : null
  const errors: MedErrors = checkedResult !== null && !checkedResult.ok ? checkedResult.errors : {}
  const change = (update: Partial<MedDraft>) => setDraft((d) => ({ ...d, ...update }))

  useEffect(() => {
    if (finished || !restartedHere.current) return
    restartedHere.current = false
    whenHeading.current?.focus()
  }, [finished])

  // After a Save that found errors: focus the first field with one, in screen order.
  useEffect(() => {
    if (errorPress === 0) return
    const field = form.current?.querySelector('[data-invalid]')
    const target = field?.querySelector<HTMLElement>(
      'input:not([type="hidden"]), [role="spinbutton"], button:not([disabled])',
    )
    target?.focus()
  }, [errorPress])

  /** Turns the buttons off for an action; false if one is running already. */
  function begin(): boolean {
    if (pendingRef.current) return false
    pendingRef.current = true
    setPending(true)
    return true
  }

  function end() {
    pendingRef.current = false
    setPending(false)
  }

  /** A write that failed: logged by its kind, the buttons back, and a toast that says so. */
  function failed(error: unknown) {
    logWriteFailure(error)
    end()
    toast({ message: t.saveFailed })
  }

  async function save() {
    if (pendingRef.current) return
    const result = check(draft)
    if (!result.ok) {
      setChecked(true)
      setErrorPress((n) => n + 1)
      return
    }
    begin()
    // R56/R58: only a new schedule itself (not new dates, not the same times in
    // another order) starts new times; then today's snoozes belong to slots that
    // drop out today (R53) and go with them.
    // They go first: if anything fails, the med keeps its old schedule, so a retry
    // still sees a change and drops the rest. The ones gone are cancelled either way.
    const changed = !finished && !sameSchedule(current.schedule, result.input.schedule)
    const dropped: Snooze[] = []
    try {
      if (changed) {
        const today = todayDate(now, tz)
        for (const snooze of await snoozesForMed(med.id)) {
          if (todayDate(snooze.slotAt, tz) !== today) continue
          await deleteSnooze(snooze.id)
          dropped.push(snooze)
        }
      }
      await updateMed(med.id, result.input, now)
    } catch (error) {
      failed(error)
      queueReminders(...dropped.map((snooze) => () => notifier.cancelSnooze(snooze.id)))
      return
    }
    toast({ message: changed ? t.newTimes : t.saved })
    if (stayed()) navigate({ name: 'meds' })
    afterWrite(notifier, dropped)
  }

  /**
   * Enter in a text field saves, as in any form. The browser won't submit this one on
   * its own: it has several text fields and no submit button (the kit's Button is type button).
   */
  function saveOnEnter(event: KeyboardEvent<HTMLFormElement>) {
    const target = event.target
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    if (!(target instanceof HTMLInputElement) || target.type !== 'text') return
    event.preventDefault()
    void save()
  }

  async function finish() {
    if (!begin()) return
    let result: { undo: Undo; cancelled: Snooze[] }
    try {
      result = await finishMed(med.id, now)
    } catch (error) {
      failed(error)
      return
    }
    toast({ message: t.finishedToast(med.name), undo: undoWith(notifier, result.undo) })
    if (stayed()) navigate({ name: 'meds' })
    afterWrite(notifier, result.cancelled)
  }

  async function restart() {
    if (!begin()) return
    let undo: Undo
    try {
      undo = await restartMed(med.id, now, tz)
    } catch (error) {
      failed(error)
      return
    }
    end()
    restartedHere.current = true
    toast({ message: t.restarted(med.name), undo: undoWith(notifier, undo) })
    afterWrite(notifier)
  }

  async function remove() {
    if (!begin()) return
    let result: { undo: Undo; cancelled: Snooze[] }
    try {
      result = await deleteMed(med.id)
    } catch (error) {
      failed(error)
      return
    }
    if (stayed()) navigate({ name: 'meds' })
    // R64: Undo is the only way back, so the toast stays until Undo, Close or a newer one.
    toast({ message: t.deleted(med.name), undo: undoWith(notifier, result.undo), persistent: true })
    afterWrite(notifier, result.cancelled)
  }

  return (
    <>
      <form
        ref={form}
        className="medform page-blocks"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        onKeyDown={saveOnEnter}
      >
        <EditSection heading={t.whatTitle}>
          <NameStep draft={draft} onChange={change} errors={errors} />
        </EditSection>
        <EditSection heading={t.whenTitle} headingRef={whenHeading}>
          {finished ? (
            <div className="medform-finished">
              <p>{t.finishedLine}</p>
              <Button variant="secondary" onPress={() => void restart()} isDisabled={pending}>
                {t.restart}
              </Button>
            </div>
          ) : (
            <ScheduleStep draft={draft} onChange={change} errors={errors} />
          )}
        </EditSection>
        <EditSection heading={t.lookTitle}>
          <LookStep draft={draft} onChange={change} errorMessage={errors.look} noLook={t.noLookEdit} />
        </EditSection>
        <div className="medform-actions">
          <Button variant="primary" onPress={() => void save()} isDisabled={pending}>
            {t.save}
          </Button>
        </div>
      </form>
      <div className="medform-manage">
        {finished ? null : (
          <div className="medform-finish">
            <p className="medform-hint">{t.finishHint}</p>
            <Button variant="secondary" onPress={() => void finish()} isDisabled={pending}>
              {t.finish(med.name)}
            </Button>
          </div>
        )}
        <Button variant="danger" onPress={() => void remove()} isDisabled={pending}>
          {t.deleteMed(med.name)}
        </Button>
      </div>
    </>
  )
}
