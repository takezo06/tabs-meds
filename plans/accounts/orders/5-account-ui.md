# Order 5: account screens (sonnet)

**Read:** contract sections 1, 2, 7, 8. The canvas frames "Offer", "Create", "Recovery code", "Settings". `docs/design/GUIDELINES.md`, `docs/BRAND.md` voice section, `frontend/src/copy.ts` section `account`, `frontend/src/ui/{Page,Button,Sheet,Toast}.tsx`, `frontend/src/screens/Reminders.tsx` and `frontend/src/features/medform/NameStep.tsx` (how this app does forms and errors).
**Skills:** load `apple-design` and `no-ai-slop`. The brand kit wins over both where they disagree (font, colors, radius).
**Owns:** `frontend/src/account/session.ts` + test, `frontend/src/features/account/{AccountOffer,AccountSetting,RecoveryCode,PasswordField}.tsx` + tests, `frontend/src/features/account/account.css`, `frontend/src/screens/Account.tsx` + test, `frontend/e2e/account.spec.ts` (write it; the lead runs it).

**Moving between screens:** `openAccount` and `leaveAccount` from `account/returnTo.ts`, never `navigate` or a bare link to an account route: they keep the way back to a person's link.

**`session.ts`**
- `prepareSignUp` makes everything on the device and sends nothing. The account is created by `finishSignUp`, only after the person confirmed the code, so nobody has an account without having seen it. A lost answer after creation shows as `taken`: then try `signIn` once with the same key before reporting it.
- After any success: open the account key, the private key and the keyring, write the `AccountRow` in one transaction with an empty cursor, `deviceLinked` and `alertsSent` null. The same transaction clears `syncPieces`, `links` and `contacts` unless the row it replaces has the same `accountId`: another account's bases would read as deletions. Then start `runAccountTick(now)` without awaiting it, and call `navigator.storage?.persist?.()` without awaiting it.
- `recoverWith`: recover, unwrap with the recovery wrapKey, then `setPassword` with the new one. If that second step fails the person stays signed in and is told to set the password in Settings.
- `signOut`: clears the account locally first and keeps the token in `settings.sessionToEnd` in the same transaction, then tells the server. On success it clears `sessionToEnd`; on failure the tick tries again, so a signed-out phone stops getting alerts about someone else. Meds stay.
- `changePassword` needs no old password (settled rule 4).

**Screens**
- **Offer:** a `Sheet` on Today only, when accounts are enabled, no account, at least one med, `accountOffered` false, no other dialog open. Set `accountOffered` as it opens, so it can never show twice. Title "Back up your meds so you don't lose them." One paragraph, then **Create an account** (primary, large), **I have an account** (secondary), **Not now** (quiet). Not shown on top of the missed-dose screen or the med form.
- **Create**, two steps on one route. Step 1: username, password, with a Show button for the password, `autocomplete` `username` and `new-password`, `autocapitalize="none"`, `spellcheck={false}`, 16 px or larger text so iOS does not zoom. Rules stand under the fields before anyone breaks them. Errors appear on Continue, named by field, linked with `aria-describedby`, and focus moves to the first one. Deriving keys takes about a second on a phone: the button says "Making your keys…" and stays in place.
- Step 2: the recovery code, large, in five groups, selectable, `translate="no"`, read by screen readers group by group. **Copy** and **Save as a file**. Then the person types the last group to confirm; a checkbox alone proves nothing. Then **Finish**. Leaving here creates no account, and the screen says so.
- **Sign in:** username, password (`current-password`), link to recover. One message for a wrong username or password. When this device already has meds: "The meds on this phone stay, and join the ones in your account."
- **Recover:** username, code, new password.
- **Settings section**, signed out: one line and the two buttons. Signed in: the username, "Backed up 5 minutes ago" (from `lastSyncAt`), Change password, New recovery code, Sign out, Delete account. `signedOut` state: "You were signed out. Your meds are safe on this phone." and **Sign in again** (keeps the username). `updateNeeded`: "Reload Tabs to keep backing up."
- **Delete account** is the one confirm sheet in the app, because no Undo can bring it back. It asks for the username and says what goes (the online copy, your caretakers' access) and what stays (the meds on this phone).
- The privacy page of these screens lists what the server can see, in plain words, from `copy.account.whatWeSee`.

**Look:** the app's own column, left aligned, no new card style, no icons beyond `ui/icons.tsx`, no illustration, one primary button per screen. Motion: only what `Sheet`, `Button` and screen cross-fades already do.

**Tests must prove:** the offer shows once and never again after Not now, a reload, or for a signed-in person; nothing is sent before the code is confirmed; a wrong last group blocks Finish; every failure reason shows its own line and keeps what was typed, except the password after a wrong sign-in; sign-out keeps meds, and offline it leaves `sessionToEnd` set; signing in as another username clears the first one's bases, the same username keeps them; the delete sheet needs the exact username. The e2e spec mocks the API with `page.route` and runs `expectScreenDoD` on each screen.
