import type { JSX, ReactNode } from 'react'
import { copy } from '../copy'
import { Link, type Route } from '../router'
import { IconChevronLeft } from './icons'
import './ui.css'

/** A back link names where it goes: a tab screen by its tab's name; any other screen is a step in a flow, so "Back". */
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
    default:
      return copy.common.back
  }
}

/**
 * A screen's frame inside App's <main>: an optional back link, the title, the optional
 * eyebrow line shown above it (e.g. the date), then the content, clear of a notch or
 * rounded corner. The title is the screen's <h1 tabIndex={-1}>, which App focuses after
 * each navigation; the eyebrow comes right after it in reading order, so a screen
 * reader goes on from the title into it.
 */
export function Page({
  title,
  eyebrow,
  back,
  children,
}: {
  title: string
  eyebrow?: string
  back?: Route
  children: ReactNode
}): JSX.Element {
  return (
    <div className="page">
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
      {children}
    </div>
  )
}
