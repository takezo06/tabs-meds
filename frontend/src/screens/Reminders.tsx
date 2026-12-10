import { copy } from '../copy'

// Placeholder until Track I builds the reminder permission screen (Task I1).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function RemindersScreen() {
  return <h1 tabIndex={-1}>{copy.reminders.title}</h1>
}
