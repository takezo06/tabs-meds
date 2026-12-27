import { errorKind } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState, type JSX } from 'react'
import { openAccount } from '../../account/returnTo'
import { accountsEnabled, useAccount } from '../../account/store'
import { copy } from '../../copy'
import { getSetting, setSetting } from '../../data/settings'
import { useRoute } from '../../router'
import { Button } from '../../ui/Button'
import { Sheet } from '../../ui/Sheet'
import { loaded, missedNow, useMissedInputs } from '../doses/useMissed'
import './account.css'

const a = copy.account

/** The offer of an account: a sheet on Today, once per device, when there is a med and no account. */
export function AccountOffer(): JSX.Element | null {
  return accountsEnabled() ? <Offer /> : null
}

function Offer(): JSX.Element {
  const onToday = useRoute().name === 'today'
  const account = useAccount()
  // Not useSetting: its default, false, would show the offer again while the stored value loads.
  const offered = useLiveQuery(() => getSetting('accountOffered'))
  const inputs = useMissedInputs()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!onToday || account !== null || offered !== false || !loaded(inputs) || inputs.meds.length === 0) return
    // A missed dose sends Today to its own screen (MissedRedirect): the offer waits until that is done.
    if (missedNow(inputs).length > 0 || document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    // Written before it opens, so it can never show twice.
    void setSetting('accountOffered', true)
      .catch((error: unknown) => console.error('Saving the setting failed:', errorKind(error)))
      .then(() => setOpen(true))
  }, [onToday, account, offered, inputs])

  const close = () => setOpen(false)
  const go = (mode: 'create' | 'signin') => {
    close()
    openAccount(mode)
  }

  return (
    <Sheet isOpen={open && onToday} onClose={close} title={a.offerTitle}>
      <div className="account-stack">
        <p>{a.offerBody}</p>
        <Button variant="primary" size="large" onPress={() => go('create')}>
          {a.create}
        </Button>
        <Button variant="secondary" size="large" onPress={() => go('signin')}>
          {a.haveOne}
        </Button>
        <Button variant="quiet" onPress={close}>
          {a.notNow}
        </Button>
      </div>
    </Sheet>
  )
}
