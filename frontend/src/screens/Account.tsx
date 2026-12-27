import { ACCOUNT_LIMITS, isUsername, normalizeUsername } from '@tabs-meds/shared'
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import { leaveAccount, openAccount } from '../account/returnTo'
import { finishSignUp, prepareSignUp, recoverWith, signInWith, type AuthFailure, type SignUpDraft } from '../account/session'
import { useAccount } from '../account/store'
import { nowForEvent } from '../clock'
import { copy } from '../copy'
import { normalizeRecoveryCode } from '../crypto'
import { useMeds } from '../data/meds'
import { AccountField, PasswordField } from '../features/account/PasswordField'
import { RecoveryCode } from '../features/account/RecoveryCode'
import { Button } from '../ui/Button'
import { IconAlert } from '../ui/icons'
import { Page } from '../ui/Page'
import { useToast } from '../ui/Toast'
import '../features/account/account.css'

const a = copy.account
const SETTINGS = { name: 'settings' } as const

export function AccountScreen({ mode }: { mode: 'create' | 'signin' | 'recover' }): JSX.Element {
  return mode === 'create' ? <Create /> : mode === 'signin' ? <SignIn /> : <Recover />
}

/**
 * One request at a time, and whether this screen is still up when it answers. A thrown error (crypto,
 * storage) reads as 'failed'.
 */
function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<AuthFailure | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = async <T,>(work: () => Promise<T>, done: (result: T) => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setFailed(null)
    try {
      const result = await work()
      if (mounted.current) done(result)
    } catch {
      if (mounted.current) setFailed('failed')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, failed, setFailed, run }
}

/** Enter in a field does what the primary button does. */
function onEnter(event: KeyboardEvent, submit: () => void): void {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
  event.preventDefault()
  submit()
}

const usernameError = (username: string): string | undefined =>
  isUsername(normalizeUsername(username)) ? undefined : a.errors.usernameShape

function passwordError(password: string): string | undefined {
  if (password.length < ACCOUNT_LIMITS.passwordMin) return a.errors.passwordShort(ACCOUNT_LIMITS.passwordMin)
  return password.length > ACCOUNT_LIMITS.passwordMax ? a.errors.passwordLong(ACCOUNT_LIMITS.passwordMax) : undefined
}

/** Focuses the first field marked invalid, once the errors are on screen. */
function useFocusFirstError() {
  const form = useRef<HTMLFormElement>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (attempt > 0) form.current?.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus()
  }, [attempt])
  return { form, focusFirstError: () => setAttempt((count) => count + 1) }
}

/** Always on the page, so screen readers announce a failure as it appears in it. */
function Failure({ message }: { message: string | null }): JSX.Element {
  return (
    <div role="alert" className="account-alert">
      {message === null ? null : (
        <p className="field-error">
          <IconAlert />
          {message}
        </p>
      )}
    </div>
  )
}

function Create(): JSX.Element {
  const toast = useToast()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({})
  const [draft, setDraft] = useState<SignUpDraft | null>(null)
  const [last, setLast] = useState('')
  const [lastError, setLastError] = useState<string>()
  const { busy, failed, setFailed, run } = useSubmit()
  const { form, focusFirstError } = useFocusFirstError()
  const root = useRef<HTMLDivElement>(null)
  const onCodeStep = draft !== null

  // A new step on the same route: its title takes focus, as a new screen's does.
  useEffect(() => {
    if (!onCodeStep) return
    window.scrollTo(0, 0)
    root.current?.querySelector('h1')?.focus()
  }, [onCodeStep])

  const next = () => {
    const found = { username: usernameError(username), password: passwordError(password) }
    setErrors(found)
    if (found.username !== undefined || found.password !== undefined) return focusFirstError()
    void run(
      () => prepareSignUp(username, password),
      (made) => {
        setLast('')
        setLastError(undefined)
        setDraft(made)
      },
    )
  }

  const finish = () => {
    if (draft === null) return
    // The crypto module's own reading of a typed code: spaces, lowercase, O for 0, I and L for 1.
    if (normalizeRecoveryCode(draft.code.slice(0, draft.code.lastIndexOf('-')) + last) !== draft.code) {
      setLastError(a.confirmWrong)
      return focusFirstError()
    }
    void run(
      () => finishSignUp(draft, nowForEvent()),
      (result) => {
        if (result.ok) {
          toast({ message: a.created })
          leaveAccount()
        } else if (result.reason === 'taken') {
          // Back to the name, with everything typed still there.
          setDraft(null)
          setErrors({ username: a.errors.taken })
          focusFirstError()
        } else {
          setFailed(result.reason)
        }
      },
    )
  }

  const failure = failed === null ? null : a.errors[failed]

  return (
    <div ref={root}>
      <Page title={draft === null ? a.createTitle : a.codeTitle} back={SETTINGS}>
        {draft === null ? (
          <>
            <form ref={form} className="account-stack" noValidate onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => onEnter(event, next)}>
              <AccountField
                label={a.username}
                hint={a.usernameHint}
                value={username}
                onChange={(value) => {
                  setUsername(value)
                  setErrors((found) => ({ ...found, username: undefined }))
                }}
                errorMessage={errors.username}
                autoComplete="username"
              />
              <PasswordField
                label={a.password}
                hint={a.passwordHint}
                value={password}
                onChange={(value) => {
                  setPassword(value)
                  setErrors((found) => ({ ...found, password: undefined }))
                }}
                errorMessage={errors.password}
                autoComplete="new-password"
              />
              <Failure message={failure} />
              <Button variant="primary" size="large" onPress={next} isDisabled={busy}>
                {busy ? a.makingKeys : a.continue}
              </Button>
              <Button variant="quiet" onPress={() => openAccount('signin')}>
                {a.haveOne}
              </Button>
            </form>
            <section className="account-see" aria-labelledby="account-see">
              <h2 id="account-see">{a.whatWeSeeTitle}</h2>
              <ul>
                {a.whatWeSee.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <form ref={form} className="account-stack" noValidate onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => onEnter(event, finish)}>
            <p>{a.codeBody}</p>
            <RecoveryCode code={draft.code} username={draft.username} />
            <AccountField
              label={a.confirmLast}
              value={last}
              onChange={(value) => {
                setLast(value)
                setLastError(undefined)
              }}
              errorMessage={lastError}
              autoCapitalize="characters"
            />
            <Failure message={failure} />
            <Button variant="primary" size="large" onPress={finish} isDisabled={busy}>
              {busy ? a.finishing : a.finish}
            </Button>
            <p className="field-description">{a.finishNote}</p>
          </form>
        )}
      </Page>
    </div>
  )
}

function SignIn(): JSX.Element {
  const toast = useToast()
  const account = useAccount()
  const meds = useMeds()
  // null until typed in: a device the server signed out offers its username.
  const [typed, setTyped] = useState<string | null>(null)
  const username = typed ?? (account?.state === 'signedOut' ? account.username : '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({})
  const { busy, failed, setFailed, run } = useSubmit()
  const { form, focusFirstError } = useFocusFirstError()
  const passwordInput = useRef<HTMLInputElement>(null)

  const submit = () => {
    const found = { username: usernameError(username), password: password === '' ? passwordError(password) : undefined }
    setErrors(found)
    if (found.username !== undefined || found.password !== undefined) return focusFirstError()
    void run(
      () => signInWith(username, password, nowForEvent()),
      (result) => {
        if (result.ok) {
          toast({ message: a.signedIn(normalizeUsername(username)) })
          leaveAccount()
          return
        }
        setFailed(result.reason)
        if (result.reason === 'wrong') {
          setPassword('')
          passwordInput.current?.focus()
        }
      },
    )
  }

  return (
    <Page title={a.signInTitle} back={SETTINGS}>
      <form ref={form} className="account-stack" noValidate onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => onEnter(event, submit)}>
        {meds !== undefined && meds.length > 0 ? <p>{a.joinNote}</p> : null}
        <AccountField
          label={a.username}
          value={username}
          onChange={(value) => {
            setTyped(value)
            setErrors((found) => ({ ...found, username: undefined }))
          }}
          errorMessage={errors.username}
          autoComplete="username"
        />
        <PasswordField
          label={a.password}
          value={password}
          onChange={(value) => {
            setPassword(value)
            setErrors((found) => ({ ...found, password: undefined }))
          }}
          errorMessage={errors.password}
          inputRef={passwordInput}
          autoComplete="current-password"
        />
        <Failure message={failed === null ? null : a.errors[failed]} />
        <Button variant="primary" size="large" onPress={submit} isDisabled={busy}>
          {busy ? a.signingIn : a.signIn}
        </Button>
        <Button variant="quiet" onPress={() => openAccount('recover')}>
          {a.forgot}
        </Button>
        <Button variant="quiet" onPress={() => openAccount('create')}>
          {a.create}
        </Button>
      </form>
    </Page>
  )
}

function Recover(): JSX.Element {
  const toast = useToast()
  const [username, setUsername] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ username?: string; code?: string; password?: string }>({})
  const { busy, failed, setFailed, run } = useSubmit()
  const { form, focusFirstError } = useFocusFirstError()

  const submit = () => {
    const found = {
      username: usernameError(username),
      code: normalizeRecoveryCode(code) === null ? a.errors.codeShape : undefined,
      password: passwordError(password),
    }
    setErrors(found)
    if (Object.values(found).some((error) => error !== undefined)) return focusFirstError()
    void run(
      () => recoverWith(username, code, password, nowForEvent()),
      (result) => {
        if (!result.ok) return setFailed(result.reason)
        // Not saved: the line says where to set it, so it stays until closed.
        toast(result.passwordSet === false ? { message: a.recoveredNotSet, persistent: true } : { message: a.recovered })
        leaveAccount()
      },
    )
  }

  const change = (field: keyof typeof errors, set: (value: string) => void) => (value: string) => {
    set(value)
    setErrors((found) => ({ ...found, [field]: undefined }))
  }

  return (
    <Page title={a.recoverTitle} back={SETTINGS}>
      <form ref={form} className="account-stack" noValidate onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => onEnter(event, submit)}>
        <AccountField
          label={a.username}
          value={username}
          onChange={change('username', setUsername)}
          errorMessage={errors.username}
          autoComplete="username"
        />
        <AccountField
          label={a.code}
          hint={a.codeHint}
          value={code}
          onChange={change('code', setCode)}
          errorMessage={errors.code}
          autoCapitalize="characters"
        />
        <PasswordField
          label={a.newPassword}
          hint={a.newPasswordHint}
          value={password}
          onChange={change('password', setPassword)}
          errorMessage={errors.password}
          autoComplete="new-password"
        />
        <Failure message={failed === null ? null : failed === 'wrong' ? a.errors.wrongCode : a.errors[failed]} />
        <Button variant="primary" size="large" onPress={submit} isDisabled={busy}>
          {busy ? a.recovering : a.recover}
        </Button>
        <Button variant="quiet" onPress={() => openAccount('signin')}>
          {a.signIn}
        </Button>
      </form>
    </Page>
  )
}
