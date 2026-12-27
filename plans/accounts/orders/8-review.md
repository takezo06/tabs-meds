# Order 8: fresh review (opus, read only)

You did not build this. Read `plans/accounts/contract.md`, then the diff `git diff origin/main...HEAD -- backend frontend/src shared`. Do not read the builders' reports. Change nothing.

Try to break it, in this order:
1. **Reading someone else's data.** Every route, as a stranger, a pending, removed or reversed link, an old session, and with ids from another account. Races between remove and read.
2. **Encryption.** Anything readable that reaches the server or a log; IV reuse; a context or epoch that is not bound; a server that swaps a public key, replays an old piece or keyring, or answers with someone else's piece. For each: is it caught, or stated in the contract?
3. **Losing or inventing doses.** The merge and sync paths: a crash at each await, two tabs and the service worker at once, sign-out during a sync, a put whose answer is lost, a day that arrives before its med, Delete all data, restore, Undo after a sync. "Did I take it?" must never become wrong.
4. **Alerts.** Repeated, late, never sent, or sent after access ended.
5. **Rules 1 to 17** in contract section 1, each: met or not.

Report only what you can show with a concrete sequence of steps. For each: severity, file and line, the steps, what goes wrong, and the smallest fix. Say plainly which areas you checked and found sound.
