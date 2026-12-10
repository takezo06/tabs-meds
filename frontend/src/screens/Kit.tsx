// Placeholder until Track B builds the UI kit page (Task B1). The page exists in
// development and e2e builds only and App loads it lazily, so production builds
// carry none of it; its words live here rather than in copy.ts for the same reason.
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function KitScreen() {
  return <h1 tabIndex={-1}>UI kit</h1>
}
