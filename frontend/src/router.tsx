/* oxlint-disable react/only-export-components -- the router contract keeps Link beside the functions it uses; editing this file reloads the page in development, which suits its module state */
import { isUsername, normalizeUsername } from '@tabs-meds/shared'
import { useMemo, useSyncExternalStore, type JSX, type MouseEvent, type ReactNode } from 'react'
import { accountsEnabled } from './account/enabled'
import { runViewTransition, type TransitionKind } from './viewTransition'

// A small hand-written router on the History API (spec "Routing": no router library).

export type Route =
  | { name: 'today' }
  | { name: 'meds' }
  | { name: 'medNew' }
  | { name: 'medEdit'; id: string }
  | { name: 'history' }
  | { name: 'report' }
  | { name: 'settings' }
  | { name: 'missed' }
  | { name: 'reminders' }
  // Only in a build with a server (accountsEnabled): elsewhere these paths are Today.
  | { name: 'people' }
  | { name: 'person'; linkId: string }
  | { name: 'add'; username: string } // a personal link, the key's fingerprint after its "#"
  | { name: 'account'; mode: 'create' | 'signin' | 'recover' }
  | { name: 'kit' } // the UI kit page, in development and e2e builds only

const TODAY: Route = { name: 'today' }

/** The UI kit page exists in development and in the e2e build, never in production. */
function kitEnabled(): boolean {
  return import.meta.env.DEV || import.meta.env.MODE === 'e2e'
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The route at a path. The root and unknown paths are Today; a query string or hash is ignored. */
export function parsePath(pathname: string): Route {
  const [first, second, ...more] = pathname
    .split(/[?#]/, 1)[0]
    .split('/')
    .filter((segment) => segment !== '')
  if (more.length > 0) return TODAY
  if (accountsEnabled()) {
    const route = accountRoute(first, second)
    if (route !== null) return route
  }
  if (second === undefined) {
    switch (first) {
      case 'meds':
        return { name: 'meds' }
      case 'history':
        return { name: 'history' }
      case 'settings':
        return { name: 'settings' }
      case 'missed':
        return { name: 'missed' }
      case 'reminders':
        return { name: 'reminders' }
      case '__kit':
        return kitEnabled() ? { name: 'kit' } : TODAY
      default:
        return TODAY // '/', '/today' and anything unknown
    }
  }
  if (first === 'meds') {
    if (second === 'new') return { name: 'medNew' }
    const id = decodeSegment(second)
    return id === null ? TODAY : { name: 'medEdit', id }
  }
  if (first === 'history' && second === 'report') return { name: 'report' }
  return TODAY
}

/** The route of a path that needs an account, or null when it is none of them. */
function accountRoute(first: string | undefined, second: string | undefined): Route | null {
  switch (first) {
    case 'people': {
      if (second === undefined) return { name: 'people' }
      const linkId = decodeSegment(second)
      return linkId === null ? null : { name: 'person', linkId }
    }
    case 'add': {
      const username = normalizeUsername(decodeSegment(second ?? '') ?? '')
      return isUsername(username) ? { name: 'add', username } : null
    }
    case 'account':
      if (second === undefined) return { name: 'account', mode: 'create' }
      return second === 'signin' || second === 'recover' ? { name: 'account', mode: second } : null
    default:
      return null
  }
}

/** The path of a route. Med ids are UUIDs, so an edit path never reads as /meds/new. */
export function pathOf(route: Route): string {
  switch (route.name) {
    case 'today':
      return '/today'
    case 'meds':
      return '/meds'
    case 'medNew':
      return '/meds/new'
    case 'medEdit':
      return `/meds/${encodeURIComponent(route.id)}`
    case 'history':
      return '/history'
    case 'report':
      return '/history/report'
    case 'settings':
      return '/settings'
    case 'missed':
      return '/missed'
    case 'reminders':
      return '/reminders'
    case 'people':
      return '/people'
    case 'person':
      return `/people/${encodeURIComponent(route.linkId)}`
    case 'add':
      return `/add/${encodeURIComponent(route.username)}`
    case 'account':
      return route.mode === 'create' ? '/account' : `/account/${route.mode}`
    case 'kit':
      return '/__kit'
  }
}

/** The tab screens, left to right as in the tab bar; every other screen lies one level further in. */
const TAB_ORDER: readonly Route['name'][] = ['today', 'meds', 'history', 'people', 'settings']

/**
 * Which way a change of screen moves: forward to a screen further in or a tab further right,
 * back the other way. By where the screens are, not by the history entry, so Back always
 * leaves the way the screen came in, also after a reload or a replaced entry.
 */
export function directionOf(from: Route, to: Route): TransitionKind {
  const [a, b] = [from, to].map((route) => TAB_ORDER.indexOf(route.name))
  if (b === -1) return 'forward'
  return a === -1 || b < a ? 'back' : 'forward'
}

/** The route last shown: when popstate fires, the address has already changed. */
let shownRoute: Route | null = null

/** Components showing the current route; told after every navigate() and on the browser's back and forward. */
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/**
 * The browser's back and forward cross-fade like a navigate(), unless the browser has
 * already animated the change itself (a back swipe on a phone): no second animation.
 * `hasUAVisualTransition` is missing in some browsers (and older DOM typings).
 */
function onPopState(event: PopStateEvent): void {
  const animated = 'hasUAVisualTransition' in event && event.hasUAVisualTransition === true
  const to = parsePath(location.pathname)
  const kind = shownRoute === null ? undefined : directionOf(shownRoute, to)
  shownRoute = to
  runViewTransition(notify, { skip: animated, kind })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  shownRoute ??= parsePath(location.pathname)
  window.addEventListener('popstate', onPopState) // adding it again does nothing: one handler for all listeners
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('popstate', onPopState)
  }
}

/** Path and query string: a change in either re-renders, so a screen such as Report can read `location.search`. */
function currentUrl(): string {
  return location.pathname + location.search
}

/** The current route. Re-renders after navigate() and on the browser's back and forward. */
export function useRoute(): Route {
  const url = useSyncExternalStore(subscribe, currentUrl)
  return useMemo(() => parsePath(url), [url])
}

/**
 * Whether the address bar is at `route`'s page ('/' is Today's; the query string aside). Right
 * after navigate() or the browser's back it already is, while the screen changes a moment later
 * (the cross-fade): code that has awaited something checks this before it navigates, as being
 * still mounted does not mean the person is still on its page.
 */
export function isAt(route: Route): boolean {
  return pathOf(parsePath(location.pathname)) === pathOf(route)
}

/**
 * Goes to a route, adding a history entry unless `replace`. `search` is appended
 * to the path as given, with its "?" (e.g. '?range=30'). Another screen cross-fades in
 * (viewTransition.ts): the listeners hear of it once the browser has captured the
 * old one. A change of the query string alone is the same screen, and never fades.
 */
export function navigate(route: Route, opts: { replace?: boolean; search?: string } = {}): void {
  const samePage = isAt(route)
  const kind = directionOf(parsePath(location.pathname), route)
  const url = pathOf(route) + (opts.search ?? '')
  if (opts.replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  shownRoute = route
  runViewTransition(notify, { skip: samePage, kind })
}

/**
 * A real link (it opens in a new tab, shows its address, works without the router)
 * that handles a plain click inside the app. The link to the current page gets
 * aria-current="page".
 */
export function Link({ to, children, className }: { to: Route; children: ReactNode; className?: string }): JSX.Element {
  const href = pathOf(to)
  const isCurrent = pathOf(useRoute()) === href

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    // Anything but a plain primary click (new tab, new window, download, ...) is the browser's.
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const target = event.currentTarget.target
    if (target !== '' && target !== '_self') return
    event.preventDefault()
    // Like a plain link, going to the page you are on adds no history entry.
    navigate(to, { replace: isCurrent })
  }

  return (
    <a href={href} className={className} aria-current={isCurrent ? 'page' : undefined} onClick={onClick}>
      {children}
    </a>
  )
}
