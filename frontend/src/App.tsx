import { useLayoutEffect, useRef } from 'react'
import { copy } from './copy'
import { Link, pathOf, useRoute, type Route } from './router'
import { HistoryScreen } from './screens/History'
import { KitScreen } from './screens/Kit'
import { MedFormScreen } from './screens/MedForm'
import { MedsScreen } from './screens/Meds'
import { MissedScreen } from './screens/Missed'
import { RemindersScreen } from './screens/Reminders'
import { ReportScreen } from './screens/Report'
import { SettingsScreen } from './screens/Settings'
import { TodayScreen } from './screens/Today'

// The four bottom tabs, icon and word (DESIGN.md §4). They show on these four screens only.
const TABS = [
  { route: { name: 'today' }, label: copy.nav.today, icon: 'M5 12l4 4 10-10' },
  {
    route: { name: 'meds' },
    label: copy.nav.meds,
    icon: 'M7 17L17 7a3.5 3.5 0 0 0-5-5L2 12a3.5 3.5 0 0 0 5 5zM7 7l5 5',
  },
  { route: { name: 'history' }, label: copy.nav.history, icon: 'M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5' },
  { route: { name: 'settings' }, label: copy.nav.settings, icon: 'M4 6h16M4 12h16M4 18h16' },
] as const satisfies readonly { route: Route; label: string; icon: string }[]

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
    case 'kit':
      return <KitScreen />
  }
}

export default function App() {
  const route = useRoute()
  const path = pathOf(route)
  const main = useRef<HTMLElement>(null)
  const shownPath = useRef(path)

  // After a navigation to another screen (not on first load, and not when only the
  // query string changes), the new screen starts at the top and its heading takes
  // focus, so screen readers announce it. Before paint: no scroll flash.
  useLayoutEffect(() => {
    if (shownPath.current === path) return
    shownPath.current = path
    window.scrollTo(0, 0)
    main.current?.querySelector<HTMLElement>('h1')?.focus()
  }, [path])

  const hasTabBar = TABS.some((tab) => tab.route.name === route.name)

  return (
    <div className="app">
      <main ref={main}>
        {/* Keyed by path, so a screen starts fresh for each route (e.g. editing another med). */}
        <Screen key={path} route={route} />
      </main>
      {hasTabBar && (
        <nav className="tabbar" aria-label={copy.nav.label}>
          {TABS.map((tab) => (
            <Link key={tab.route.name} to={tab.route}>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={tab.icon} />
              </svg>
              {tab.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}
