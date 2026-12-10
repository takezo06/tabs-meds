import { copy } from '../copy'

// Placeholder until Track E builds the missed-dose screen (Task E2).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function MissedScreen() {
  return <h1 tabIndex={-1}>{copy.missed.title}</h1>
}
