import { useId, useState, type JSX } from 'react'
import { COLORS, type DoseStatus, type Med } from '../domain/types'
import { Button } from '../ui/Button'
import { IconCheck, IconDash, IconSkip } from '../ui/icons'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { Sheet } from '../ui/Sheet'
import { StatusChip } from '../ui/StatusChip'
import './kit.css'

// The UI kit page, /__kit: every shared component in a light panel and a dark panel,
// with sample content, and a sample sheet. It exists in development and e2e builds
// only and App loads it lazily, so production builds carry none of it; its words live
// here rather than in copy.ts for the same reason.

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
        <Button variant="primary" onPress={nothing} isDisabled>
          Save
        </Button>
      </div>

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

  return (
    <Page title="UI kit" eyebrow="Development only" back={{ name: 'today' }}>
      <p className="kit-intro">The parts every screen is built from, in the light theme and the dark one.</p>
      <div className="kit-themes">
        <ThemePanel theme="light" title="Light theme" />
        <ThemePanel theme="dark" title="Dark theme" />
      </div>

      <section className="kit-sheet" aria-labelledby={sheetTitleId}>
        <h2 id={sheetTitleId}>Sheet</h2>
        <p>Slides up over the screen for one short question. It follows the phone&rsquo;s theme.</p>
        <Button variant="secondary" onPress={() => setSheetOpen(true)}>
          Open a sample sheet
        </Button>
      </section>

      <Sheet isOpen={sheetOpen} onClose={close} title={`Metformin, 8:00${NBSP}AM`}>
        <p className="kit-sheet-detail">1 tablet · after breakfast</p>
        <p className="kit-sheet-question">Did you take it?</p>
        <div className="kit-stack">
          <Button variant="primary" size="large" onPress={close}>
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
