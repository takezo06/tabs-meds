import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { DEFAULT_SETTINGS, type Settings } from '../domain/types'

// Settings are a key/value table: one { key, value } row per setting. A setting
// with no row has its DEFAULT_SETTINGS value.
// No DOM APIs outside the hook: the service worker imports this file (phase 2).

/** The stored value of a setting, or its default when none is stored. */
export async function getSetting<K extends keyof Settings>(k: K): Promise<Settings[K]> {
  const row = await db.settings.get(k)
  return row === undefined ? DEFAULT_SETTINGS[k] : (row.value as Settings[K])
}

/** Stores a setting, replacing its earlier value. */
export async function setSetting<K extends keyof Settings>(k: K, v: Settings[K]): Promise<void> {
  await db.transaction('rw', db.settings, () => db.settings.put({ key: k, value: v }))
}

/**
 * A setting kept up to date. It is the default while loading and when none is stored.
 * useLiveQuery keeps its last result while a new key loads, so each result carries
 * its key and one that belongs to another key is not used.
 */
export function useSetting<K extends keyof Settings>(k: K): Settings[K] {
  const found = useLiveQuery(async () => ({ key: k, value: await getSetting(k) }), [k])
  return found?.key === k ? found.value : DEFAULT_SETTINGS[k]
}
