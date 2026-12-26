import { takeAlerts } from '../account/api'
import { accountsEnabled, getAccount } from '../account/store'
import { deviceTimeZone } from '../clock'
import { copy } from '../copy'
import { getSetting } from '../data/settings'
import { db } from '../db/db'
import { withTimeout } from '../lib/withTimeout'
import { formatTime } from '../text/format'

// A caretaker's side of a push: the server holds which person and which time, and the name shown is
// the one kept on this phone. No DOM APIs: the service worker runs it.

export interface AlertNote {
  title: string
  body: string
  tag: string
  url: `/people/${string}`
}

/** The push must show something promptly, and the person's own reminder waits behind this. */
const GIVE_UP_MS = 5_000

/** Takes the alerts waiting for this phone: one note per person, about their latest slot. */
export async function takeAlertNotes(_now: number): Promise<AlertNote[]> {
  if (!accountsEnabled()) return []
  const account = await getAccount()
  if (!account || account.state === 'signedOut') return []
  const result = await withTimeout(takeAlerts(account.token), GIVE_UP_MS, null)
  if (!result?.ok) return []

  const latest = new Map<string, { username: string; slotAt: number }>()
  for (const { linkId, username, slotAt } of result.data.alerts) {
    if (slotAt > (latest.get(linkId)?.slotAt ?? -Infinity)) latest.set(linkId, { username, slotAt })
  }
  const format = await getSetting('timeFormat')
  return Promise.all(
    [...latest].map(async ([linkId, { username, slotAt }]): Promise<AlertNote> => {
      const link = await db.links.get(linkId)
      const nickname = link && (await db.contacts.get(link.accountId))?.nickname
      return {
        title: copy.alerts.notLogged(nickname || username, formatTime(slotAt, deviceTimeZone(), format)),
        body: copy.alerts.body,
        tag: `tabs-care-${linkId}`,
        url: `/people/${encodeURIComponent(linkId)}`,
      }
    }),
  )
}
