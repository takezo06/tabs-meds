import type { JSX, Ref } from 'react'
import { copy } from '../../copy'
import { Button } from '../../ui/Button'
import './reminders.css'

const r = copy.reminders

/**
 * share, from Lucide (lucide.dev, ISC © Lucide Icons and Contributors), as ui/icons.tsx: a box
 * with an arrow up, like Safari's Share button. Always beside the word "Share", so hidden from
 * screen readers.
 */
function IconShare(): JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2v13" />
      <path d="m16 6-4-4-4 4" />
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
    </svg>
  )
}

/**
 * The iPhone install guide (R115): web push works on an iPhone only once Tabs is on the home
 * screen. One line, three numbered steps with the words the phone shows in bold (Share with its
 * icon), then Got it.
 */
export function InstallGuide({ onDone, leadRef }: { onDone: () => void; leadRef?: Ref<HTMLParagraphElement> }): JSX.Element {
  return (
    <div className="reminders-view page-blocks">
      <p className="reminders-lead" ref={leadRef} tabIndex={-1}>
        {r.installLead}
      </p>
      <ol className="reminders-steps">
        {r.installSteps.map((step, index) => (
          <li key={step.strong}>
            {step.before}
            <strong className={index === 0 ? 'reminders-share' : undefined}>
              {index === 0 ? <IconShare /> : null}
              {step.strong}
            </strong>
            {step.after}
          </li>
        ))}
      </ol>
      <div className="reminders-actions">
        <Button variant="primary" size="large" onPress={onDone}>
          {r.gotIt}
        </Button>
      </div>
    </div>
  )
}
