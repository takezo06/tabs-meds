import { useRef, type JSX, type ReactNode } from 'react'
import { copy } from '../copy'
import { Link, type Route } from '../router'
import { IconChevronLeft } from './icons'
import { useOpening } from './useOpening'
import './ui.css'

/**
 * A back link names the screen it goes to: a tab screen by its tab's name, any other
 * by its own. No default case: a new route fails to compile until it has a label.
 */
function backLabel(route: Route): string {
  switch (route.name) {
    case 'today':
      return copy.nav.today
    case 'meds':
      return copy.nav.meds
    case 'history':
      return copy.nav.history
    case 'settings':
      return copy.nav.settings
    case 'medNew':
      return copy.common.medNew
    case 'medEdit':
      return copy.common.medEdit
    case 'report':
      return copy.common.report
    case 'missed':
      return copy.common.missed
    case 'reminders':
      return copy.common.reminders
    case 'people':
    case 'person':
    case 'add':
      return copy.nav.people
    case 'account':
      return copy.account.heading
    case 'kit':
      return copy.common.back // development only, and no screen links back to it
  }
}

/**
 * A screen's frame inside App's <main>: an optional back link, the title, the optional
 * eyebrow line shown above it (e.g. the date), then the content, clear of a notch or
 * rounded corner. The title is the screen's <h1 tabIndex={-1}>, which App focuses after
 * each navigation; the eyebrow comes right after it in reading order, so a screen
 * reader goes on from the title into it.
 *
 * A screen that loads its data says so with `busy`: its content then sits in one region that
 * is aria-busy while `busy` is true (the title never is), and stays the same region once it
 * is not. Without `busy` the content is the page's own children, as the Missed screen's layout needs.
 *
 * As the screen opens, its blocks rise in one after another (useOpening.ts): the children of whatever
 * has the class page-blocks, here the content's container. A screen that wraps its blocks once more
 * gives its wrapper the class too, and the blocks inside it rise instead of the wrapper.
 */
export function Page({
  title,
  eyebrow,
  back,
  busy,
  children,
}: {
  title: string
  eyebrow?: string
  back?: Route
  busy?: boolean
  children: ReactNode
}): JSX.Element {
  const page = useRef<HTMLDivElement>(null)
  useOpening(page, busy === true)
  return (
    <div ref={page} className={busy === undefined ? 'page page-blocks' : 'page'}>
      {back && (
        <Link to={back} className="page-back">
          <IconChevronLeft />
          {backLabel(back)}
        </Link>
      )}
      <hgroup className="page-title">
        <h1 tabIndex={-1}>{title}</h1>
        {eyebrow ? <p className="page-eyebrow">{eyebrow}</p> : null}
      </hgroup>
      {busy === undefined ? children : (
        <div className="page-blocks" aria-busy={busy ? 'true' : undefined}>
          {children}
        </div>
      )}
    </div>
  )
}
