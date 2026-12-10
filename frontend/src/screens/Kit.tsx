import { copy } from '../copy'

// Placeholder until Track B builds the UI kit page (Task B1), which exists in
// development and e2e builds only. Every screen gives its <h1> tabIndex={-1}:
// App moves focus there after a navigation, so screen readers announce the screen.
export function KitScreen() {
  return <h1 tabIndex={-1}>{copy.common.kitTitle}</h1>
}
