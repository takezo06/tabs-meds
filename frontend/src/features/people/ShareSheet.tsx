import { errorKind } from '@tabs-meds/shared'
import { useEffect, useState, type JSX } from 'react'
import type { AccountRow } from '../../account/store'
import { copy } from '../../copy'
import { fingerprint } from '../../crypto'
import { Button } from '../../ui/Button'
import { Sheet } from '../../ui/Sheet'
import { useToast } from '../../ui/Toast'
import './people.css'

const p = copy.people

/** My link and its QR code. It carries my username and a check of my key; on its own it gives no access. */
export function ShareSheet({ account, isOpen, onClose }: { account: AccountRow; isOpen: boolean; onClose: () => void }): JSX.Element {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title={p.shareTitle}>
      <Share account={account} />
    </Sheet>
  )
}

interface Qr {
  size: number
  path: string
}

function Share({ account }: { account: AccountRow }): JSX.Element {
  const toast = useToast()
  const [link, setLink] = useState<string | null>(null)
  const [qr, setQr] = useState<Qr | null>(null)
  const { username, publicKey } = account

  useEffect(() => {
    let gone = false
    // uqr loads only when the sheet opens. The link works without its picture.
    void (async () => {
      const url = `${location.origin}/add/${username}#${await fingerprint(publicKey)}`
      if (gone) return
      setLink(url)
      const { encode } = await import('uqr')
      const { data, size } = encode(url, { border: 4 }) // the quiet zone a camera needs
      const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('')
      if (!gone) setQr({ size, path })
    })().catch((error: unknown) => console.error('Making the link failed:', errorKind(error)))
    return () => {
      gone = true
    }
  }, [username, publicKey])

  async function copyLink() {
    if (link === null) return
    try {
      await navigator.clipboard.writeText(link)
      toast({ message: p.linkCopied })
    } catch {
      toast({ message: p.copyFailed })
    }
  }

  function share() {
    if (link === null) return
    // Closing the phone's share sheet rejects: nothing to say then.
    navigator.share({ text: p.shareText(username), url: link }).catch(() => {})
  }

  const canShare = typeof navigator.share === 'function'
  return (
    <div className="people-stack">
      <p>{p.shareBody}</p>
      <div className="people-qr">
        {qr === null ? null : (
          // Dark on white in both themes: scanners expect it.
          <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={p.qrName(username)} shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.path} fill="#000" />
          </svg>
        )}
      </div>
      <p className="people-username" translate="no">
        {username}
      </p>
      <div className="people-actions">
        {canShare ? (
          <Button variant="primary" size="large" onPress={share} isDisabled={link === null}>
            {p.shareButton}
          </Button>
        ) : null}
        <Button variant={canShare ? 'secondary' : 'primary'} size="large" onPress={() => void copyLink()} isDisabled={link === null}>
          {p.copyLink}
        </Button>
      </div>
    </div>
  )
}
