import { copy } from '../copy'

// Placeholder until Track E builds Today (Task E1).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function TodayScreen() {
  return <h1 tabIndex={-1}>{copy.today.title}</h1>
}
