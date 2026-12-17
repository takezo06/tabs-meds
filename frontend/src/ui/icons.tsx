import type { JSX, ReactNode } from 'react'
import './ui.css'

// Line icons from Lucide (lucide.dev): ISC © Lucide Icons and Contributors, as in the
// tab bar. Every icon stands beside a word that carries the meaning (BRAND.md: icons
// always come with a text label), so each is hidden from screen readers. They take
// the text color and grow with the text.

function Icon({ children }: { children: ReactNode }): JSX.Element {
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
      {children}
    </svg>
  )
}

/** check: Taken, and the Take buttons */
export function IconCheck(): JSX.Element {
  return (
    <Icon>
      <path d="M20 6 9 17l-5-5" pathLength={1} />
    </Icon>
  )
}

/** clock: Later */
export function IconClock(): JSX.Element {
  return (
    <Icon>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </Icon>
  )
}

/** bell: Due now */
export function IconBell(): JSX.Element {
  return (
    <Icon>
      <path d="M10.268 21a2 2 0 0 0 3.464 0" />
      <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
    </Icon>
  )
}

/** triangle-alert, a warning triangle with "!": Missed */
export function IconAlert(): JSX.Element {
  return (
    <Icon>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Icon>
  )
}

/** minus, a dash: Skipped */
export function IconDash(): JSX.Element {
  return (
    <Icon>
      <path d="M5 12h14" />
    </Icon>
  )
}

/** skip-forward: the Skip buttons */
export function IconSkip(): JSX.Element {
  return (
    <Icon>
      <path d="M21 4v16" />
      <path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z" />
    </Icon>
  )
}

/** chevron-left: back links */
export function IconChevronLeft(): JSX.Element {
  return (
    <Icon>
      <path d="m15 18-6-6 6-6" />
    </Icon>
  )
}
