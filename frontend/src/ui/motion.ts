// The motion tokens (styles/tokens.css) that scripts need too. CSS can't hand them over: scripts want them
// as numbers, before any style is read. styles/tokens.test.ts fails when one side changes alone.

/** --ease-glide, without linear(): fast off the mark, a long settle, no overshoot. */
export const EASE_GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)'
/** --dur-glide */
export const GLIDE_MS = 380
/** --dur-fade */
export const FADE_MS = 150
/** The last block's delay and its rise as a screen opens: 4 x --stagger-open + --dur-open. */
export const OPEN_MS = 350
/** --dur-confirm: how long the Next card's big button shows the check of a take.
    Shorter than SETTLE_MS (pressGuard.ts), so it is gone before the button takes presses again. */
export const CONFIRM_MS = 500
