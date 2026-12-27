import { liveQuery } from 'dexie'
import type { Piece, PullResponse, PutPiecesRequest } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as keyring from '../account/keyring'
import { clearAccount, getAccount, patchAccount } from '../account/store'
import { replaceAllData } from '../data/backup'
import { clearLog, logDose } from '../data/logs'
import { addMed, deleteMed, finishMed, restartMed, updateMed, type MedInput } from '../data/meds'
import { setSetting } from '../data/settings'
import { deleteSnooze, snoozeDose, type Undo } from '../data/snoozes'
import { db } from '../db/db'
import type { DoseLog, Med, Snooze } from '../domain/types'
import { fakeCrypto, makeAccountRow, seedAccount, textOf } from '../test/account'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { syncNow } from './accountSync'
import { dayPieceId, decodeDay, decodeMeds, encodePiece, MEDS_PIECE } from './pieces'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)

const SLOT = Date.parse('2026-12-01T08:00:00+08:00')
const DAY_MS = 86_400_000
const NOW = SLOT + 3_600_000
const DAY = dayPieceId(SLOT)

// ---------------------------------------------------------------- a small server

type Put = PutPiecesRequest['puts'][number]

class Server {
  pieces = new Map<string, Piece & { seq: number }>()
  seq = 0
  pageSize = 50
  keyringVersion = 1
  /** Every put request handled, the empty ones too. */
  requests: Put[][] = []
  pulls = 0
  /** Runs before a request is handled. Throw to be offline, or answer with a Response. */
  before: (kind: 'pull' | 'put', puts: Put[]) => unknown = () => undefined
  /** Runs once a put is stored. Throw to lose its answer. */
  after: (puts: Put[]) => unknown = () => undefined

  fetch = async (input: string, init: RequestInit): Promise<Response> => {
    const url = new URL(input)
    if (init.method === 'GET' && url.pathname === '/v1/sync') {
      this.pulls++
      const early = await this.before('pull', [])
      return early instanceof Response ? early : Response.json(this.page(url.searchParams.get('cursor') ?? ''))
    }
    if (init.method === 'PUT' && url.pathname === '/v1/sync/pieces') {
      const { puts } = JSON.parse(String(init.body)) as PutPiecesRequest
      const early = await this.before('put', puts)
      if (early instanceof Response) return early
      this.requests.push(puts)
      if (puts.length > 0) this.seq++
      const results = puts.map(({ id, baseVersion, sealed }) => {
        if ((this.pieces.get(id)?.version ?? 0) !== baseVersion) return { id, ok: false }
        this.store(id, baseVersion + 1, sealed)
        return { id, ok: true, version: baseVersion + 1 }
      })
      await this.after(puts)
      return Response.json({ results, seq: this.seq })
    }
    return new Response(null, { status: 404 })
  }

  store(id: string, version: number, sealed: string): void {
    this.pieces.set(id, { id, version, sealed, updatedAt: 0, seq: this.seq })
  }

  /** Another device wrote this piece. */
  async write(id: string, text: string, key = 'data-1', epoch = 1): Promise<void> {
    const version = (this.pieces.get(id)?.version ?? 0) + 1
    this.seq++
    this.store(id, version, await fakeCrypto.seal(key, fakeCrypto.contexts.piece('account-ana', id, version), text, epoch))
  }

  text(id: string): string {
    const piece = this.pieces.get(id)
    if (!piece) throw new Error(`no piece ${id}`)
    return textOf(piece.sealed)
  }

  logs(id = DAY): DoseLog[] | undefined {
    return decodeDay(this.text(id))?.logs
  }

  meds(): Med[] | undefined {
    return decodeMeds(this.text(MEDS_PIECE))?.meds
  }

  /** The puts that carried a piece. */
  get writes(): Put[][] {
    return this.requests.filter((puts) => puts.length > 0)
  }

  private page(cursor: string): PullResponse {
    const [seq, id] = cursor === '' ? ['0', ''] : cursor.split(':')
    const left = [...this.pieces.values()]
      .filter((piece) => piece.seq > Number(seq) || (piece.seq === Number(seq) && piece.id > id))
      .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
    const page = left.slice(0, this.pageSize)
    const last = page.at(-1)
    return {
      pieces: page.map(({ seq: _seq, ...piece }) => piece),
      cursor: last ? `${last.seq}:${last.id}` : cursor,
      more: left.length > page.length,
      keyringVersion: this.keyringVersion,
      seq: this.seq,
    }
  }
}

let server: Server

async function startAgain(): Promise<void> {
  await resetDb()
  server = new Server()
}

beforeEach(async () => {
  await startAgain()
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => server.fetch(input, init))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------- devices

type Saved = Map<string, unknown[]>

async function save(): Promise<Saved> {
  return new Map(await Promise.all(db.tables.map(async (table) => [table.name, await table.toArray()] as const)))
}

async function load(saved: Saved): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear()
      await table.bulkAdd(saved.get(table.name) ?? [])
    }
  })
}

type Name = 'a' | 'b'

/** Two devices of one account, sharing the one database by turns. */
async function twoDevices(): Promise<<T>(name: Name, run: () => Promise<T>) => Promise<T>> {
  await seedAccount()
  const start = await save()
  const devices = { a: start, b: start }
  return async (name, run) => {
    await load(devices[name])
    const result = await run()
    devices[name] = await save()
    return result
  }
}

const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))

async function tables(): Promise<{ meds: Med[]; logs: DoseLog[]; snoozes: Snooze[] }> {
  return {
    meds: byId(await db.meds.toArray()),
    logs: byId(await db.doseLogs.toArray()),
    snoozes: byId(await db.snoozes.toArray()),
  }
}

const input = (name: string, time = '08:00'): MedInput => ({
  name,
  amount: 1,
  unit: 'tablet',
  schedule: { kind: 'daily', times: [time] },
  startDate: '2026-12-01',
})

const sync = (now = NOW) => syncNow(now)
const day = (logs: DoseLog[], snoozes: Snooze[] = []) => encodePiece({ v: 1, logs, snoozes })
const medsText = (...meds: Med[]) => encodePiece({ v: 1, timeZone: 'Asia/Manila', meds })

/** The next put that carries a piece is stored, but its answer never comes. */
function loseNextAnswer(): void {
  server.after = (puts) => {
    if (puts.length === 0) return
    server.after = () => undefined
    throw new TypeError('lost')
  }
}

// ---------------------------------------------------------------- tests

describe('random edits on two devices', () => {
  /** mulberry32: the same numbers for the same seed. */
  function random(seed: number): () => number {
    let state = seed
    return () => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
    }
  }

  async function run(seed: number, losesAnswers: boolean): Promise<void> {
    const next = random(seed)
    const upTo = (n: number) => Math.floor(next() * n)
    const on = await twoDevices()
    const undos: Record<Name, { medId: string; undo: Undo }[]> = { a: [], b: [] }
    const taken: { medId: string; slotAt: number }[] = []
    const reverted = new Set<string>() // meds with anything skipped, cleared, undone or deleted
    let now = NOW

    const edit = async (name: Name): Promise<void> => {
      now += 1 + upTo(60_000)
      const meds = await db.meds.toCollection().sortBy('createdAt')
      const med = meds.length > 0 ? meds[upTo(meds.length)] : undefined
      const slotAt = SLOT + upTo(3) * DAY_MS
      const kind = upTo(10)
      if (med === undefined || kind === 0) await addMed(input(`Med ${upTo(100)}`), now)
      else if (kind === 1) await updateMed(med.id, { ...input(`Med ${upTo(100)}`, `0${upTo(9)}:00`), amount: 1 + upTo(3) }, now)
      else if (kind === 2) undos[name].push({ medId: med.id, undo: (await finishMed(med.id, now)).undo })
      else if (kind === 3) {
        reverted.add(med.id)
        undos[name].push({ medId: med.id, undo: (await deleteMed(med.id)).undo })
      } else if (kind === 4) undos[name].push({ medId: med.id, undo: await restartMed(med.id, now) })
      else if (kind <= 6) {
        const action = upTo(4) === 0 ? 'skipped' : 'taken'
        if (action === 'taken') taken.push({ medId: med.id, slotAt })
        else reverted.add(med.id)
        undos[name].push({ medId: med.id, undo: (await logDose(med.id, slotAt, action, now)).undo })
      } else if (kind === 7) {
        reverted.add(med.id)
        undos[name].push({ medId: med.id, undo: await clearLog(med.id, slotAt) })
      } else if (kind === 8) {
        const last = undos[name].pop()
        if (last) reverted.add(last.medId)
        await last?.undo()
      } else {
        const snooze = await snoozeDose(med.id, slotAt, now)
        if (upTo(4) === 0) await deleteSnooze(snooze.id)
      }
    }

    for (let step = 0; step < 16; step++) {
      const name = upTo(2) === 0 ? 'a' : 'b'
      if (upTo(4) > 0) {
        await on(name, () => edit(name))
        continue
      }
      if (losesAnswers && upTo(2) === 0) loseNextAnswer()
      await on(name, () => sync(now))
      server.after = () => undefined
    }
    for (const name of ['a', 'b', 'a', 'b', 'a'] as const) expect(await on(name, () => sync(now)), `seed ${seed}`).toBe('ok')

    const a = await on('a', tables)
    expect(await on('b', tables), `seed ${seed}`).toEqual(a)
    const { length } = server.writes
    await on('b', () => sync(now))
    await on('a', () => sync(now))
    expect(server.writes.length, `seed ${seed}: at rest`).toBe(length)

    const medIds = new Set(a.meds.map((med) => med.id))
    for (const { status, periods } of a.meds) expect(periods.at(-1)?.to === undefined, `seed ${seed}`).toBe(status === 'active')
    for (const { medId } of [...a.logs, ...a.snoozes]) expect(medIds.has(medId), `seed ${seed}`).toBe(true)

    // A dose taken anywhere, and never taken back, is taken everywhere.
    for (const dose of taken) {
      if (!reverted.has(dose.medId)) expect(a.logs, `seed ${seed}`).toContainEqual(expect.objectContaining({ ...dose, action: 'taken' }))
    }

    // A third, new device gets the same.
    await resetDb()
    await seedAccount()
    await sync(now)
    expect(await tables(), `seed ${seed}: new device`).toEqual(a)
  }

  it('end in equal tables, 200 times', { timeout: 240_000 }, async () => {
    for (let seed = 1; seed <= 200; seed++) {
      await startAgain()
      await run(seed, false)
    }
  })

  it('end in equal tables when answers get lost, 100 times', { timeout: 240_000 }, async () => {
    for (let seed = 1001; seed <= 1100; seed++) {
      await startAgain()
      await run(seed, true)
    }
  })
})

describe('two devices', () => {
  it('end with taken on both when one took the dose and the other skipped it', async () => {
    for (const [first, second] of [['taken', 'skipped'], ['skipped', 'taken']] as const) {
      await startAgain()
      const on = await twoDevices()
      const med = await on('a', () => addMed(input('Metformin'), SLOT))
      await on('a', () => sync())
      await on('b', () => sync())
      await on('a', () => logDose(med.id, SLOT, first, NOW))
      await on('b', () => logDose(med.id, SLOT, second, NOW + 1))
      for (const name of ['a', 'b', 'a'] as const) await on(name, () => sync())
      for (const name of ['a', 'b'] as const) {
        expect((await on(name, tables)).logs).toMatchObject([{ medId: med.id, slotAt: SLOT, action: 'taken' }])
      }
    }
  })

  it('carry an undo made right after a sync', async () => {
    const on = await twoDevices()
    const undo = await on('a', async () => {
      const med = await addMed(input('Metformin'), SLOT)
      const logged = await logDose(med.id, SLOT, 'taken', NOW)
      await sync()
      return logged.undo
    })
    await on('b', () => sync())
    expect((await on('b', tables)).logs).toHaveLength(1)
    await on('a', async () => {
      await undo()
      await sync()
    })
    await on('b', () => sync())
    expect((await on('b', tables)).logs).toEqual([])
  })

  it('merge and send again when a put is refused by its version', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    await logDose(med.id, SLOT, 'taken', NOW)
    // Someone else's write lands between the pull and the put.
    server.before = async (kind) => {
      if (kind !== 'put') return
      server.before = () => undefined
      await server.write(DAY, day([makeLog({ medId: med.id, slotAt: SLOT + 1 })]))
    }
    expect(await sync()).toBe('ok')
    expect((await tables()).logs).toHaveLength(2)
    expect(server.logs()).toHaveLength(2)
    expect(await db.syncPieces.filter((row) => row.pending !== undefined).count()).toBe(0)
  })

  it('keep the doses of a med one deleted and the other changed', async () => {
    for (const order of [['a', 'b', 'a', 'b'], ['b', 'a', 'b', 'a']] as const) {
      await startAgain()
      const on = await twoDevices()
      const med = await on('a', async () => {
        const added = await addMed(input('Metformin'), SLOT)
        await logDose(added.id, SLOT, 'taken', NOW)
        await sync()
        return added
      })
      await on('b', () => sync())
      await on('a', () => deleteMed(med.id))
      await on('b', () => updateMed(med.id, input('Metformin XR'), NOW))
      for (const name of order) await on(name, () => sync())
      for (const name of ['a', 'b'] as const) {
        const { meds, logs } = await on(name, tables)
        expect(meds).toMatchObject([{ name: 'Metformin XR' }])
        expect(logs).toMatchObject([{ slotAt: SLOT, action: 'taken' }])
      }
    }
  })

  it('never leave a finished med with an open period', async () => {
    for (const order of [['a', 'b', 'a'], ['b', 'a', 'b']] as const) {
      await startAgain()
      const on = await twoDevices()
      const med = await on('a', () => addMed(input('Metformin'), SLOT))
      await on('a', () => sync())
      await on('b', () => sync())
      await on('a', () => finishMed(med.id, NOW))
      await on('b', () => updateMed(med.id, input('Metformin', '09:00'), NOW + 5))
      for (const name of order) await on(name, () => sync())
      const [mine] = (await on('a', tables)).meds
      expect((await on('b', tables)).meds).toEqual([mine])
      expect(mine.periods.at(-1)?.to === undefined).toBe(mine.status === 'active')
    }
  })

  it('take a deleted med from the online meds, and leave its doses there unseen', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await logDose(med.id, SLOT, 'taken', NOW)
    await sync()
    await deleteMed(med.id)
    await sync()
    expect(server.meds()).toEqual([])
    expect(server.logs()).toHaveLength(1)
    expect((await tables()).logs).toEqual([])
  })

  it('drop a snooze whose dose was logged on the other one', async () => {
    await db.meds.add(makeMed({ id: 'm' }))
    await db.snoozes.add(makeSnooze({ medId: 'm' }))
    await server.write(DAY, day([makeLog({ medId: 'm' })]))
    await seedAccount()
    await sync()
    expect((await tables()).snoozes).toEqual([])
    expect(decodeDay(server.text(DAY))?.snoozes).toEqual([])
  })
})

describe('a dose that was taken never reads as due', () => {
  /** Metformin, with today's dose taken, on both devices. */
  async function both() {
    const on = await twoDevices()
    const med = await on('a', async () => {
      const added = await addMed(input('Metformin'), SLOT)
      await logDose(added.id, SLOT, 'taken', NOW)
      await sync()
      return added
    })
    await on('b', () => sync())
    return { on, med }
  }

  it('when another device brings a med back while this one is still deleting it', async () => {
    const { on, med } = await both()
    await on('b', () => updateMed(med.id, input('Metformin XR'), NOW))
    let done = false
    server.after = async (puts) => {
      if (done || !puts.some((put) => put.id === MEDS_PIECE)) return
      done = true
      const middle = await save()
      await on('b', () => sync())
      await load(middle)
    }
    await on('a', async () => {
      await deleteMed(med.id)
      await sync()
    })
    for (const name of ['b', 'a', 'b', 'a'] as const) await on(name, () => sync())
    for (const name of ['a', 'b'] as const) {
      const { meds, logs } = await on(name, tables)
      expect(meds).toMatchObject([{ name: 'Metformin XR' }])
      expect(logs).toHaveLength(1)
    }
  })

  it('when a med is replaced and the signal goes right after the meds', async () => {
    const { on, med } = await both()
    await on('a', async () => {
      await deleteMed(med.id)
      const fresh = await addMed(input('Metformin 500'), SLOT)
      await logDose(fresh.id, SLOT, 'taken', NOW)
      server.after = (puts) => {
        if (!puts.some((put) => put.id === MEDS_PIECE)) return
        server.before = () => {
          throw new TypeError('offline')
        }
      }
      await sync()
    })
    server.before = () => undefined
    await on('b', async () => {
      await sync()
      const { meds, logs } = await tables()
      expect(meds).toMatchObject([{ name: 'Metformin 500' }])
      expect(logs).toHaveLength(1)
    })
  })

  it('when a restore is undone after another device logged a dose', async () => {
    const { on, med } = await both()
    let undo = async () => {}
    await on('a', async () => {
      const { meds, logs } = await tables()
      const settings = { theme: 'light' as const, timeFormat: 'device' as const }
      undo = await replaceAllData({ app: 'tabs-meds', version: 1, exportedAt: 0, meds, doseLogs: logs, snoozes: [], settings })
      await sync()
    })
    await on('b', async () => {
      await logDose(med.id, SLOT + DAY_MS, 'taken', NOW + DAY_MS)
      await sync()
    })
    await on('a', async () => {
      await sync()
      await undo()
      await sync()
    })
    await on('b', async () => {
      await sync()
      expect((await tables()).logs).toHaveLength(2)
    })
  })
})

describe('nothing is lost', () => {
  it('when the first sign-in finds meds on both sides', async () => {
    const online = makeMed({ id: 'online' })
    await server.write(MEDS_PIECE, medsText(online))
    await server.write(DAY, day([makeLog({ medId: 'online' })]))
    const mine = makeMed({ id: 'mine' })
    await db.meds.add(mine)
    await db.doseLogs.add(makeLog({ medId: 'mine' }))
    await seedAccount()
    expect(await sync()).toBe('ok')
    expect((await tables()).meds).toEqual([mine, online])
    expect((await tables()).logs).toHaveLength(2)
    expect(server.meds()).toHaveLength(2)
    expect(server.logs()).toHaveLength(2)
  })

  it('when a piece is wiped from the server, or an old one is played again', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    const old = server.pieces.get(MEDS_PIECE)
    await updateMed(med.id, input('Metformin XR'), NOW)
    await logDose(med.id, SLOT, 'taken', NOW)
    await sync()
    const before = await tables()

    if (!old) throw new Error('no meds online')
    server.pieces.set(MEDS_PIECE, { ...old, seq: ++server.seq })
    expect(await sync()).toBe('ok')
    expect(await tables()).toEqual(before)

    server.pieces.clear()
    await patchAccount({ cursor: '' })
    expect(await sync()).toBe('ok')
    expect(await tables()).toEqual(before)
    await updateMed(med.id, input('Metformin 850'), NOW)
    expect(await sync()).toBe('failed') // refused every time, and still here
    expect(await tables()).toMatchObject({ meds: [{ name: 'Metformin 850' }], logs: before.logs })
  })

  it('when the run dies between the pull and the put', async () => {
    await server.write(MEDS_PIECE, medsText(makeMed({ id: 'theirs' })))
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await logDose(med.id, SLOT, 'taken', NOW)
    vi.spyOn(keyring, 'sealPiece').mockRejectedValueOnce(new Error('crash'))
    await expect(sync()).rejects.toThrow('crash')
    expect((await tables()).meds).toHaveLength(2)
    expect(server.writes).toEqual([])
    expect(await sync()).toBe('ok')
    expect((await tables()).meds).toHaveLength(2)
    expect(server.meds()).toHaveLength(2)
    expect(server.logs()).toHaveLength(1)
  })

  it('when the person writes during a put', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    await logDose(med.id, SLOT, 'taken', NOW)
    server.after = async () => {
      server.after = () => undefined
      await logDose(med.id, SLOT + 1, 'taken', NOW)
    }
    await sync()
    expect(server.logs()).toHaveLength(1)
    expect((await tables()).logs).toHaveLength(2)
    await sync()
    expect(server.logs()).toHaveLength(2)
  })

  it('when a day arrives before its med', async () => {
    await seedAccount()
    const late = makeLog({ medId: 'late' })
    await server.write(DAY, day([late]))
    await sync()
    expect((await tables()).logs).toEqual([])
    // A change to that day here must not drop it online.
    const med = await addMed(input('Metformin'), SLOT)
    await logDose(med.id, SLOT, 'taken', NOW)
    await sync()
    expect(server.logs()).toHaveLength(2)
    expect(server.logs()).toContainEqual(late)

    await server.write(MEDS_PIECE, medsText(...(server.meds() ?? []), makeMed({ id: 'late' })))
    await sync()
    expect((await tables()).logs).toHaveLength(2)
    expect((await tables()).logs).toContainEqual(late)
  })
})

describe('a put whose answer is lost', () => {
  it('stays undone after Taken, a lost answer, then Undo', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    const { undo } = await logDose(med.id, SLOT, 'taken', NOW)
    loseNextAnswer()
    expect(await sync()).toBe('offline')
    expect(server.logs()).toHaveLength(1)
    await undo()
    expect(await sync()).toBe('ok')
    expect((await tables()).logs).toEqual([])
    expect(server.logs()).toEqual([])
  })

  it('stays taken after Undo, a lost answer, then Taken', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    const { undo } = await logDose(med.id, SLOT, 'taken', NOW)
    const [row] = (await tables()).logs
    await sync()
    await undo()
    loseNextAnswer()
    expect(await sync()).toBe('offline')
    expect(server.logs()).toEqual([])
    await db.doseLogs.add(row) // the very same row, as clearLog's undo puts it back
    expect(await sync()).toBe('ok')
    expect((await tables()).logs).toEqual([row])
    expect(server.logs()).toEqual([row])
  })

  it('stays undone when the lost put lands late and gets in the way of the next one', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    const { undo } = await logDose(med.id, SLOT, 'taken', NOW)
    let late: Put[] = []
    server.before = (kind, puts) => {
      if (kind !== 'put') return
      late = puts
      throw new TypeError('timeout')
    }
    expect(await sync()).toBe('offline')
    await undo()
    await logDose(med.id, SLOT + 1, 'taken', NOW)
    server.before = (kind) => {
      if (kind !== 'put') return
      server.before = () => undefined
      server.seq++
      for (const { id, baseVersion, sealed } of late) server.store(id, baseVersion + 1, sealed)
    }
    expect(await sync()).toBe('ok')
    expect((await tables()).logs).toMatchObject([{ slotAt: SLOT + 1 }])
    expect(server.logs()).toMatchObject([{ slotAt: SLOT + 1 }])
  })
})

describe('pieces this device cannot take in', () => {
  it('never writes over an unreadable one, in this run or a later one', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    await server.write(DAY, 'x', 'another key')
    const damaged = server.pieces.get(DAY)
    await logDose(med.id, SLOT, 'taken', NOW)
    expect(await sync()).toBe('ok')
    await logDose(med.id, SLOT + 1, 'taken', NOW)
    expect(await sync()).toBe('ok')
    expect(server.pieces.get(DAY)).toEqual(damaged)
    expect(server.writes.flat().filter((put) => put.id === DAY)).toEqual([])
    expect((await tables()).logs).toHaveLength(2)

    // A readable version brings it back in step, with nothing lost on either side.
    await server.write(DAY, day([makeLog({ medId: med.id, slotAt: SLOT + 2 })]))
    expect(await sync()).toBe('ok')
    expect(server.logs()).toHaveLength(3)
    expect((await tables()).logs).toHaveLength(3)
  })

  it('treats a malformed one the same way', async () => {
    await seedAccount()
    await addMed(input('Metformin'), SLOT)
    await server.write(MEDS_PIECE, '{"v":1}')
    const damaged = server.pieces.get(MEDS_PIECE)
    expect(await sync()).toBe('ok')
    expect(server.pieces.get(MEDS_PIECE)).toEqual(damaged)
    expect((await tables()).meds).toHaveLength(1)
  })

  it('keeps the doses of a med deleted here online while the online meds cannot be read', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await logDose(med.id, SLOT, 'taken', NOW)
    await sync()
    await server.write(MEDS_PIECE, 'x', 'another key')
    await deleteMed(med.id)
    await sync()
    expect(server.logs()).toHaveLength(1)
  })

  it('stops, writing nothing, at a piece from a newer app', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await sync()
    const before = { ...(await tables()), cursor: (await getAccount())?.cursor }
    await server.write(MEDS_PIECE, medsText({ ...med, name: 'New' }))
    await server.write(DAY, '{"v":2}')
    expect(await sync()).toBe('updateNeeded')
    expect({ ...(await tables()), cursor: (await getAccount())?.cursor }).toEqual(before)
    expect((await getAccount())?.state).toBe('updateNeeded')
    const { pulls } = server
    expect(await sync()).toBe('updateNeeded')
    expect(server.pulls).toBe(pulls)
  })

  it('leaves the cursor when the keys cannot be refreshed, and gets the piece on the next run', async () => {
    await seedAccount()
    await sync()
    const cursor = (await getAccount())?.cursor
    await server.write(MEDS_PIECE, medsText(makeMed({ id: 'm' })), 'data-2', 2)
    const refresh = vi.spyOn(keyring, 'refreshKeyring').mockResolvedValue(null)
    expect(await sync()).toBe('offline')
    server.keyringVersion = 2
    expect(await sync()).toBe('offline')
    expect(refresh).toHaveBeenCalledTimes(2)
    expect((await getAccount())?.cursor).toBe(cursor)
    expect((await tables()).meds).toEqual([])

    refresh.mockImplementation(async () => {
      await patchAccount({ keyring: { v: 1, current: 2, keys: { '1': 'data-1', '2': 'data-2' } }, keyringVersion: 2 })
      return (await getAccount()) ?? null
    })
    expect(await sync()).toBe('ok')
    expect((await tables()).meds).toHaveLength(1)
  })
})

describe('the account changes during a run', () => {
  const ways: Record<string, () => Promise<unknown>> = {
    'sign-out': clearAccount,
    'Delete all data': async () => {
      await clearAccount()
      await replaceAllData(null)
    },
    'signing in as someone else': async () => {
      await clearAccount()
      await seedAccount({ accountId: 'account-ben', token: 'token-ben' })
    },
  }

  for (const [way, change] of Object.entries(ways)) {
    for (const [moment, nth] of [['pull', 1], ['put', 1], ['put', 2]] as const) {
      it(`${way} during ${moment} ${nth} writes nothing afterwards and sends no deletion`, async () => {
        await seedAccount()
        const med = await addMed(input('Metformin'), SLOT)
        await logDose(med.id, SLOT, 'taken', NOW)
        await sync()
        await updateMed(med.id, input('Metformin XR'), NOW)
        await logDose(med.id, SLOT + 1, 'taken', NOW)
        const slotAt = SLOT + DAY_MS
        await server.write(dayPieceId(slotAt), day([makeLog({ medId: med.id, slotAt })]))

        let seen = 0
        let after: Saved | undefined
        const sentBefore = server.requests.length
        server.before = async (kind) => {
          if (kind !== moment || ++seen !== nth) return
          await change()
          after = await save()
        }
        expect(await sync()).toBe('none')
        expect(after).toBeDefined()
        expect(await save()).toEqual(after)
        expect(server.requests.length - sentBefore).toBe(moment === 'pull' ? 0 : nth)
        expect(server.meds()).toHaveLength(1)
        expect(server.logs()?.length).toBeGreaterThan(0)
      })
    }
  }
})

describe('what the screens and the reminders see', () => {
  it('never a med without its pulled logs', async () => {
    await server.write(MEDS_PIECE, medsText(makeMed({ id: 'm' })))
    for (let i = 0; i < 3; i++) {
      const slotAt = SLOT + i * DAY_MS
      await server.write(dayPieceId(slotAt), day([makeLog({ medId: 'm', slotAt })]))
    }
    server.pageSize = 1
    await seedAccount()
    const seen: string[] = []
    const watching = liveQuery(() =>
      db.transaction('r', db.meds, db.doseLogs, async () => `${await db.meds.count()} ${await db.doseLogs.count()}`),
    ).subscribe((counts) => void seen.push(counts))
    server.before = () => new Promise((resolve) => setTimeout(resolve, 10)) // time for the query between pages
    await sync()
    await vi.waitFor(() => expect(seen.at(-1)).toBe('1 3'))
    watching.unsubscribe()
    expect(new Set(seen)).toEqual(new Set(['0 0', '1 3']))
    expect(server.pulls).toBe(4)
  })

  it('queues the rules for a med from elsewhere, and the end of a snooze the merge removes', async () => {
    await setSetting('device', { deviceId: 'd', token: 't', vapidKey: 'v' })
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    const snooze = await snoozeDose(med.id, SLOT, NOW)
    await sync()
    expect(await db.outbox.count()).toBe(0)
    await server.write(DAY, day([makeLog({ medId: med.id })]))
    await sync()
    expect(await db.outbox.toArray()).toMatchObject([{ kind: 'deleteSnooze', snoozeId: snooze.id }])
    await server.write(MEDS_PIECE, medsText(med, makeMed()))
    await sync()
    expect(await db.outbox.toArray()).toMatchObject([{ kind: 'deleteSnooze' }, { kind: 'putRules' }])
  })

  it('moves the time zone alone only from the phone the reminders go to', async () => {
    const text = encodePiece({ v: 1, timeZone: 'Europe/Paris', meds: [makeMed()] })
    await server.write(MEDS_PIECE, text)
    await seedAccount()
    await sync()
    expect(server.text(MEDS_PIECE)).toBe(text)
    await setSetting('device', { deviceId: 'd', token: 't', vapidKey: 'v' })
    await sync()
    expect(decodeMeds(server.text(MEDS_PIECE))?.timeZone).toBe('Asia/Manila')
  })
})

describe('two phones in two time zones', () => {
  it('settle on one zone instead of overwriting each other', async () => {
    const on = await twoDevices()
    const phoneIn = { a: 'Asia/Manila', b: 'Europe/Paris' }
    for (const name of ['a', 'b'] as const) await on(name, () => setSetting('device', { deviceId: name, token: 't', vapidKey: 'v' }))
    await on('a', async () => {
      await addMed(input('Metformin'), SLOT)
      await sync()
    })
    const versions: number[] = []
    for (const name of ['b', 'a', 'b', 'a', 'b', 'a'] as const) {
      vi.stubEnv('TZ', phoneIn[name])
      await on(name, () => sync())
      versions.push(server.pieces.get(MEDS_PIECE)!.version)
    }
    expect(versions.at(-1)).toBeLessThanOrEqual(3)
    expect(new Set(versions.slice(2)).size).toBe(1)
  })
})

describe('what the server has seen', () => {
  it('is known after a sync, and stays behind when another device wrote in between', async () => {
    await seedAccount({ seen: undefined })
    await addMed(input('Metformin'), SLOT)
    await sync()
    expect((await getAccount())?.seen).toBe(server.seq)
    await addMed(input('Vitamin D'), SLOT)
    let done = false
    server.before = async (kind) => {
      if (kind !== 'put' || done) return
      done = true
      await server.write('day-2026-11-01', day([]))
    }
    await sync()
    expect((await getAccount())!.seen!).toBeLessThan(server.seq)
    await sync()
    expect((await getAccount())?.seen).toBe(server.seq)
  })
})

describe('requests', () => {
  it('sends at most 20 days at a time, then the meds alone', async () => {
    await seedAccount()
    const med = await addMed(input('Metformin'), SLOT)
    await db.doseLogs.bulkAdd(Array.from({ length: 45 }, (_, i) => makeLog({ medId: med.id, slotAt: SLOT + i * DAY_MS })))
    expect(await sync()).toBe('ok')
    expect(server.requests.map((puts) => puts.length)).toEqual([20, 20, 5, 1])
    expect(server.requests[3][0].id).toBe(MEDS_PIECE)
  })

  it('never shows a new med online before its doses: signal lost in between leaves them waiting', async () => {
    const on = await twoDevices()
    await on('a', async () => {
      const med = await addMed(input('Metformin'), SLOT)
      await logDose(med.id, SLOT, 'taken', NOW)
      let puts = 0
      server.before = (kind) => {
        if (kind === 'put' && ++puts === 2) throw new TypeError('offline')
      }
      expect(await sync()).toBe('offline')
    })
    server.before = () => undefined
    await on('b', async () => {
      expect(await sync()).toBe('ok')
      expect(await tables()).toEqual({ meds: [], logs: [], snoozes: [] })
    })
    await on('a', async () => expect(await sync()).toBe('ok'))
    await on('b', async () => {
      await sync()
      expect((await tables()).meds).toHaveLength(1)
      expect((await tables()).logs).toHaveLength(1)
    })
  })

  it('checks in with an empty put about every 10 minutes while nothing changes', async () => {
    await seedAccount()
    await addMed(input('Metformin'), SLOT)
    await sync()
    server.requests = []
    for (let minute = 1; minute <= 60; minute++) expect(await sync(NOW + minute * 60_000)).toBe('ok')
    expect(server.requests).toEqual(Array.from({ length: 6 }, () => []))
    expect((await getAccount())?.lastSyncAt).toBe(NOW + 60 * 60_000)
  })

  it('tells the failures apart, and deletes nothing', async () => {
    expect(await sync()).toBe('none')
    await seedAccount()
    await addMed(input('Metformin'), SLOT)
    const account = makeAccountRow()
    server.before = () => new Response(null, { status: 503 })
    expect(await sync()).toBe('offline')
    server.before = () => {
      throw new TypeError('offline')
    }
    expect(await sync()).toBe('offline')
    expect(await getAccount()).toEqual(account)
    server.before = () => new Response(null, { status: 401 })
    expect(await sync()).toBe('signedOut')
    expect(await getAccount()).toEqual({ ...account, state: 'signedOut' })
    expect((await tables()).meds).toHaveLength(1)
    const { pulls } = server
    expect(await sync()).toBe('signedOut')
    expect(server.pulls).toBe(pulls)
  })
})
