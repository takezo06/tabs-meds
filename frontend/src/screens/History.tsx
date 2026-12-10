import { copy } from '../copy'

// Placeholder until Track F2 builds History (Task F2).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function HistoryScreen() {
  return <h1 tabIndex={-1}>{copy.history.title}</h1>
}
