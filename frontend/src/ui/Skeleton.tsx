import type { CSSProperties, JSX, ReactNode } from 'react'
import './ui.css'

/**
 * A gray block where a screen's words or picture will be, while its data loads. Hidden from
 * screen readers (the page region says it is busy), and still: nothing moves, so there is
 * nothing to turn off for reduced motion. With no height it is one line of the text around it
 * (1lh); size and shape come from the CSS, set through custom properties so the lengths
 * (rem, px, a token) stay as given.
 */
export function SkeletonBlock({ width, height }: { width?: string; height?: string }): JSX.Element {
  const style = { '--skeleton-width': width, '--skeleton-height': height } as CSSProperties
  return <span className="skeleton" data-line={height === undefined ? '' : undefined} aria-hidden="true" style={style} />
}

/** A whole skeleton screen: the loaded layout's own containers, with blocks for their content. Nothing in it is read or pressed. */
export function SkeletonGroup({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="skeleton-group" aria-hidden="true">
      {children}
    </div>
  )
}
