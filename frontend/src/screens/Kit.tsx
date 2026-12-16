import { useId, useState, type JSX } from 'react'
import { COLORS, SHAPES as SHAPE_KINDS, type DoseStatus, type LocalTime, type Med, type Shape } from '../domain/types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ChoiceGroup } from '../ui/ChoiceGroup'
import { IconCheck, IconDash, IconSkip } from '../ui/icons'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { Sheet } from '../ui/Sheet'
import { StatusChip } from '../ui/StatusChip'
import { TimeInput } from '../ui/TimeInput'
import { useToast } from '../ui/Toast'
import { HistorySkeleton } from './History'
import { MedsSkeleton } from './Meds'
import { TodaySkeleton } from './Today'
import './kit.css'

// The UI kit page, /__kit: every shared component in a light panel and a dark panel,
// with sample content, then a sample sheet and sample toasts. It exists in development
// and e2e builds only and App loads it lazily, so production builds carry none of it;
// its words live here rather than in copy.ts for the same reason.

type Look = NonNullable<Med['look']>

const STATUSES: DoseStatus[] = ['taken', 'due', 'later', 'missed', 'skipped']

const SHAPES: { look: Look; label: string }[] = [
  { look: { shape: 'round', color: 'white' }, label: 'White round tablet' },
  { look: { shape: 'oval', color: 'white' }, label: 'White oval tablet' },
  { look: { shape: 'capsule', color: 'yellow' }, label: 'Yellow capsule' },
  { look: { shape: 'liquid', color: 'pink' }, label: 'Pink liquid' },
  { look: { shape: 'injection', color: 'blue' }, label: 'Blue injection' },
  { look: { shape: 'inhaler', color: 'orange' }, label: 'Orange inhaler' },
  { look: { shape: 'other', color: 'green' }, label: 'Green pill' },
]

// Times as domain/format.ts gives them, with a plain space before AM or PM.
const DOSES: { name: string; amount: string; time: string; look: Look; status: DoseStatus; takenAt?: string }[] = [
  { name: 'Metformin', amount: '1 tablet', time: '8:00 AM', look: { shape: 'oval', color: 'white' }, status: 'taken', takenAt: '8:02 AM' },
  { name: 'Vitamin D', amount: '1 capsule', time: '8:00 AM', look: { shape: 'capsule', color: 'yellow' }, status: 'missed' },
  { name: 'Amlodipine', amount: '1 tablet', time: '1:00 PM', look: { shape: 'round', color: 'white' }, status: 'due' },
  { name: 'Metformin', amount: '1 tablet', time: '9:00 PM', look: { shape: 'oval', color: 'white' }, status: 'later' },
]

/** A no-break space: "10 min" and a time in a plain-text title stay on one line. */
const NBSP = String.fromCharCode(0x00a0)

const nothing = () => {}

const SHAPE_NAMES: Record<Shape, string> = {
  round: 'Round',
  oval: 'Oval',
  capsule: 'Capsule',
  liquid: 'Liquid',
  injection: 'Injection',
  inhaler: 'Inhaler',
  other: 'Other',
}

const THEMES = [
  { value: 'system', label: 'Same as phone', description: 'Light or dark, as your phone is set' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const

type Often = 'daily' | 'someDays' | 'asNeeded'

const OFTEN: readonly { value: Often; label: string }[] = [
  { value: 'daily', label: 'Every day' },
  { value: 'someDays', label: 'On some days' },
  { value: 'asNeeded', label: 'Only when needed' },
]

/** Choice groups as Settings and the med form use them: a list, a grid of pictures, and one still to answer. */
function ChoiceSamples(): JSX.Element {
  const [theme, setTheme] = useState<(typeof THEMES)[number]['value'] | null>('system')
  const [shape, setShape] = useState<Shape | null>('oval')
  const [often, setOften] = useState<Often | null>(null)
  return (
    <div className="kit-stack kit-fields">
      <ChoiceGroup label="Theme" value={theme} onChange={setTheme} options={THEMES} />
      <ChoiceGroup
        label="Shape"
        layout="grid"
        value={shape}
        onChange={setShape}
        options={SHAPE_KINDS.map((value) => ({
          value,
          label: (
            <>
              <MedIcon look={{ shape: value, color: 'white' }} label={null} size={32} />
              {SHAPE_NAMES[value]}
            </>
          ),
        }))}
      />
      <ChoiceGroup
        label="How often?"
        value={often}
        onChange={setOften}
        options={OFTEN}
        errorMessage={often === null ? 'Pick how often you take it.' : undefined}
      />
    </div>
  )
}

/** Time inputs on the phone's own clock and on a 24-hour one, and one with a description and an error. */
function TimeSamples(): JSX.Element {
  const [dose, setDose] = useState<LocalTime | null>('08:00')
  const [evening, setEvening] = useState<LocalTime | null>('21:00')
  const [taken, setTaken] = useState<LocalTime | null>('21:30')
  return (
    <div className="kit-stack kit-fields">
      <div className="kit-stack">
        <TimeInput label="Dose time" value={dose} onChange={setDose} />
        <p className="kit-value">Value: {dose ?? 'none'}</p>
      </div>
      <TimeInput label="Dose time, 24-hour clock" value={evening} onChange={setEvening} hourCycle={24} />
      <TimeInput
        label="Taken at"
        value={taken}
        onChange={setTaken}
        description="When you took it."
        errorMessage="Pick a time that has passed."
      />
    </div>
  )
}

/** The same samples in each panel: only the theme differs. */
function Samples(): JSX.Element {
  return (
    <>
      <h3>Buttons</h3>
      <div className="kit-stack">
        <Button variant="primary" size="large" onPress={nothing}>
          <IconCheck />
          Take
        </Button>
        <Button variant="secondary" size="large" onPress={nothing}>
          {`Snooze 10${NBSP}min`}
        </Button>
      </div>
      <div className="kit-row">
        <Button variant="secondary" onPress={nothing}>
          <IconSkip />
          Skip this dose
        </Button>
        <Button variant="quiet" onPress={nothing}>
          Undo
        </Button>
        <Button variant="danger" onPress={nothing}>
          Delete
        </Button>
        <Button variant="primary" onPress={nothing} isDisabled>
          Save
        </Button>
      </div>

      <h3>Reminder banner</h3>
      <Banner
        title="Time for Metformin, 1 tablet."
        body={`After breakfast · 8:00${NBSP}AM`}
        actions={[
          { label: 'Take', onPress: nothing, variant: 'primary' },
          { label: `Snooze 10${NBSP}min`, onPress: nothing },
        ]}
        onDismiss={nothing}
      />

      <h3>Choices</h3>
      <ChoiceSamples />

      <h3>Time</h3>
      <TimeSamples />

      <h3>Status chips</h3>
      <div className="kit-row">
        {STATUSES.map((status) => (
          <StatusChip key={status} status={status} />
        ))}
        <StatusChip status="taken" time="8:02 AM" />
      </div>

      <h3>Med icons</h3>
      <ul className="kit-row kit-list">
        {SHAPES.map(({ look, label }) => (
          <li key={label}>
            <MedIcon look={look} label={label} />
          </li>
        ))}
        <li>
          <MedIcon label="No look saved" />
        </li>
      </ul>
      <ul className="kit-row kit-list">
        {COLORS.map((color) => (
          <li key={color}>
            <MedIcon look={{ shape: 'capsule', color }} label={`${color[0].toUpperCase()}${color.slice(1)} capsule`} size={32} />
          </li>
        ))}
      </ul>

      <h3>Doses</h3>
      <ul className="kit-list kit-doses">
        {DOSES.map((dose) => (
          <li key={`${dose.name} ${dose.time}`} className="kit-dose">
            <MedIcon look={dose.look} label={null} />
            <div className="kit-dose-body">
              <div className="kit-dose-text">
                <p className="kit-dose-name">{dose.name}</p>
                <p className="kit-dose-detail">
                  {dose.amount} · <span className="kit-time">{dose.time}</span>
                </p>
              </div>
              <StatusChip status={dose.status} time={dose.takenAt} />
            </div>
          </li>
        ))}
      </ul>

      <h3>Skeletons</h3>
      <p className="kit-note">Where a screen&rsquo;s words will be, once it has waited 300 ms for its data. Today, Meds and History.</p>
      <div className="kit-skeletons">
        <TodaySkeleton />
        <MedsSkeleton />
        <HistorySkeleton />
      </div>
    </>
  )
}

function ThemePanel({ theme, title }: { theme: 'light' | 'dark'; title: string }): JSX.Element {
  const titleId = useId()
  return (
    <section className="kit-panel" data-theme={theme} aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      <Samples />
    </section>
  )
}

export function KitScreen(): JSX.Element {
  const [sheetOpen, setSheetOpen] = useState(false)
  const close = () => setSheetOpen(false)
  const sheetTitleId = useId()
  const toastTitleId = useId()
  const toast = useToast()
  // As the log sheet will: the sheet closes, and the toast says what was logged.
  const taken = () => {
    close()
    toast({ message: `Got it. Logged at 8:02${NBSP}AM.`, undo: nothing })
  }

  return (
    <Page title="UI kit" eyebrow="Development only" back={{ name: 'today' }}>
      <p className="kit-intro">The parts every screen is built from, in the light theme and the dark one.</p>
      <div className="kit-themes">
        <ThemePanel theme="light" title="Light theme" />
        <ThemePanel theme="dark" title="Dark theme" />
      </div>

      <section className="kit-section" aria-labelledby={sheetTitleId}>
        <h2 id={sheetTitleId}>Sheet</h2>
        <p>Slides up over the screen for one short question. It follows the phone&rsquo;s theme.</p>
        <Button variant="secondary" onPress={() => setSheetOpen(true)}>
          Open a sample sheet
        </Button>
      </section>

      <section className="kit-section" aria-labelledby={toastTitleId}>
        <h2 id={toastTitleId}>Toast</h2>
        <p>
          Rises above the tab bar for a few seconds, often with Undo, in the other theme&rsquo;s colors. One that
          undoes a deletion stays, with Close, until it is closed. A new one takes the place of the last.
        </p>
        <div className="kit-row">
          <Button variant="secondary" onPress={() => toast({ message: `Got it. Logged at 9:01${NBSP}PM.`, undo: nothing })}>
            Show a toast
          </Button>
          <Button
            variant="secondary"
            onPress={() =>
              toast({
                message: `Got it. Logged Metformin and Vitamin D at 8:02${NBSP}AM. Your next dose is Lisinopril at 9:00${NBSP}PM.`,
                undo: nothing,
                durationMs: 10_000,
              })
            }
          >
            Show a long toast
          </Button>
          <Button variant="secondary" onPress={() => toast({ message: 'Deleted Metformin.', undo: nothing, persistent: true })}>
            Show one that stays
          </Button>
          <Button variant="secondary" onPress={() => toast({ message: 'Saved.' })}>
            Show one without Undo
          </Button>
          <Button
            variant="secondary"
            onPress={() => toast({ message: `Skipped Vitamin D, 8:00${NBSP}AM.`, undo: () => Promise.reject(new Error('kit')) })}
          >
            Show an Undo that fails
          </Button>
        </div>
      </section>

      <Sheet isOpen={sheetOpen} onClose={close} title={`Metformin, 8:00${NBSP}AM`}>
        <p className="kit-sheet-detail">1 tablet · after breakfast</p>
        <p className="kit-sheet-question">Did you take it?</p>
        <div className="kit-stack">
          <Button variant="primary" size="large" onPress={taken}>
            <IconCheck />
            Taken
          </Button>
          <Button variant="secondary" size="large" onPress={close}>
            <IconDash />
            Skipped
          </Button>
        </div>
      </Sheet>
    </Page>
  )
}
