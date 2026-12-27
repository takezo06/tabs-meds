import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AccountOffer } from './features/account/AccountOffer'
import { CommandMenu } from './features/commands/CommandMenu'
import { OpenCommandMenu } from './features/commands/openMenu'
import { useShortcuts } from './features/commands/useShortcuts'
import { EndedCourses } from './features/doses/EndedCourses'
import { InAppReminder } from './features/doses/InAppReminder'
import { MissedRedirect } from './features/doses/MissedRedirect'
import { pathOf, useRoute, type Route } from './router'
import { AccountScreen } from './screens/Account'
import { AddPersonScreen } from './screens/AddPerson'
import { HistoryScreen } from './screens/History'
import { MedFormScreen } from './screens/MedForm'
import { MedsScreen } from './screens/Meds'
import { MissedScreen } from './screens/Missed'
import { PeopleScreen } from './screens/People'
import { PersonScreen } from './screens/Person'
import { RemindersScreen } from './screens/Reminders'
import { ScreenErrorBoundary } from './ScreenErrorBoundary'
import { ReportScreen } from './screens/Report'
import { SettingsScreen } from './screens/Settings'
import { TodayScreen } from './screens/Today'
import { TabBar } from './TabBar'
import { ToastProvider } from './ui/Toast'

// The UI kit page exists in development and e2e builds only, under the same check as
// its route (router.tsx). Loaded lazily inside that check, it is left out of
// production builds entirely.
const KitScreen =
  import.meta.env.DEV || import.meta.env.MODE === 'e2e'
    ? lazy(() => import('./screens/Kit').then((module) => ({ default: module.KitScreen })))
    : null

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'today':
      return <TodayScreen />
    case 'meds':
      return <MedsScreen />
    case 'medNew':
      return <MedFormScreen />
    case 'medEdit':
      return <MedFormScreen id={route.id} />
    case 'history':
      return <HistoryScreen />
    case 'report':
      return <ReportScreen />
    case 'settings':
      return <SettingsScreen />
    case 'missed':
      return <MissedScreen />
    case 'reminders':
      return <RemindersScreen />
    case 'people':
      return <PeopleScreen />
    case 'person':
      return <PersonScreen linkId={route.linkId} />
    case 'add':
      return <AddPersonScreen username={route.username} />
    case 'account':
      return <AccountScreen mode={route.mode} />
    case 'kit':
      return (
        KitScreen && (
          <Suspense fallback={null}>
            <KitScreen />
          </Suspense>
        )
      )
  }
}

export default function App() {
  const route = useRoute()
  const path = pathOf(route)
  const main = useRef<HTMLElement>(null)
  const shownPath = useRef(path)
  const refusedFocus = useRef<HTMLElement | null>(null)
  const [coursesChecked, setCoursesChecked] = useState(0) // finished ended-course checks
  const [menuOpen, setMenuOpen] = useState(false)
  const openMenu = useCallback(() => setMenuOpen(true), [])
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  // Ctrl+K (⌘K on a Mac) opens the command menu; G then a letter, and N, go places (features/commands).
  useShortcuts(openMenu)

  // After a navigation to another screen (not on first load, and not when only the
  // query string changes), the new screen starts at the top and its heading takes
  // focus, so screen readers announce it; a screen without an <h1> gets main focused
  // instead. Either is made focusable from script if needed; main only until focus
  // leaves it, or every later tap on its plain text would focus all of main again.
  // Before paint: no scroll flash.
  useLayoutEffect(() => {
    if (shownPath.current === path) return
    shownPath.current = path
    window.scrollTo(0, 0)
    const target = main.current?.querySelector<HTMLElement>('h1') ?? main.current
    if (!target) return
    if (!target.hasAttribute('tabindex')) {
      target.tabIndex = -1
      if (target === main.current) {
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true })
      }
    }
    target.focus()
    refusedFocus.current = document.activeElement === target ? null : target
  }, [path])

  // A sheet that the navigation closed (Export, then Printable report) leaves the page inert
  // until React Aria's cleanup, an effect that runs after the one above, so the focus was
  // refused: it is given now, unless something on the new screen has taken focus meanwhile.
  useEffect(() => {
    const target = refusedFocus.current
    refusedFocus.current = null
    if (target?.isConnected && (document.activeElement === null || document.activeElement === document.body)) target.focus()
  }, [path])

  return (
    // One toast for the whole app: a toast and its Undo outlive the screen that showed them.
    <ToastProvider>
      {/* Courses that ended before today are finished on start and on each return to the app. */}
      <EndedCourses onChecked={() => setCoursesChecked((count) => count + 1)} />
      {/* Then, from Today on start and on each return to the app, the missed-dose screen if a dose was missed. */}
      <MissedRedirect checks={coursesChecked} />
      {/* Once per device, on Today, when there is a med and no account. */}
      <AccountOffer />
      <div className="app">
        <main ref={main}>
          {/* The in-app reminder: above every screen but the med form and the missed-dose screen. */}
          <InAppReminder />
          {/* Keyed by path, so a screen starts fresh for each route (e.g. editing another med).
              A screen that fails to render shows a plain screen, never a blank page. */}
          <ScreenErrorBoundary key={path}>
            {/* Settings' Open command menu button opens it too. */}
            <OpenCommandMenu.Provider value={openMenu}>
              <Screen route={route} />
            </OpenCommandMenu.Provider>
          </ScreenErrorBoundary>
        </main>
        <TabBar />
      </div>
      {/* Inside the toast's provider: a Take chosen from the menu shows the same Undo toast as the Next card's. */}
      <CommandMenu isOpen={menuOpen} onClose={closeMenu} />
    </ToastProvider>
  )
}
