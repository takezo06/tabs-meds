import { ACCOUNT_LIMITS } from '@tabs-meds/shared'
import type { LinkView, RemoveCaretakerRequest, SearchResponse, Sealed } from '@tabs-meds/shared'

// In every link the owner is the person being watched. A link holds the owner's keyring sealed for
// the caretaker, and `accounts.keyring_version` says which keyring is current. Each statement that
// stores one checks that version itself, so a grant made from an old keyring never gets in.

/** The owner's keyring sealed for one caretaker, and the version it was made from. */
export interface Grant { sealedKeyring: Sealed; keyringVersion: number }

interface LinkRow {
  id: string
  owner_id: string
  started_by: 'owner' | 'caretaker'
  status: 'pending' | 'active'
  sealed_keyring: string | null
  alerts: number
  created_at: number
  other_id: string
  other_username: string
  other_public_key: string
  other_last_sync_at: number | null
}

/** My links (?1), each with the account on the other side. */
const MY_LINKS = `
  SELECT l.id, l.owner_id, l.started_by, l.status, l.sealed_keyring, l.alerts, l.created_at,
         x.id AS other_id, x.username AS other_username, x.public_key AS other_public_key, x.last_sync_at AS other_last_sync_at
  FROM links l JOIN accounts x ON x.id = CASE WHEN l.owner_id = ?1 THEN l.caretaker_id ELSE l.owner_id END
  WHERE (l.owner_id = ?1 OR l.caretaker_id = ?1)`

/** Only an active caretaker gets the keyring and the last sync, and only of the person they care for. */
function toView(row: LinkRow, me: string): LinkView {
  const iAmOwner = row.owner_id === me
  return {
    linkId: row.id,
    role: iAmOwner ? 'caretaker' : 'person',
    accountId: row.other_id,
    username: row.other_username,
    publicKey: row.other_public_key,
    status: row.status,
    startedBy: (row.started_by === 'owner') === iAmOwner ? 'me' : 'them',
    alerts: row.alerts === 1,
    createdAt: row.created_at,
    ...(!iAmOwner && row.status === 'active' && row.sealed_keyring !== null
      ? { sealedKeyring: row.sealed_keyring, lastSyncAt: row.other_last_sync_at }
      : {}),
  }
}

const oneOfMine = (db: D1Database, me: string, linkId: string) => db.prepare(`${MY_LINKS} AND l.id = ?2`).bind(me, linkId)

/** The account with exactly this username. */
export async function findAccount(db: D1Database, username: string): Promise<SearchResponse | null> {
  return db
    .prepare('SELECT id AS accountId, username, public_key AS publicKey FROM accounts WHERE username = ?')
    .bind(username)
    .first<SearchResponse>()
}

export async function listLinks(db: D1Database, me: string): Promise<LinkView[]> {
  const { results } = await db.prepare(`${MY_LINKS} ORDER BY l.created_at, l.id`).bind(me).all<LinkRow>()
  return results.map((row) => toView(row, me))
}

/** One of my links, or null when it does not exist or is not mine. */
export async function findLink(db: D1Database, me: string, linkId: string): Promise<LinkView | null> {
  const row = await oneOfMine(db, me, linkId).first<LinkRow>()
  return row && toView(row, me)
}

/**
 * Creates a pending link from me to `otherId`. With a grant I am the owner; without one I am the
 * caretaker. The keyring version, both limits and the one-link-per-direction rule are decided in
 * the INSERT. The reason for a refusal is read in the same transaction.
 */
export async function createLink(
  db: D1Database,
  me: string,
  otherId: string,
  grant: Grant | null,
  now: number,
): Promise<LinkView | 'missing' | 'exists' | 'conflict' | 'limit'> {
  const id = crypto.randomUUID()
  const [ownerId, caretakerId] = grant ? [me, otherId] : [otherId, me]
  const version = grant?.keyringVersion ?? null
  const [, created, state] = await db.batch([
    db
      .prepare(
        `INSERT INTO links (id, owner_id, caretaker_id, started_by, status, sealed_keyring, alerts, created_at)
         SELECT ?1, o.id, c.id, ?4, 'pending', ?5, 0, ?6
         FROM accounts o, accounts c
         WHERE o.id = ?2 AND c.id = ?3
           AND (?7 IS NULL OR o.keyring_version = ?7)
           AND (SELECT COUNT(*) FROM links WHERE owner_id = ?2) < ?8
           AND (SELECT COUNT(*) FROM links WHERE caretaker_id = ?3) < ?9
         ON CONFLICT (owner_id, caretaker_id) DO NOTHING`,
      )
      .bind(
        id, ownerId, caretakerId, grant ? 'owner' : 'caretaker', grant?.sealedKeyring ?? null, now, version,
        ACCOUNT_LIMITS.maxCaretakers, ACCOUNT_LIMITS.maxPeople,
      ),
    oneOfMine(db, me, id),
    db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM links WHERE owner_id = ?1 AND caretaker_id = ?2) AS linked,
                (?3 IS NULL OR o.keyring_version = ?3) AS current
         FROM accounts o, accounts c WHERE o.id = ?1 AND c.id = ?2`,
      )
      .bind(ownerId, caretakerId, version),
  ])
  const row = created!.results[0] as LinkRow | undefined
  if (row) return toView(row, me)

  const why = state!.results[0] as { linked: number; current: number } | undefined
  if (!why) return 'missing'
  if (why.linked) return 'exists'
  return why.current ? 'limit' : 'conflict'
}

/**
 * Makes a pending link active, for the side that did not start it: the owner with a grant, or the
 * caretaker without one, on the grant the owner stored when starting. 'conflict' means the link is
 * still waiting but the grant is out of date.
 */
export async function acceptLink(db: D1Database, me: string, linkId: string, grant: Grant | null): Promise<LinkView | 'missing' | 'conflict'> {
  const update = grant
    ? db
        .prepare(
          `UPDATE links SET status = 'active', sealed_keyring = ?3
           WHERE id = ?1 AND owner_id = ?2 AND started_by = 'caretaker' AND status = 'pending'
             AND (SELECT keyring_version FROM accounts WHERE id = ?2) = ?4
           RETURNING id`,
        )
        .bind(linkId, me, grant.sealedKeyring, grant.keyringVersion)
    : db
        .prepare(
          `UPDATE links SET status = 'active'
           WHERE id = ?1 AND caretaker_id = ?2 AND started_by = 'owner' AND status = 'pending' AND sealed_keyring IS NOT NULL
           RETURNING id`,
        )
        .bind(linkId, me)
  const [updated, after] = await db.batch([update, oneOfMine(db, me, linkId)])
  const row = after!.results[0] as LinkRow | undefined
  if (!row) return 'missing'
  if (updated!.results.length > 0) return toView(row, me)
  return row.status === 'pending' ? 'conflict' : 'missing'
}

/** Alerts are the watched person's choice, per active caretaker. False when I am not that person. */
export async function setLinkAlerts(db: D1Database, me: string, linkId: string, alerts: boolean): Promise<boolean> {
  const { results } = await db
    .prepare(`UPDATE links SET alerts = ? WHERE id = ? AND owner_id = ? AND status = 'active' RETURNING id`)
    .bind(alerts ? 1 : 0, linkId, me)
    .all()
  return results.length > 0
}

/**
 * Removes one of my active caretakers and moves everyone who stays to a new keyring, or changes
 * nothing. The first statement takes the whole decision: when the version is not the current one,
 * the link is not my active caretaker, or the grants are not exactly the links that stay, it sets
 * `keyring_version` to NULL, which the column refuses, and D1 rolls the batch back. A check before
 * the batch would miss a link that another of my devices adds in between.
 * `grants` must not name a link twice.
 */
export async function removeCaretaker(
  db: D1Database,
  me: string,
  linkId: string,
  { keyringVersion, sealedKeyring, grants }: RemoveCaretakerRequest,
): Promise<'removed' | 'missing' | 'conflict'> {
  // The links that stay and hold a grant: active ones, and pending ones I started.
  const staying = `SELECT COUNT(*) FROM links WHERE owner_id = ?1 AND id <> ?2 AND (status = 'active' OR started_by = 'owner')`
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE accounts SET sealed_keyring = ?4, keyring_version = CASE
             WHEN keyring_version = ?3
              AND EXISTS (SELECT 1 FROM links WHERE id = ?2 AND owner_id = ?1 AND status = 'active')
              AND (${staying}) = ?6
              AND (${staying} AND id IN (SELECT value FROM json_each(?5))) = ?6
             THEN keyring_version + 1 ELSE NULL END
           WHERE id = ?1`,
        )
        .bind(me, linkId, keyringVersion, sealedKeyring, JSON.stringify(grants.map((g) => g.linkId)), grants.length),
      ...grants.map((g) => db.prepare('UPDATE links SET sealed_keyring = ? WHERE id = ? AND owner_id = ?').bind(g.sealedKeyring, g.linkId, me)),
      db.prepare('DELETE FROM links WHERE id = ? AND owner_id = ?').bind(linkId, me),
    ])
    return 'removed'
  } catch (error) {
    if (!String(error).includes('NOT NULL constraint failed: accounts.keyring_version')) throw error
  }
  const mine = await db.prepare('SELECT 1 FROM links WHERE id = ? AND owner_id = ?').bind(linkId, me).first()
  return mine ? 'conflict' : 'missing'
}

/**
 * Cancels or declines a pending link, or lets the caretaker stop. 'conflict' is an owner's active
 * caretaker: that has to go through `removeCaretaker`, which also changes the key.
 */
export async function deleteLink(db: D1Database, me: string, linkId: string): Promise<'deleted' | 'missing' | 'conflict'> {
  const { results } = await db
    .prepare(`DELETE FROM links WHERE id = ?1 AND (caretaker_id = ?2 OR (owner_id = ?2 AND status = 'pending')) RETURNING id`)
    .bind(linkId, me)
    .all()
  if (results.length > 0) return 'deleted'
  const mine = await db.prepare('SELECT 1 FROM links WHERE id = ? AND owner_id = ?').bind(linkId, me).first()
  return mine ? 'conflict' : 'missing'
}
