import { useLayoutEffect, useRef, type ReactNode } from 'react'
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

// The four bottom tabs, icon and word (DESIGN.md §4, kit board 6). They show on these four screens only.
// Lucide icons (lucide.dev): ISC © Lucide Icons and Contributors; calendar also MIT © Cole Bemis (Feather).
const TABS = [
  {
    route: { name: 'today' },
    label: copy.nav.today,
    icon: (
      // calendar
      <>
        <path d="M8 2v3" />
        <path d="M16 2v3" />
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M3 9h18" />
      </>
    ),
  },
  {
    route: { name: 'meds' },
    label: copy.nav.meds,
    icon: (
      // pill
      <>
        <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7" />
        <path d="m8.5 8.5 7 7" />
      </>
    ),
  },
  {
    route: { name: 'history' },
    label: copy.nav.history,
    icon: (
      // rotate-ccw-clock (formerly "history")
      <>
        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <path d="M3 3v5h5" />
        <path d="M12 7v5l4 2" />
      </>
    ),
  },
  {
    route: { name: 'settings' },
    label: copy.nav.settings,
    icon: (
      // settings (a cog)
      <>
        <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  },
] as const satisfies readonly { route: Route; label: string; icon: ReactNode }[]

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
  const hasTabBar = TABS.some((tab) => tab.route.name === route.name)
  const main = useRef<HTMLElement>(null)
  const tabBar = useRef<HTMLElement>(null)
  const shownPath = useRef(path)

  // The tab bar's height, published as --tabbar-height on <html> (0px on screens
  // without it): main's bottom room, focus scrolling and toasts all clear it, at any
  // text size. ResizeObserver keeps it current; where it's missing, measure once.
  useLayoutEffect(() => {
    const root = document.documentElement.style
    const bar = tabBar.current
    const publish = () => root.setProperty('--tabbar-height', `${bar ? bar.getBoundingClientRect().height : 0}px`)
    publish()
    let observer: ResizeObserver | undefined
    if (bar && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(publish)
      observer.observe(bar, { box: 'border-box' })
    }
    return () => {
      observer?.disconnect()
      root.removeProperty('--tabbar-height')
    }
  }, [hasTabBar])

  // After a navigation to another screen (not on first load, and not when only the
  // query string changes), the new screen starts at the top and its heading takes
  // focus, so screen readers announce it. Before paint: no scroll flash.
  useLayoutEffect(() => {
    if (shownPath.current === path) return
    shownPath.current = path
    window.scrollTo(0, 0)
    main.current?.querySelector<HTMLElement>('h1')?.focus()
  }, [path])

  return (
    <div className="app">
      <main ref={main}>
        {/* Keyed by path, so a screen starts fresh for each route (e.g. editing another med). */}
        <Screen key={path} route={route} />
      </main>
      {hasTabBar && (
        <nav ref={tabBar} className="tabbar" aria-label={copy.nav.label}>
          {TABS.map((tab) => (
            <Link key={tab.route.name} to={tab.route}>
              {/* On the current tab the icon sits in a filled pill: a cue beyond color. */}
              <span className="tabbar-icon">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {tab.icon}
                </svg>
              </span>
              {tab.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}
