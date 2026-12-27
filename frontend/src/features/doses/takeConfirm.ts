import { useState, useSyncExternalStore } from 'react'
import type { Dose } from '../../domain/types'
import { pressKey } from './pressGuard'

/** How long, in ms, the Next card's big button shows the check of a take (doses.css, .next-taken). */
export const CONFIRM_MS = 500

/** A Take or Take all that was saved: which doses, and a number of its own, so a second one starts afresh. */
type Confirmed = { id: number; keys: ReadonlySet<string> }

let confirmed: Confirmed | null = null
let count = 0
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(next: Confirmed | null): void {
  confirmed = next
  for (const listener of listeners) listener()
}

/**
 * Tells the Next card that its Take was saved. Module state, because the command menu's Take runs
 * outside the card. Called only once the write is done, never on the press.
 */
export function confirmTake(doses: Dose[]): void {
  clearTimeout(timer)
  count += 1
  show({ id: count, keys: new Set(doses.map(pressKey)) })
  timer = setTimeout(() => show(null), CONFIRM_MS)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The number of the take to confirm now, or null. Null too while the card shows one of the doses
 * taken: until the write shows, and again after an Undo. A check never sits over a dose left to take.
 * A card that has only just come on screen shows no check of a take from before it.
 */
export function useTakeConfirm(shown: Dose[]): number | null {
  const [before] = useState(count)
  const current = useSyncExternalStore(subscribe, () => confirmed)
  if (current === null || current.id <= before || shown.some((dose) => current.keys.has(pressKey(dose)))) return null
  return current.id
}
