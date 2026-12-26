import { addDays, errorKind, zonedParts, type LinkView, type Piece } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { personPieces } from '../account/api'
import { MissingKeyError, openGrant, openPiece } from '../account/keyring'
import { getAccount } from '../account/store'
import { deviceTimeZone, nowForEvent, useNow } from '../clock'
import { db } from '../db/db'
import { dosesOnDate, isAsNeededLog, todayDate } from '../domain/doses'
import type { Dose, LocalDate, Med } from '../domain/types'
import { decodeDay, decodeMeds, type DayPiece, type MedsPiece } from '../sync/pieces'
import { isUntrusted, refreshLinks } from './links'

// The meds and doses of the people I care for. They live in memory only, never in Dexie: when
// access ends, nothing of theirs stays on this device.

const PAGE_DAYS = 7
const REFRESH_MS = 60_000
/** How many people's latest updates load at once. */
const AT_ONCE = 3

export type PersonProblem = 'offline' | 'failed' | 'keyMismatch'

interface Loaded {
  meds: MedsPiece | null
  days: { id: string; version: number; day: DayPiece }[]
  lastSyncAt: number | null
}
type Fetched = { ok: true; data: Loaded } | { ok: false; reason: PersonProblem | 'gone' }

/** `from` and `to` are UTC dates, both included. */
async function fetchPieces(linkId: string, range: { from: LocalDate; to: LocalDate; meds: boolean }): Promise<Fetched> {
  try {
    const account = await getAccount()
    if (account === undefined) return { ok: false, reason: 'gone' }
    const result = await personPieces(account.token, linkId, range)
    if (!result.ok) {
      if (result.status === 404) return { ok: false, reason: 'gone' }
      return { ok: false, reason: result.kind === 'network' || result.kind === 'retry' ? 'offline' : 'failed' }
    }
    const { meds, days, lastSyncAt } = result.data
    if ((await db.links.get(linkId)) === undefined) await refreshLinks()
    // Twice at most: a key they changed since the list was read is fetched once.
    for (let attempt = 0; ; attempt++) {
      const link = await db.links.get(linkId)
      if (link?.sealedKeyring === undefined) return { ok: false, reason: 'failed' }
      if (isUntrusted(link, await db.contacts.get(link.accountId))) return { ok: false, reason: 'keyMismatch' }
      try {
        const { accountId: owner, publicKey, sealedKeyring } = link
        const keyring = await openGrant(account, { accountId: owner, publicKey, sealedKeyring })
        const read = (piece: Piece) => openPiece(owner, keyring, piece)
        const opened: Loaded = { meds: null, days: [], lastSyncAt }
        if (meds !== null) {
          opened.meds = decodeMeds(await read(meds))
          if (opened.meds === null) return { ok: false, reason: 'failed' }
        }
        for (const piece of days) {
          const day = decodeDay(await read(piece))
          if (day === null) return { ok: false, reason: 'failed' }
          opened.days.push({ id: piece.id, version: piece.version, day })
        }
        return { ok: true, data: opened }
      } catch (error) {
        if (!(error instanceof MissingKeyError) || attempt > 0) throw error
        await refreshLinks()
      }
    }
  } catch (error) {
    console.error('Reading a person failed:', errorKind(error))
    return { ok: false, reason: 'failed' }
  }
}

export interface PersonRow {
  dose: Dose
  asNeeded: boolean
}

export interface PersonDay {
  date: LocalDate
  rows: PersonRow[]
}

/** One of their days, as on their own phone, with what they took as needed. */
function dayRows(meds: Med[], pieces: DayPiece[], date: LocalDate, zone: string, now: number): PersonRow[] {
  const logs = pieces.flatMap((piece) => piece.logs)
  const snoozes = pieces.flatMap((piece) => piece.snoozes)
  const rows: PersonRow[] = dosesOnDate(meds, logs, snoozes, date, zone, now).map((dose) => ({ dose, asNeeded: false }))
  for (const med of meds) {
    for (const log of logs) {
      if (log.medId !== med.id || !isAsNeededLog(med, log) || zonedParts(log.slotAt, zone).date !== date) continue
      rows.push({ dose: { med, slotAt: log.slotAt, status: log.action, log }, asNeeded: true })
    }
  }
  return rows.sort((a, b) => a.dose.slotAt - b.dose.slotAt)
}

interface Store {
  meds: Med[]
  zone: string
  pieces: Map<string, { version: number; day: DayPiece }>
  from: LocalDate // the oldest local date loaded
  lastSyncAt: number | null
  loadedAt: number
}

/** Adds what came to what was there. A day never goes back to an older version. */
function merge(store: Store, data: Loaded, at: number): Store {
  const pieces = new Map(store.pieces)
  for (const { id, version, day } of data.days) {
    if (version >= (pieces.get(id)?.version ?? 0)) pieces.set(id, { version, day })
  }
  return {
    ...store,
    meds: data.meds?.meds ?? store.meds,
    zone: data.meds?.timeZone ?? store.zone,
    pieces,
    loadedAt: at,
  }
}

/** The date of their first med: there is nothing before it. */
const firstDate = (meds: Med[], zone: string): LocalDate | null =>
  meds.length === 0 ? null : todayDate(Math.min(...meds.map((med) => med.createdAt)), zone)

export function usePerson(linkId: string) {
  const now = useNow()
  const found = useLiveQuery(async () => {
    const link = await db.links.get(linkId)
    const contact = link === undefined ? undefined : await db.contacts.get(link.accountId)
    return { link, contact }
  }, [linkId])
  const [store, setStore] = useState<Store | null>(null)
  const [problem, setProblem] = useState<PersonProblem | null>(null)
  const [ended, setEnded] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  // The latest store, for what runs after an await.
  const latest = useRef<Store | null>(null)
  const busy = useRef({ refresh: false, more: false })
  const hadLink = useRef(false)

  const put = useCallback((next: Store | null) => {
    latest.current = next
    setStore(next)
  }, [])

  const fail = useCallback(
    (reason: PersonProblem | 'gone') => {
      if (reason === 'gone') {
        setEnded(true)
        put(null)
        void refreshLinks()
        return
      }
      if (reason === 'keyMismatch') put(null)
      setProblem(reason)
    },
    [put],
  )

  /** The first load, then the same last 7 days over and over: what changed in them meanwhile comes along. */
  const refresh = useCallback(async () => {
    if (busy.current.refresh) return
    busy.current.refresh = true
    const at = nowForEvent()
    const had = latest.current
    // Before their zone is known: the UTC dates that hold their last 7 local days in any zone.
    const today = had === null ? new Date(at).toISOString().slice(0, 10) : todayDate(at, had.zone)
    const result = await fetchPieces(linkId, { from: addDays(today, -PAGE_DAYS), to: addDays(today, 1), meds: true })
    busy.current.refresh = false
    if (!result.ok) return fail(result.reason)
    setProblem(null)
    const { lastSyncAt } = result.data
    const zone = result.data.meds?.timeZone ?? had?.zone ?? deviceTimeZone()
    const from = addDays(todayDate(at, zone), 1 - PAGE_DAYS)
    // They have synced for the first time in longer than these days reach back: the older days here
    // may have changed too, or never have been read. So it starts again from these.
    const current = latest.current
    const outdated =
      current !== null &&
      lastSyncAt !== current.lastSyncAt &&
      (current.lastSyncAt === null || todayDate(current.lastSyncAt, zone) < from)
    const base: Store = current === null || outdated ? { meds: [], zone, pieces: new Map(), from, lastSyncAt, loadedAt: at } : current
    put({ ...merge(base, result.data, at), lastSyncAt })
  }, [linkId, fail, put])

  /** The 7 days before the oldest loaded. Resolves to how many days came. */
  const loadMore = useCallback(async (): Promise<number> => {
    const had = latest.current
    if (had === null || busy.current.more) return 0
    busy.current.more = true
    setLoadingMore(true)
    setMoreFailed(false)
    const from = addDays(had.from, -PAGE_DAYS)
    const result = await fetchPieces(linkId, { from: addDays(from, -1), to: had.from, meds: false })
    busy.current.more = false
    setLoadingMore(false)
    if (!result.ok) {
      setMoreFailed(true)
      fail(result.reason)
      return 0
    }
    const current = latest.current
    if (current === null || current.from !== had.from) return 0 // a refresh started again meanwhile: these days no longer join on
    setProblem(null)
    put({ ...merge(current, result.data, nowForEvent()), from })
    const first = firstDate(current.meds, current.zone)
    let added = 0
    for (let back = 1; back <= PAGE_DAYS; back++) if (first !== null && addDays(had.from, -back) >= first) added++
    return added
  }, [linkId, fail, put])

  useEffect(() => {
    if (ended) return
    void refresh()
    const whenVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const timer = setInterval(whenVisible, REFRESH_MS)
    document.addEventListener('visibilitychange', whenVisible)
    window.addEventListener('online', whenVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', whenVisible)
      window.removeEventListener('online', whenVisible)
    }
  }, [ended, refresh])

  // The link can end from outside this screen: the account tick, or signing out.
  const link = found?.link
  useEffect(() => {
    if (link !== undefined) hadLink.current = true
    const over = link === undefined ? found !== undefined && hadLink.current : link.role !== 'person' || link.status !== 'active'
    if (over && !ended) fail('gone')
  }, [found, link, ended, fail])

  const view = useMemo(() => {
    if (store === null) return { days: [] as PersonDay[], canLoadMore: false }
    const today = todayDate(now, store.zone)
    const yesterday = addDays(today, -1)
    const first = firstDate(store.meds, store.zone)
    let oldest = first !== null && first > store.from ? first : store.from
    if (first === null || oldest > yesterday) oldest = yesterday // today and yesterday always show
    const pieces = [...store.pieces.values()].map((piece) => piece.day)
    const days: PersonDay[] = []
    for (let date = today; date >= oldest; date = addDays(date, -1)) {
      days.push({ date, rows: dayRows(store.meds, pieces, date, store.zone, now) })
    }
    return { days, canLoadMore: first !== null && store.from > first }
  }, [store, now])

  const person =
    link === undefined || ended
      ? null
      : {
          link,
          username: link.username,
          name: found?.contact?.nickname ?? link.username,
          nickname: found?.contact?.nickname ?? '',
          zone: store?.zone ?? null,
          hasMeds: (store?.meds.length ?? 0) > 0,
        }
  const status: 'loading' | 'ready' | 'offline' | 'gone' = ended
    ? 'gone'
    : problem !== null
      ? 'offline'
      : store === null
        ? 'loading'
        : 'ready'
  return {
    status,
    problem,
    person,
    ...view,
    lastSyncAt: store?.lastSyncAt ?? null,
    loadedAt: store?.loadedAt ?? null,
    loadMore,
    loadingMore,
    moreFailed,
    retry: refresh,
  }
}

/** The newest thing to say about someone: a logged dose, or one that is due and not logged. */
export type Latest =
  | { state: 'loading' }
  | { state: 'failed'; keyMismatch: boolean }
  | { state: 'ready'; row: { name: string; status: Dose['status']; at: number } | null; zone: string }

type LatestData = { ok: true; meds: Med[]; zone: string; pieces: DayPiece[] } | { ok: false; keyMismatch: boolean }

let running = 0
const waiting: (() => void)[] = []

async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  else running++
  try {
    return await run()
  } finally {
    const next = waiting.shift()
    if (next) next() // the turn passes on
    else running--
  }
}

async function readLatest(linkId: string): Promise<LatestData> {
  // Yesterday and today in any zone.
  const today = new Date(nowForEvent()).toISOString().slice(0, 10)
  const result = await fetchPieces(linkId, { from: addDays(today, -2), to: addDays(today, 1), meds: true })
  if (!result.ok) {
    if (result.reason === 'gone') void refreshLinks()
    return { ok: false, keyMismatch: result.reason === 'keyMismatch' }
  }
  const { meds, days } = result.data
  return { ok: true, meds: meds?.meds ?? [], zone: meds?.timeZone ?? deviceTimeZone(), pieces: days.map((day) => day.day) }
}

/** The latest update of each person, read again when they have synced since. */
export function useLatest(links: LinkView[]): Map<string, Latest> {
  const now = useNow()
  const [read, setRead] = useState(new Map<string, LatestData>())
  const asked = useRef(new Map<string, string>())
  const wanted = links.map((link) => `${link.linkId} ${link.lastSyncAt ?? ''} ${link.publicKey}`).join('\n')

  useEffect(() => {
    for (const line of wanted === '' ? [] : wanted.split('\n')) {
      const linkId = line.slice(0, line.indexOf(' '))
      if (asked.current.get(linkId) === line) continue
      asked.current.set(linkId, line)
      void inTurn(() => readLatest(linkId)).then((data) => setRead((before) => new Map(before).set(linkId, data)))
    }
  }, [wanted])

  return new Map(
    links.map(({ linkId }): [string, Latest] => {
      const data = read.get(linkId)
      if (data === undefined) return [linkId, { state: 'loading' }]
      if (!data.ok) return [linkId, { state: 'failed', keyMismatch: data.keyMismatch }]
      const today = todayDate(now, data.zone)
      let row: Extract<Latest, { state: 'ready' }>['row'] = null
      for (const date of [addDays(today, -1), today]) {
        for (const { dose } of dayRows(data.meds, data.pieces, date, data.zone, now)) {
          if (dose.log === undefined && dose.status !== 'due' && dose.status !== 'missed') continue
          const at = dose.log?.at ?? dose.slotAt
          if (row === null || at >= row.at) row = { name: dose.med.name, status: dose.status, at }
        }
      }
      return [linkId, { state: 'ready', row, zone: data.zone }]
    }),
  )
}
