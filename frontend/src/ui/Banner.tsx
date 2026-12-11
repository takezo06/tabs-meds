import { useEffect, useId, type JSX } from 'react'
import { copy } from '../copy'
import { Button } from './Button'
import { useAnnounce } from './Toast'
import './ui.css'

/**
 * A calm in-page banner, such as the in-app reminder: "Time for Metformin, 1 tablet."
 * with Take and Snooze 10 min. A region named by its title, never role="alert". When
 * it appears (or its words change) it is said once, politely, through the
 * ToastProvider's announcer, which was on the page before it. Actions are secondary
 * buttons unless they ask to be primary; a Close button shows when it can be dismissed.
 * Where it sits on the screen is up to the caller.
 */
export function Banner({
  title,
  body,
  actions,
  onDismiss,
}: {
  title: string
  body?: string
  actions: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' }[]
  onDismiss?: () => void
}): JSX.Element {
  const titleId = useId()
  const announce = useAnnounce()
  const words = body ? `${title} ${body}` : title

  useEffect(() => {
    announce(words)
    return () => announce('') // gone: nobody should come across its words later
  }, [announce, words])

  return (
    <section className="banner" aria-labelledby={titleId}>
      <div className="banner-header">
        <p id={titleId} className="banner-title">
          {title}
        </p>
        {onDismiss ? (
          <Button variant="quiet" onPress={onDismiss}>
            {copy.common.close}
          </Button>
        ) : null}
      </div>
      {body ? <p className="banner-body">{body}</p> : null}
      <div className="banner-actions">
        {actions.map((action) => (
          <Button key={action.label} variant={action.variant ?? 'secondary'} onPress={action.onPress}>
            {action.label}
          </Button>
        ))}
      </div>
    </section>
  )
}
