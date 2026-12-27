import type { JSX } from 'react'
import type { Med, MedColor, Shape } from '../domain/types'
import './ui.css'

/** The pill's own color, the same in both themes: it is the med's, not the app's. */
const FILL: Record<MedColor, string> = {
  white: '#FFFFFF',
  yellow: '#F5C542',
  orange: '#F28C38',
  pink: '#F4A3C4',
  red: '#D94A4A',
  blue: '#4A86D9',
  green: '#45A86E',
  brown: '#8E5B34',
}

/**
 * One drawing per shape on Lucide's 24-unit grid (droplet, syringe and pill are Lucide's
 * own outlines, closed so they take a fill; ISC © Lucide Icons and Contributors). The
 * body takes the med's color (no fill: the neutral generic pill); every line takes
 * the outline color from ui.css, so a white or yellow pill shows on a white card.
 */
function drawing(shape: Shape | null, fill: string | undefined): JSX.Element {
  const body = fill === undefined ? 'med-icon-body med-icon-neutral' : 'med-icon-body'
  switch (shape) {
    case 'round': // a scored round tablet
      return (
        <>
          <circle className={body} fill={fill} cx="12" cy="12" r="8.5" />
          <path className="med-icon-line" d="M5.5 12h13" />
        </>
      )
    case 'oval':
      return <ellipse className={body} fill={fill} cx="12" cy="12" rx="10" ry="6.5" />
    case 'capsule': // two halves, side by side
      return (
        <>
          <rect className={body} fill={fill} x="2" y="6.5" width="20" height="11" rx="5.5" />
          <path className="med-icon-line" d="M12 6.5v11" />
        </>
      )
    case 'liquid': // Lucide droplet
      return (
        <path
          className={body}
          fill={fill}
          d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"
        />
      )
    case 'injection': // Lucide syringe, its barrel filled
      return (
        <>
          <path className={body} fill={fill} d="M19 9 8.7 19.3c-1 1-2.5 1-3.4 0l-.6-.6c-1-1-1-2.5 0-3.4L15 5z" />
          <path className="med-icon-line" d="m18 2 4 4" />
          <path className="med-icon-line" d="m17 7 3-3" />
          <path className="med-icon-line" d="m9 11 4 4" />
          <path className="med-icon-line" d="m5 19-3 3" />
          <path className="med-icon-line" d="m14 4 6 6" />
        </>
      )
    case 'inhaler': // a canister in an L-shaped holder, the mouthpiece to the left
      return (
        <>
          <rect className="med-icon-neutral" x="12.5" y="2" width="5" height="8" rx="1.5" />
          <path
            className={body}
            fill={fill}
            d="M10.5 10a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h4z"
          />
        </>
      )
    case 'other':
    case null: // Lucide pill
      return (
        <>
          <path className={body} fill={fill} d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7z" />
          <path className="med-icon-line" d="m8.5 8.5 7 7" />
        </>
      )
  }
}

/**
 * A med's look: its shape in its color, on a soft round badge (the kit's list rows).
 * With a label ("White oval tablet") it is an image by that name; with `null` it is
 * decoration, hidden from screen readers. Without a look, a neutral generic pill.
 * `size` is in px and stays put when the text grows, like the tab bar's icons. The default is
 * also in --row-words (tokens.css), where a list row's divider starts.
 */
export function MedIcon({ look, label, size = 40 }: { look?: Med['look']; label: string | null; size?: number }): JSX.Element {
  const a11y = label === null ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }
  return (
    <svg className="med-icon" width={size} height={size} viewBox="0 0 40 40" {...a11y}>
      <circle className="med-icon-badge" cx="20" cy="20" r="20" />
      <g className="med-icon-shape" transform="translate(8 8)">
        {drawing(look?.shape ?? null, look && FILL[look.color])}
      </g>
    </svg>
  )
}
