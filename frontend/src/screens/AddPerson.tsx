import type { LinkRole, LinkView, SearchResponse } from '@tabs-meds/shared'
import { useEffect, useState, type JSX } from 'react'
import { openAccount } from '../account/returnTo'
import { useAccount } from '../account/store'
import { copy } from '../copy'
import { ApproveSheet } from '../features/people/ApproveSheet'
import { failureText } from '../features/people/failure'
import { isIosBrowserTab } from '../notify/webPush'
import {
  askToBeMyCaretaker,
  askToCareFor,
  endLink,
  findPerson,
  refreshLinks,
  useLinks,
  type LinkFailure,
  type LinkOutcome,
} from '../people/links'
import { Button } from '../ui/Button'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
import '../features/people/people.css'

const p = copy.people

/** Someone's username, from the search or from their link (the key's fingerprint after the "#"). */
export function AddPersonScreen({ username }: { username: string }): JSX.Element {
  const account = useAccount()
  const [fingerprint] = useState(() => location.hash.slice(1) || undefined)
  return (
    <Page title={username} back={{ name: 'people' }} busy={account === undefined}>
      {account === undefined ? null : account === null ? (
        <SignedOut username={username} fingerprint={fingerprint} />
      ) : account.username === username ? (
        <p>{p.thisIsYou}</p>
      ) : (
        <Found username={username} fingerprint={fingerprint} />
      )}
    </Page>
  )
}

function SignedOut({ username, fingerprint }: { username: string; fingerprint: string | undefined }): JSX.Element {
  const toast = useToast()
  const person = { username, fingerprint }

  async function copyName() {
    try {
      await navigator.clipboard.writeText(username)
      toast({ message: p.usernameCopied })
    } catch {
      toast({ message: p.copyFailed })
    }
  }

  return (
    <div className="people-stack">
      <p>{p.signInFirst(username)}</p>
      <div className="people-actions">
        <Button variant="primary" size="large" onPress={() => openAccount('signin', person)}>
          {copy.account.signIn}
        </Button>
        <Button variant="secondary" size="large" onPress={() => openAccount('create', person)}>
          {copy.account.create}
        </Button>
        <Button variant="quiet" onPress={() => void copyName()}>
          {p.copyUsername}
        </Button>
      </div>
      {/* The installed app keeps its own storage: a sign-in here is not a sign-in there. */}
      {isIosBrowserTab() ? <p className="people-note">{p.homeScreenHint}</p> : null}
    </div>
  )
}

function Found({ username, fingerprint }: { username: string; fingerprint: string | undefined }): JSX.Element | null {
  const links = useLinks()
  const [found, setFound] = useState<{ person: SearchResponse } | { reason: LinkFailure } | null>(null)
  const [review, setReview] = useState<string | null>(null)

  useEffect(() => {
    let gone = false
    void (async () => {
      await refreshLinks().catch(() => {}) // the list as it was still stands
      const result = await findPerson(username, fingerprint)
      if (!gone) setFound(result.ok ? { person: result.person } : { reason: result.reason })
    })()
    return () => {
      gone = true
    }
  }, [username, fingerprint])

  if (found === null || links === undefined) return null
  // A key that does not match stops everything: there is nothing to press.
  if ('reason' in found) {
    return (
      <p className="field-error" role="alert">
        {failureText(found.reason)}
      </p>
    )
  }
  const { person } = found
  const linked = (role: LinkRole) => links.find((link) => link.accountId === person.accountId && link.role === role)

  return (
    <>
      <p className="people-note">{p.onTabs}</p>
      <Direction
        title={p.careTitle(username)}
        body={p.careBody}
        action={p.askToCare(username)}
        primary
        link={linked('person')}
        done={p.alreadyCaring(username)}
        username={username}
        ask={() => askToCareFor(person)}
        onReview={setReview}
      />
      <Direction
        title={p.letTitle(username)}
        body={p.letBody(username)}
        action={p.askToBeCaretaker(username)}
        link={linked('caretaker')}
        done={p.alreadyCaretaker(username)}
        username={username}
        ask={() => askToBeMyCaretaker(person)}
        onReview={setReview}
      />
      <ApproveSheet
        link={links.find((link) => link.linkId === review && link.status === 'pending') ?? null}
        onClose={() => setReview(null)}
      />
    </>
  )
}

/** One of the two directions: what it shares, then the one thing to do about it. */
function Direction({
  title,
  body,
  action,
  primary = false,
  link,
  done,
  username,
  ask,
  onReview,
}: {
  title: string
  body: string
  action: string
  primary?: boolean
  link: LinkView | undefined
  done: string
  username: string
  ask: () => Promise<LinkOutcome>
  onReview: (linkId: string) => void
}): JSX.Element {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  async function run(change: () => Promise<LinkOutcome>, said?: string) {
    if (busy) return
    setBusy(true)
    const result = await change()
    setBusy(false)
    if (!result.ok) toast({ message: failureText(result.reason) })
    else if (said !== undefined) toast({ message: said })
  }

  return (
    <section className="people-section people-stack" aria-label={title}>
      <h2>{title}</h2>
      {link === undefined ? (
        <>
          <p>{body}</p>
          <div className="people-actions">
            <Button variant={primary ? 'primary' : 'secondary'} size="large" onPress={() => void run(ask, p.asked(username))}>
              {action}
            </Button>
          </div>
        </>
      ) : link.status === 'active' ? (
        <p>{done}</p>
      ) : link.startedBy === 'me' ? (
        <>
          <p>{p.waitingFor(username)}</p>
          <div>
            <Button variant="quiet" onPress={() => void run(() => endLink(link))}>
              {p.cancelRequest}
            </Button>
          </div>
        </>
      ) : (
        // They asked for the same thing first: theirs is to be approved, not asked again.
        <>
          <p>{link.role === 'caretaker' ? p.wantsToCare(username) : p.wantsYourCare(username)}</p>
          <div className="people-actions">
            <Button variant="primary" size="large" onPress={() => onReview(link.linkId)}>
              {p.review}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
