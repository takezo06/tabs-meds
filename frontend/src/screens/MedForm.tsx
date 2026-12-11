import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type JSX } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { addMed } from '../data/meds'
import { todayDate } from '../domain/doses'
import { draftToInput, newDraft, STEP_FIELDS, tidyTimes, type MedDraft } from '../features/medform/draft'
import { LookStep } from '../features/medform/LookStep'
import { NameStep } from '../features/medform/NameStep'
import { ScheduleStep } from '../features/medform/ScheduleStep'
import { validateMedInput, type MedErrors } from '../features/medform/validate'
import { useNotifier } from '../notify/notifier'
import { navigate } from '../router'
import { Button } from '../ui/Button'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
import '../features/medform/medform.css'

// Every screen gives its <h1> tabIndex={-1} (Page does): App moves focus there after a
// navigation, so screen readers announce the screen.
/** Adds a med when `id` is undefined, else edits that med. */
export function MedFormScreen({ id }: { id?: string }) {
  // Editing is Task D2's.
  if (id !== undefined) return <h1 tabIndex={-1}>{copy.meds.editTitle}</h1>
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
    try {
      await addMed(result.input, now)
    } catch {
      savingRef.current = false
      setSaving(false)
      toast({ message: copy.meds.saveFailed })
      return
    }
    toast({ message: copy.meds.added(result.input.name) })
    // Phase 2 (Task I) shows the reminder screen here after the first med.
    navigate({ name: 'today' })
    // R81: the reminders never hold up the screen. The med is saved; the notifier
    // shows its own state, and a failure is logged by its kind only, never a name.
    void notifier.syncSchedule().catch(logReminderFailure)
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (step < STEPS) next()
  }

  return (
    <div ref={page}>
      <Page title={TITLES[step]} eyebrow={copy.meds.step(step, STEPS)} back={step === 1 ? { name: 'today' } : undefined}>
        <form className="medform" noValidate onSubmit={onSubmit}>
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

/** Logs that the reminders could not be updated, by the kind of error only (R81). */
function logReminderFailure(error: unknown): void {
  console.warn('Reminders could not be updated:', error instanceof Error ? error.name : typeof error)
}
