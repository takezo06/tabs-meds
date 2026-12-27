import type { LinkView } from '@tabs-meds/shared'
import { useEffect, useState, type JSX } from 'react'
import { useAccount } from '../../account/store'
import { copy } from '../../copy'
import { safetyCode } from '../../crypto'
import { acceptRequest, endLink, isUntrusted, useContacts, type LinkOutcome } from '../../people/links'
import { Button } from '../../ui/Button'
import { Sheet } from '../../ui/Sheet'
import { useToast } from '../../ui/Toast'
import { failureText } from './failure'
import './people.css'

const p = copy.people

/**
 * A request from someone else, to allow or decline. What they will see comes before Allow. The
 * names here are usernames: my own name for someone says nothing about who is asking.
 */
export function ApproveSheet({ link, onClose }: { link: LinkView | null; onClose: () => void }): JSX.Element {
  const title =
    link === null ? '' : link.role === 'caretaker' ? p.approveTitle(link.username) : p.approveCareTitle(link.username)
  return (
    <Sheet isOpen={link !== null} onClose={onClose} title={title}>
      {link === null ? null : <ApproveForm link={link} onDone={onClose} />}
    </Sheet>
  )
}

function ApproveForm({ link, onDone }: { link: LinkView; onDone: () => void }): JSX.Element {
  const toast = useToast()
  const contacts = useContacts()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const theyCare = link.role === 'caretaker'
  const name = link.username
  const untrusted = isUntrusted(link, contacts?.get(link.accountId))

  async function answer(run: () => Promise<LinkOutcome>, said?: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await run()
    setBusy(false)
    if (!result.ok) return setError(failureText(result.reason))
    onDone()
    if (said !== undefined) toast({ message: said })
  }

  return (
    <div className="people-stack">
      {theyCare ? (
        <>
          <p>{p.approveLead(name)}</p>
          <ul className="people-bullets">
            {p.approveList.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>{p.approveLimits(name)}</p>
          <SafetyCode link={link} />
        </>
      ) : (
        <p>{p.approveCareBody(name)}</p>
      )}
      {untrusted || error !== null ? (
        <p className="field-error" role="alert">
          {untrusted ? p.errors.keyMismatch : error}
        </p>
      ) : null}
      <div className="people-actions">
        {untrusted ? null : (
          <Button
            variant="primary"
            size="large"
            // Accepting to care for them shows its result in the list, so no toast.
            onPress={() => void answer(() => acceptRequest(link), theyCare ? p.allowed(name) : undefined)}
          >
            {theyCare ? p.allow : p.accept}
          </Button>
        )}
        <Button variant="secondary" size="large" onPress={() => void answer(() => endLink(link), p.declined)}>
          {p.decline}
        </Button>
      </div>
    </div>
  )
}

/** The 30 digits both people can compare. Behind a disclosure: most will not need it. */
function SafetyCode({ link }: { link: LinkView }): JSX.Element {
  const account = useAccount()
  const [code, setCode] = useState<string | null>(null)
  const mine = account?.publicKey
  useEffect(() => {
    if (mine !== undefined) void safetyCode(mine, link.publicKey).then(setCode)
  }, [mine, link.publicKey])
  return (
    <details className="people-check">
      <summary>{p.checkReally}</summary>
      <p className="people-note">{p.safetyCode}</p>
      <p className="people-code">{code}</p>
      <p>{p.safetyBody(link.username)}</p>
    </details>
  )
}
