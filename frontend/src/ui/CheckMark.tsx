import type { JSX } from 'react'
import { IconCheck } from './icons'
import { useChangeCount } from './useChangeCount'
import './ui.css'

/**
 * A choice card's mark: a check in a filled shape once selected. Newly selected, it pops in and
 * its check draws itself; never on first render. `className` shapes it (a checkbox's is square).
 */
export function CheckMark({ isSelected, className }: { isSelected: boolean; className?: string }): JSX.Element {
  const changes = useChangeCount(isSelected)
  const entering = isSelected && changes > 0
  return (
    <span
      key={entering ? changes : 0}
      className={className ? `choice-mark ${className}` : 'choice-mark'}
      data-enter={entering || undefined}
    >
      {isSelected ? <IconCheck /> : null}
    </span>
  )
}
