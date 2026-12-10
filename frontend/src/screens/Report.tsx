import { copy } from '../copy'

// Placeholder until Track F2 builds the printable report (Task F2).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function ReportScreen() {
  return <h1 tabIndex={-1}>{copy.history.reportTitle}</h1>
}
