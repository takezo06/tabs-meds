import { useId, type JSX } from 'react'
import { copy } from '../../copy'
import './reminders.css'

const r = copy.reminders

/** How to allow notifications again in Chrome on Android, when the browser blocks them. */
export function AllowSteps(): JSX.Element {
  const titleId = useId()
  return (
    <div className="reminders-allow">
      <p id={titleId} className="reminders-allow-title">
        {r.allowTitle}
      </p>
      <ol className="reminders-steps" aria-labelledby={titleId}>
        {r.allowSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  )
}
