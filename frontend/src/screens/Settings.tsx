import { copy } from '../copy'

// Placeholder until Track F1 builds Settings (Task F1).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function SettingsScreen() {
  return <h1 tabIndex={-1}>{copy.settings.title}</h1>
}
