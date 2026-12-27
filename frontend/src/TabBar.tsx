import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { useAccount } from './account/store'
import { copy } from './copy'
import { Link, useRoute, type Route } from './router'

// The bottom tabs, icon and word (DESIGN.md §4, kit board 6). They show on these screens only.
// People shows only while an account is on this device.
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
    route: { name: 'people' },
    label: copy.nav.people,
    icon: (
      // users
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <path d="M16 3.128a4 4 0 0 1 0 7.744" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <circle cx="9" cy="7" r="4" />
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

/** The pill's place among the tabs: in one row, in rows of two and in rows of three (index.css picks one). */
function pillPlace(tab: number): CSSProperties {
  return {
    '--tab': tab,
    '--column-of-2': tab % 2,
    '--row-of-2': Math.floor(tab / 2),
    '--column-of-3': tab % 3,
    '--row-of-3': Math.floor(tab / 3),
  } as CSSProperties
}

/**
 * The bottom tab bar, on the tab screens only. It publishes its height as
 * --tabbar-height on <html> (0px on screens without it): main's bottom room, focus
 * scrolling and toasts all clear it, at any text size. ResizeObserver keeps it
 * current; where it's missing, the bar is measured once.
 */
export function TabBar() {
  const route = useRoute()
  const signedIn = Boolean(useAccount())
  const tabs = TABS.filter((tab) => signedIn || tab.route.name !== 'people')
  // By every tab, so the bar stays put on People while the account is still being read.
  const shown = TABS.some((tab) => tab.route.name === route.name)
  // -1 in that moment on People: its tab isn't there yet, so neither is the pill.
  const current = tabs.findIndex((tab) => tab.route.name === route.name)
  const bar = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const root = document.documentElement.style
    const nav = bar.current
    const publish = () => root.setProperty('--tabbar-height', `${nav ? nav.getBoundingClientRect().height : 0}px`)
    publish()
    let observer: ResizeObserver | undefined
    if (nav && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(publish)
      observer.observe(nav, { box: 'border-box' })
    }
    return () => {
      observer?.disconnect()
      root.removeProperty('--tabbar-height')
    }
  }, [shown])

  if (!shown) return null
  return (
    <nav ref={bar} className="tabbar" aria-label={copy.nav.label}>
      {/* The grid lives inside the bar, so it can follow the bar's own width and text size (index.css). */}
      <div className="tabbar-tabs" data-tabs={tabs.length}>
        {/* The current tab's filled pill, one for the whole bar: it glides to the next tab. */}
        {current !== -1 && <span className="tabbar-pill" aria-hidden="true" style={pillPlace(current)} />}
        {tabs.map((tab) => (
          <Link key={tab.route.name} to={tab.route}>
            {/* On the current tab the pill behind the icon is filled: a cue beyond color. */}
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
      </div>
    </nav>
  )
}
