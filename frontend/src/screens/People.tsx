import { isUsername, normalizeUsername, type LinkView } from '@tabs-meds/shared'
import { useEffect, useState, type FormEvent, type JSX } from 'react'
import { FieldError, Input, Label, Switch, TextField } from 'react-aria-components'
import { openAccount } from '../account/returnTo'
import { useAccount, type AccountRow, type ContactRow } from '../account/store'
import { useNow } from '../clock'
import { copy } from '../copy'
import { useSetting } from '../data/settings'
import { todayDate } from '../domain/doses'
import type { Settings } from '../domain/types'
import { ApproveSheet } from '../features/people/ApproveSheet'
import { failureText } from '../features/people/failure'
import { ShareSheet } from '../features/people/ShareSheet'
import { useReminderState } from '../features/reminders/useReminderState'
import {
  endLink,
  findPerson,
  isUntrusted,
  refreshLinks,
  setAlerts,
  useContacts,
  useLinks,
  type LinkOutcome,
} from '../people/links'
import { useLatest, type Latest } from '../people/personData'
import { Link, navigate } from '../router'
import { formatTime } from '../text/format'
import { Button } from '../ui/Button'
import { Page } from '../ui/Page'
import { SkeletonBlock } from '../ui/Skeleton'
import { useToast } from '../ui/Toast'
import '../features/medform/medform.css'
import '../features/people/people.css'

const p = copy.people

/** People: find someone, what waits for me, the people I care for, then my caretakers. */
export function PeopleScreen(): JSX.Element {
  const account = useAccount()
  const links = useLinks()
  const contacts = useContacts()

  useEffect(() => {
    void refreshLinks()
  }, [])

  return (
    <Page title={p.title} busy={account === undefined || links === undefined}>
      {account === null ? (
        <SignedOut />
      ) : account === undefined || links === undefined || contacts === undefined ? null : (
        <Lists account={account} links={links} contacts={contacts} />
      )}
    </Page>
  )
}

/** The tab is not there signed out; the address can still be typed. */
function SignedOut(): JSX.Element {
  return (
    <div className="people-stack">
      <p>{copy.account.settingsLine}</p>
      <div className="people-actions">
        <Button variant="primary" size="large" onPress={() => openAccount('create')}>
          {copy.account.create}
        </Button>
        <Button variant="secondary" size="large" onPress={() => openAccount('signin')}>
          {copy.account.haveOne}
        </Button>
      </div>
    </div>
  )
}

function Lists({
  account,
  links,
  contacts,
}: {
  account: AccountRow
  links: LinkView[]
  contacts: Map<string, ContactRow>
}): JSX.Element {
  const toast = useToast()
  const [review, setReview] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const [busy, setBusy] = useState(false)
  const reminders = useReminderState()
  const timeFormat = useSetting('timeFormat')

  const requests = links.filter((link) => link.status === 'pending' && link.startedBy === 'them')
  const mine = links.filter((link) => !requests.includes(link))
  const people = mine.filter((link) => link.role === 'person')
  const caretakers = mine.filter((link) => link.role === 'caretaker')
  const latest = useLatest(people.filter((link) => link.status === 'active'))
  const nameOf = (link: LinkView) => contacts.get(link.accountId)?.nickname ?? link.username
  const alertsCannotArrive =
    reminders !== null && reminders !== 'on' && people.some((link) => link.alerts && link.status === 'active')

  /** One change at a time: a second press while the first is on its way does nothing. */
  async function change(run: () => Promise<LinkOutcome>, said?: string) {
    if (busy) return
    setBusy(true)
    const result = await run()
    setBusy(false)
    if (!result.ok) toast({ message: failureText(result.reason) })
    else if (said !== undefined) toast({ message: said })
  }

  const waiting = (link: LinkView) => (
    <li key={link.linkId} className="people-item">
      <span className="people-who">{p.waitingFor(link.username)}</span>
      <Button variant="quiet" onPress={() => void change(() => endLink(link))}>
        {p.cancelRequest}
      </Button>
    </li>
  )

  return (
    <>
      <Search />
      {requests.length > 0 ? (
        <section className="people-section" aria-labelledby="people-requests">
          <h2 id="people-requests">{p.requests}</h2>
          <ul className="people-list list-card">
            {requests.map((link) => (
              <li key={link.linkId} className="people-item">
                <span className="people-who">
                  {link.role === 'caretaker' ? p.wantsToCare(link.username) : p.wantsYourCare(link.username)}
                </span>
                <Button variant="secondary" onPress={() => setReview(link.linkId)}>
                  {p.review}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {people.length > 0 ? (
        <section className="people-section" aria-labelledby="people-care">
          <h2 id="people-care">{p.careFor}</h2>
          {alertsCannotArrive ? (
            <p>
              {p.remindersOff}{' '}
              <Link to={{ name: 'reminders' }} className="people-inline-link">
                {p.turnOnReminders}
              </Link>
            </p>
          ) : null}
          <ul className="people-list list-card">
            {people.map((link) =>
              link.status === 'pending' ? (
                waiting(link)
              ) : (
                <li key={link.linkId} className="people-item">
                  <Link to={{ name: 'person', linkId: link.linkId }} className="people-who people-link">
                    <span className="people-name" translate="no">
                      {nameOf(link)}
                    </span>
                    <LatestLine
                      latest={
                        isUntrusted(link, contacts.get(link.accountId))
                          ? { state: 'failed', keyMismatch: true }
                          : latest.get(link.linkId)
                      }
                      timeFormat={timeFormat}
                    />
                  </Link>
                </li>
              ),
            )}
          </ul>
        </section>
      ) : null}

      {caretakers.length > 0 ? (
        <section className="people-section" aria-labelledby="people-caretakers">
          <h2 id="people-caretakers">{p.caretakers}</h2>
          {caretakers.some((link) => link.status === 'active') ? <p className="people-note">{p.alertsHint}</p> : null}
          <ul className="people-list list-card">
            {caretakers.map((link) =>
              link.status === 'pending' ? (
                waiting(link)
              ) : (
                <li key={link.linkId} className="people-item">
                  <span className="people-who">
                    <span className="people-name" translate="no">
                      {nameOf(link)}
                    </span>
                    <Switch
                      className="people-switch"
                      isSelected={link.alerts}
                      onChange={(on) => void change(() => setAlerts(link, on))}
                      aria-label={p.alertsFor(nameOf(link))}
                    >
                      <span className="people-switch-track" aria-hidden="true" />
                      {p.alerts}
                    </Switch>
                  </span>
                  <Button variant="danger" onPress={() => void change(() => endLink(link), p.removed(nameOf(link)))}>
                    <span aria-hidden="true">{p.remove}</span>
                    <span className="visually-hidden">{p.removeName(nameOf(link))}</span>
                  </Button>
                  {isUntrusted(link, contacts.get(link.accountId)) ? <p className="field-error">{p.errors.keyMismatch}</p> : null}
                </li>
              ),
            )}
          </ul>
        </section>
      ) : null}

      <div className="people-share">
        {links.length === 0 ? <p>{p.empty}</p> : null}
        <Button variant="secondary" size="large" onPress={() => setSharing(true)}>
          {p.share}
        </Button>
      </div>
      <ShareSheet account={account} isOpen={sharing} onClose={() => setSharing(false)} />
      <ApproveSheet link={requests.find((link) => link.linkId === review) ?? null} onClose={() => setReview(null)} />
    </>
  )
}

/** Exact username only: nothing is sent until Enter or Find. */
function Search(): JSX.Element {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [finding, setFinding] = useState(false)

  async function find(event: FormEvent) {
    event.preventDefault()
    if (finding) return
    const username = normalizeUsername(text)
    if (!isUsername(username)) return setError(p.errors.usernameShape)
    setError(null)
    setFinding(true)
    const result = await findPerson(username)
    setFinding(false)
    if (!result.ok) return setError(failureText(result.reason))
    navigate({ name: 'add', username })
  }

  return (
    <form className="people-search" role="search" onSubmit={(event) => void find(event)} noValidate>
      <TextField
        type="search"
        className="field"
        value={text}
        onChange={(value) => {
          setText(value)
          setError(null)
        }}
        isInvalid={error !== null}
        validationBehavior="aria"
        autoComplete="off"
        spellCheck="false"
      >
        <Label className="field-label">{p.search}</Label>
        <Input className="medform-input" enterKeyHint="search" autoCapitalize="none" />
        <FieldError className="field-error">{error}</FieldError>
      </TextField>
      <button type="submit" className="button button-secondary button-normal">
        {finding ? p.finding : p.find}
      </button>
    </form>
  )
}

/** The latest thing they logged, or did not. The skeleton keeps the line's height. */
function LatestLine({ latest, timeFormat }: { latest: Latest | undefined; timeFormat: Settings['timeFormat'] }): JSX.Element {
  const now = useNow()
  if (latest === undefined || latest.state === 'loading') {
    return (
      <span className="people-latest">
        <SkeletonBlock width="12rem" />
      </span>
    )
  }
  if (latest.state === 'failed') {
    return <span className="people-latest">{latest.keyMismatch ? p.errors.keyMismatch : p.updateFailed}</span>
  }
  const { row, zone } = latest
  if (row === null) return <span className="people-latest">{p.noUpdateYet}</span>
  // Yesterday's time alone would read as today's.
  const time = formatTime(row.at, zone, timeFormat)
  const at =
    todayDate(row.at, zone) === todayDate(now, zone)
      ? time
      : copy.history.takenOn(copy.format.yesterday.toLowerCase(), time)
  const words = row.status === 'taken' ? p.latestTaken : row.status === 'skipped' ? p.latestSkipped : p.latestNotLogged
  return <span className="people-latest">{words(row.name, at)}</span>
}
