import { ACCOUNT_LIMITS } from '@tabs-meds/shared'
import { useRef, useState, type JSX } from 'react'
import { openAccount } from '../../account/returnTo'
import { changePassword, deleteMyAccount, replaceRecoveryCode, signOut, type AuthFailure } from '../../account/session'
import { useAccount, type AccountRow } from '../../account/store'
import { useNow } from '../../clock'
import { copy } from '../../copy'
import { formatAgo } from '../../text/ago'
import { Button } from '../../ui/Button'
import { IconAlert } from '../../ui/icons'
import { Sheet } from '../../ui/Sheet'
import { useToast } from '../../ui/Toast'
import { AccountField, PasswordField } from './PasswordField'
import { RecoveryCode } from './RecoveryCode'
import './account.css'

const a = copy.account

/** Settings' Account section, under its heading. */
export function AccountSetting(): JSX.Element | null {
  const account = useAccount()
  // Held here, above what changes with the account, so the sheet can close properly once it is gone.
  const [deleting, setDeleting] = useState<string | null>(null)
  if (account === undefined) return null
  return (
    <>
      {account === null ? <SignedOut /> : <SignedIn account={account} onDelete={() => setDeleting(account.username)} />}
      <DeleteSheet username={deleting} onClose={() => setDeleting(null)} />
    </>
  )
}

function SignedOut(): JSX.Element {
  return (
    <div className="account-stack">
      <p>{a.settingsLine}</p>
      <div className="account-pair">
        <Button variant="secondary" onPress={() => openAccount('create')}>
          {a.create}
        </Button>
        <Button variant="secondary" onPress={() => openAccount('signin')}>
          {a.haveOne}
        </Button>
      </div>
    </div>
  )
}

/** A failed request, in words. The region stays on the page, so it is announced. */
function Failure({ reason }: { reason: AuthFailure | null }): JSX.Element {
  return (
    <div role="alert" className="account-alert">
      {reason === null ? null : (
        <p className="field-error">
          <IconAlert />
          {a.errors[reason]}
        </p>
      )}
    </div>
  )
}

/** One request at a time; a thrown error reads as 'failed'. */
function useRequest() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<AuthFailure | null>(null)
  const running = useRef(false)
  const run = async (work: () => Promise<AuthFailure | null>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setFailed(null)
    try {
      setFailed(await work())
    } catch {
      setFailed('failed')
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, failed, run }
}

function SignedIn({ account, onDelete }: { account: AccountRow; onDelete: () => void }): JSX.Element {
  const now = useNow()
  const toast = useToast()
  const [panel, setPanel] = useState<'password' | 'code' | null>(null)
  const leaving = useRef(false)

  const leave = async () => {
    if (leaving.current) return
    leaving.current = true
    try {
      await signOut()
      toast({ message: a.signedOutToast })
    } catch {
      toast({ message: a.errors.failed })
    } finally {
      leaving.current = false
    }
  }

  // The server ended this session: only signing in again, or letting the account go, helps.
  if (account.state === 'signedOut') {
    return (
      <div className="account-stack">
        <p>
          <strong>{account.username}</strong>
        </p>
        <p>{a.signedOutLine}</p>
        <Button variant="secondary" onPress={() => openAccount('signin')}>
          {a.signInAgain}
        </Button>
        {/* For an account deleted elsewhere, which can never be signed in to again. */}
        <Button variant="quiet" onPress={() => void leave()}>
          {a.signOut}
        </Button>
      </div>
    )
  }

  return (
    <div className="account-stack">
      <div>
        <p>
          <strong>{account.username}</strong>
        </p>
        <p className="field-description">
          {account.lastSyncAt === null ? a.notBackedUp : a.backedUp(formatAgo(account.lastSyncAt, now))}
        </p>
      </div>
      {account.state === 'updateNeeded' ? (
        <>
          <p>{a.updateNeeded}</p>
          <Button variant="secondary" onPress={() => location.reload()}>
            {a.reload}
          </Button>
        </>
      ) : null}
      {panel === 'password' ? (
        <ChangePassword onDone={() => setPanel(null)} />
      ) : (
        <Button variant="secondary" onPress={() => setPanel('password')}>
          {a.changePassword}
        </Button>
      )}
      {panel === 'code' ? (
        <NewCode username={account.username} onDone={() => setPanel(null)} />
      ) : (
        <Button variant="secondary" onPress={() => setPanel('code')}>
          {a.newCode}
        </Button>
      )}
      <Button variant="secondary" onPress={() => void leave()}>
        {a.signOut}
      </Button>
      <span className="account-delete">
        <Button variant="danger" onPress={onDelete}>
          {a.deleteAccount}
        </Button>
      </span>
    </div>
  )
}

function ChangePassword({ onDone }: { onDone: () => void }): JSX.Element {
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const { busy, failed, run } = useRequest()

  const save = () => {
    const { passwordMin: min, passwordMax: max } = ACCOUNT_LIMITS
    if (password.length < min) return setError(a.errors.passwordShort(min))
    if (password.length > max) return setError(a.errors.passwordLong(max))
    void run(async () => {
      const result = await changePassword(password)
      if (!result.ok) return result.reason
      toast({ message: a.changePasswordDone })
      onDone()
      return null
    })
  }

  return (
    <form
      className="account-stack"
      noValidate
      onSubmit={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
        event.preventDefault()
        save()
      }}
    >
      <p>{a.changePasswordBody}</p>
      <PasswordField
        label={a.newPassword}
        hint={a.newPasswordHint}
        value={password}
        onChange={(value) => {
          setPassword(value)
          setError(undefined)
        }}
        errorMessage={error}
        autoComplete="new-password"
      />
      <Failure reason={failed} />
      <Button variant="primary" onPress={save} isDisabled={busy}>
        {a.changePasswordSave}
      </Button>
      <Button variant="quiet" onPress={onDone}>
        {copy.common.close}
      </Button>
    </form>
  )
}

function NewCode({ username, onDone }: { username: string; onDone: () => void }): JSX.Element {
  const toast = useToast()
  const [code, setCode] = useState<string | null>(null)
  const { busy, failed, run } = useRequest()

  const make = () =>
    void run(async () => {
      const result = await replaceRecoveryCode()
      if (!result.ok) return result.reason
      setCode(result.code)
      toast({ message: a.newCodeDone })
      return null
    })

  if (code !== null) {
    return (
      <div className="account-stack">
        <p>{a.codeBody}</p>
        <RecoveryCode code={code} username={username} />
        <Button variant="primary" onPress={onDone}>
          {a.newCodeSaved}
        </Button>
      </div>
    )
  }
  return (
    <div className="account-stack">
      <p>{a.newCodeBody}</p>
      <Failure reason={failed} />
      <Button variant="primary" onPress={make} isDisabled={busy}>
        {a.newCodeMake}
      </Button>
      <Button variant="quiet" onPress={onDone}>
        {copy.common.close}
      </Button>
    </div>
  )
}

/**
 * The one confirm sheet in the app, because no Undo can bring an account back. `username` is null
 * while it is closed.
 */
function DeleteSheet({ username, onClose }: { username: string | null; onClose: () => void }): JSX.Element {
  return (
    <Sheet isOpen={username !== null} onClose={onClose} title={a.deleteTitle}>
      {/* The leaving sheet keeps what it showed. */}
      {username === null ? null : <DeleteForm username={username} onClose={onClose} />}
    </Sheet>
  )
}

function DeleteForm({ username, onClose }: { username: string; onClose: () => void }): JSX.Element {
  const toast = useToast()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string>()
  const { busy, failed, run } = useRequest()

  const remove = () => {
    if (typed !== username) return setError(a.deleteMismatch)
    void run(async () => {
      const result = await deleteMyAccount()
      if (!result.ok) return result.reason
      toast({ message: a.deleted })
      onClose()
      return null
    })
  }

  return (
    <div className="account-stack">
      <p>{a.deleteBody}</p>
      <AccountField
        label={a.deleteConfirm(username)}
        value={typed}
        onChange={(value) => {
          setTyped(value)
          setError(undefined)
        }}
        errorMessage={error}
      />
      <Failure reason={failed} />
      <Button variant="danger" onPress={remove} isDisabled={busy}>
        {a.deletePermanently}
      </Button>
      <Button variant="secondary" onPress={onClose}>
        {a.keepAccount}
      </Button>
    </div>
  )
}
