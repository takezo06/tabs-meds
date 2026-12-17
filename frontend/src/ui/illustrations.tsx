import type { JSX } from 'react'

/**
 * Today with no meds yet: a capsule and a small check, in lines that draw themselves once when
 * the screen mounts (features/doses/doses.css). Decorative: the words beside it say it all.
 */
export function IllustrationEmpty(): JSX.Element {
  return (
    <svg
      className="today-illustration"
      viewBox="0 0 80 80"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <g transform="rotate(-35 40 40)">
        <path pathLength={1} d="M25 29H55A11 11 0 0 1 55 51H25A11 11 0 0 1 25 29Z" />
        <path pathLength={1} d="M40 29V51" />
      </g>
      <path pathLength={1} d="M52 64l6 6 12-13" />
    </svg>
  )
}
