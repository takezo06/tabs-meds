import { deviceTimeZone } from '../clock'
import { getSetting, setSetting } from '../data/settings'
import { enqueue } from './outbox'

/**
 * Dose times follow the phone's current zone, so the server's rules must too: when the zone is not
 * the one last seen, queue the rules again and store the zone. Queue first: if storing the zone then
 * fails, the next check only queues the rules once more. Returns whether the zone had changed. Used
 * by the page (webPush checkTimeZone) and the service worker after a push (handlers followTimeZone).
 */
export async function queueRulesIfZoneChanged(now: number): Promise<boolean> {
  const timeZone = deviceTimeZone()
  if ((await getSetting('lastTimeZone')) === timeZone) return false
  await enqueue({ kind: 'putRules' }, now)
  await setSetting('lastTimeZone', timeZone)
  return true
}
