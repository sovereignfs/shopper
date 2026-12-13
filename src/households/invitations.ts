import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { KeyRing } from '../crypto/keys';
import type { Database } from '../db/client';
import { dbAll, dbGet, transaction } from '../db/exec';
import { appTable } from '../db/tables';
import { listAdminOf, onList } from '../access/membership';
import { type Limits } from '../limits/config';
import { limitSentence } from '../limits/limits';
import { personById, personOfAccount } from '../people/people';
import { stampList } from '../lists/members';
import { enqueuePush } from '@sovereignfs/push';
import { pushStore } from '../push/store';
import { joinCard } from './card-join';

/**
 * **Invitations by link** (DESIGN.md §7.3). People join a household only by accepting, never by being added. In 0.1.0 an invitation is a link and nothing
 * else: a random token of 32 bytes, **stored only as its hash**, compared in constant time, valid for 14 days, single-use, revocable by whoever made it
 * or by an Admin, at most 20 live in a household. Whoever holds the link can accept it.
 *
 * The permission is in each statement (§5.2): making one is `memberOf` in the same `INSERT`, revoking is the creator-or-Admin condition in the same
 * `UPDATE`, and accepting claims the invitation, checks the limits and adds the member **in one transaction**, so a link cannot be used twice, a limit
 * cannot be passed by two at once, and a refusal leaves the link unused. Nothing here is logged with a token or a name.
 */
export const INVITATION_DAYS = 14;
export const INVITATION_TTL_MS = INVITATION_DAYS * 24 * 60 * 60 * 1000;
/** Live invitations a household may have at once. */
export const MAX_LIVE_INVITATIONS = 20;

/** A token is 32 bytes as base64url: 43 characters. Anything else is not one, and is the same page as one that is not there. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** Whether two hex hashes are equal, in constant time. */
function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type Made =
  | { readonly ok: true; readonly id: string; readonly token: string; readonly expiresAt: number }
  | { readonly ok: false; readonly refused: string };

/**
 * Makes an invitation for a household the account is in, and returns its token **once**: only the hash is kept, so the link cannot be shown again. The
 * membership and the count of live invitations are conditions of the one statement that inserts it.
 */
export async function createInvitation(
  database: Database,
  input: {
    household: string;
    /** The list the link is to (RFC 0004): whoever accepts it joins this list and no other. */
    list: string;
    accountId: string;
    personId: string;
    now: number;
    /** A moved household's keyring, wrapped by the inviter's browser under the link's secret (RFC 0001); none for a household still sealed. */
    wrappedKey?: string | undefined;
  },
): Promise<Made> {
  const { household, list, accountId, personId, now, wrappedKey } = input;
  // What expired links held of a household's keys goes, so that nothing waits on the server for a link nobody can use.
  await dbAll(
    database,
    sql`UPDATE ${appTable(database, 'invitation')} SET wrapped_key = NULL
        WHERE household_id = ${household} AND wrapped_key IS NOT NULL AND expires_at <= ${now} RETURNING id`,
  );
  // A moved household's link carries its keys, or whoever joins could open none of it; a sealed one's carries none.
  const state = await dbGet<{ encryption: string }>(
    database,
    sql`SELECT encryption FROM ${appTable(database, 'household')} WHERE id = ${household} AND ${onList(database, list, accountId)}`,
  );
  if (state && (state.encryption === 'encrypted') !== (wrappedKey !== undefined))
    return {
      ok: false,
      refused:
        state.encryption === 'encrypted'
          ? 'This list is encrypted, and this page could not give the link its key. Reload it and try again.'
          : 'This list is not encrypted yet: reload the page and try again.',
    };
  const id = crypto.randomUUID();
  const token = newToken();
  const expiresAt = now + INVITATION_TTL_MS;
  const table = appTable(database, 'invitation');
  const made = await dbAll<{ id: string }>(
    database,
    sql`INSERT INTO ${table} (id, household_id, list_id, token_hash, created_by, created_at, expires_at, wrapped_key)
        SELECT ${id}, ${household}, ${list}, ${hashToken(token)}, ${personId}, CAST(${now} AS BIGINT), CAST(${expiresAt} AS BIGINT), ${wrappedKey ?? null}
        WHERE ${onList(database, list, accountId)}
          AND EXISTS (SELECT 1 FROM ${appTable(database, 'list')} WHERE id = ${list} AND household_id = ${household})
          AND (SELECT COUNT(*) FROM ${table} WHERE list_id = ${list} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}) < ${MAX_LIVE_INVITATIONS}
        RETURNING id`,
  );
  if (made.length === 0)
    return {
      ok: false,
      refused: `A list can have ${MAX_LIVE_INVITATIONS} links waiting at once, and this one has them. Revoke one that is not needed, or wait for one to be used.`,
    };
  return { ok: true, id, token, expiresAt };
}

/** Revokes a live invitation: by whoever made it, or by an Admin of the household, as one statement. `false` for anything else, which reads as not found. */
export async function revokeInvitation(
  database: Database,
  input: {
    household: string;
    list: string;
    accountId: string;
    personId: string;
    invitation: string;
    now: number;
  },
): Promise<boolean> {
  const { household, list, accountId, personId, invitation, now } = input;
  const table = appTable(database, 'invitation');
  const done = await dbAll<{ id: string }>(
    database,
    sql`UPDATE ${table} SET revoked_at = ${now}, wrapped_key = NULL
        WHERE id = ${invitation} AND household_id = ${household} AND list_id = ${list}
          AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
          AND ${onList(database, list, accountId)}
          AND (created_by = ${personId} OR ${listAdminOf(database, list, accountId)})
        RETURNING id`,
  );
  return done.length > 0;
}

export interface LiveInvitation {
  readonly id: string;
  /** The person who made it, by name. */
  readonly by: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  /** Whether the reader may revoke it: they made it, or they are an Admin. */
  readonly canRevoke: boolean;
}

/** The household's live invitations, for a member of it; empty for anyone else. A link is never in the answer: only its hash is stored. */
export async function liveInvitations(
  database: Database,
  ring: KeyRing,
  input: { household: string; list: string; accountId: string; now: number },
): Promise<LiveInvitation[]> {
  const { household, list, accountId, now } = input;
  const table = appTable(database, 'invitation');
  const rows = await dbAll<{
    id: string;
    created_by: string;
    created_at: number | string;
    expires_at: number | string;
    mine: number | boolean;
    admin: number | boolean;
  }>(
    database,
    sql`SELECT i.id, i.created_by, i.created_at, i.expires_at,
               (i.created_by = (SELECT id FROM ${appTable(database, 'person')} WHERE account_id = ${accountId})) AS mine,
               ${listAdminOf(database, list, accountId)} AS admin
        FROM ${table} i
        WHERE i.household_id = ${household} AND i.list_id = ${list} AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ${now}
          AND ${onList(database, list, accountId)}
        ORDER BY i.created_at, i.id`,
  );
  const out: LiveInvitation[] = [];
  for (const row of rows) {
    const by = await personById(database, ring, row.created_by);
    out.push({
      id: row.id,
      by: by?.name ?? '',
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      canRevoke: Boolean(row.mine) || Boolean(row.admin),
    });
  }
  return out;
}

export interface Preview {
  /** What the link is to: a list (RFC 0004) or a loyalty card (RFC 0007). The one thing of it the page says besides who invited, since it is what joining gives. */
  readonly kind: 'list' | 'card';
  /** Who made the link: the page says whose list it is by them, since a list's name may be one the server cannot read (RFC 0004). */
  readonly invitedBy: string;
  /** Whether the household has moved (RFC 0001): then joining needs the link whole, its secret after `#` included. */
  readonly encrypted: boolean;
}

/**
 * What the invitation page may say of a link: who invited and whether it is to a list or a card, **and nothing else** (no group is named, RFC 0004; no shop, nor name of a list). `null` for a link that is
 * not live, whatever the reason (unknown, expired, used or revoked), so that the page says one thing for all of them.
 */
export async function previewInvitation(
  database: Database,
  ring: KeyRing,
  token: string,
  now: number,
): Promise<Preview | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  const table = appTable(database, 'invitation');
  const row = await dbGet<{
    token_hash: string;
    created_by: string;
    household_id: string;
    card_id: string | null;
    encryption: string;
  }>(
    database,
    sql`SELECT i.token_hash, i.created_by, i.household_id, i.card_id, h.encryption
        FROM ${table} i JOIN ${appTable(database, 'household')} h ON h.id = i.household_id
        WHERE i.token_hash = ${hash} AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ${now}`,
  );
  if (!row || !sameHash(row.token_hash, hash)) return null;
  const inviter = await personById(database, ring, row.created_by);
  return {
    kind: row.card_id ? 'card' : 'list',
    invitedBy: inviter?.name ?? '',
    // A card's link always carries its keys: a card is encrypted whatever its group (§7.7).
    encrypted: row.card_id !== null || row.encryption === 'encrypted',
  };
}

export type Accepted =
  | {
      readonly status: 'joined';
      readonly household: string;
      /** The list joined (RFC 0004): what the link's keyring is bound to. */
      readonly list: string;
      /** The person who joined, and the list's keyring as the link wrapped it, given once and then gone (RFC 0001). */
      readonly person: string;
      readonly wrappedKey: string | null;
    }
  /** The person is already on the list: nothing changed, and the link is still unused. */
  | { readonly status: 'already'; readonly household: string; readonly list: string }
  /**
   * A link to a card (RFC 0007), joined or already on: the card and nothing else of its group, and the card's keyring as the link wrapped it, given once and then gone. The same page and the same door
   * take both kinds of link; a card's answer names `card` where a list's names `list`.
   */
  | {
      readonly status: 'joined';
      readonly household: string;
      readonly card: string;
      readonly person: string;
      readonly wrappedKey: string | null;
    }
  | { readonly status: 'already'; readonly household: string; readonly card: string }
  /** Unknown, expired, used or revoked: one answer. */
  | { readonly status: 'invalid' }
  | { readonly status: 'refused'; readonly message: string };

class Invalid extends Error {}
class Already extends Error {
  constructor(
    readonly household: string,
    readonly list: string,
    /** Set when the link was to a card: the answer then names the card and no list. */
    readonly card?: string,
  ) {
    super('already a member');
  }
}
class Refused extends Error {}

/**
 * Accepts an invitation as the person of an account: **one transaction** that claims the link (so a second acceptance finds none), refuses a person who is
 * already in, and adds the member in a statement that carries both limits. Any refusal rolls the claim back, so the link is still good. A person who left
 * the household and joins again has the same row back, as a Member.
 */
export async function acceptInvitation(
  database: Database,
  ring: KeyRing,
  input: { token: string; accountId: string; limits: Limits; now: number },
): Promise<Accepted> {
  const { token, accountId, limits, now } = input;
  if (!TOKEN_PATTERN.test(token)) return { status: 'invalid' };
  const hash = hashToken(token);
  try {
    return await transaction(database, async (tx) => {
      const person = await personOfAccount(tx, ring, accountId);
      if (!person) throw new Invalid();
      const invitation = appTable(tx, 'invitation');
      const member = appTable(tx, 'list_member');
      // What the link carries of the household's keys is read before the claim empties it: given to the one who joins, and to nobody after.
      const carried = await dbGet<{ wrapped_key: string | null }>(
        tx,
        sql`SELECT wrapped_key FROM ${invitation}
            WHERE token_hash = ${hash} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}`,
      );
      const claimed = await dbGet<{
        household_id: string;
        list_id: string | null;
        card_id: string | null;
        token_hash: string;
      }>(
        tx,
        sql`UPDATE ${invitation} SET accepted_by = ${person.id}, accepted_at = ${now}, wrapped_key = NULL
            WHERE token_hash = ${hash} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
            RETURNING household_id, list_id, card_id, token_hash`,
      );
      if (!claimed || !sameHash(claimed.token_hash, hash)) throw new Invalid();
      const household = claimed.household_id;
      // A link is to a list or to a card, never both and never neither.
      if (claimed.card_id && !claimed.list_id) {
        const card = claimed.card_id;
        const joined = await joinCard(tx, ring, {
          household,
          card,
          person: { id: person.id, name: person.name },
          accountId,
          limits,
          now,
        });
        if (joined.status === 'already') throw new Already(household, '', card);
        if (joined.status === 'gone') throw new Invalid();
        if (joined.status === 'refused') throw new Refused(joined.message);
        return {
          status: 'joined' as const,
          household,
          card,
          person: person.id,
          wrappedKey: carried?.wrapped_key ?? null,
        };
      }
      if (!claimed.list_id || claimed.card_id) throw new Invalid();
      // The list the link is to, and no other (RFC 0004).
      const list = claimed.list_id;

      const already = await dbGet<{ id: string }>(
        tx,
        sql`SELECT id FROM ${member} WHERE list_id = ${list} AND person_id = ${person.id} AND left_at IS NULL`,
      );
      if (already) throw new Already(household, list);

      const stepped = await dbGet<{ seq: number | string }>(
        tx,
        sql`UPDATE ${appTable(tx, 'household')} SET seq = seq + 1, updated_at = ${now} WHERE id = ${household} RETURNING seq`,
      );
      if (!stepped) throw new Invalid();
      const seq = Number(stepped.seq);
      const added = await dbAll<{ id: string }>(
        tx,
        sql`INSERT INTO ${member} (id, household_id, list_id, person_id, role, joined_at, left_at, seq)
            SELECT ${crypto.randomUUID()}, ${household}, ${list}, ${person.id}, 'member', CAST(${now} AS BIGINT), NULL, ${seq}
            WHERE EXISTS (SELECT 1 FROM ${appTable(tx, 'list')} WHERE id = ${list} AND household_id = ${household} AND deleted_at IS NULL)
              AND (SELECT COUNT(*) FROM ${member} WHERE list_id = ${list} AND left_at IS NULL) < ${limits.householdMembers}
              AND (SELECT COUNT(DISTINCT m.household_id) FROM ${member} m JOIN ${appTable(tx, 'person')} p ON p.id = m.person_id
                   WHERE p.account_id = ${accountId} AND m.left_at IS NULL) < ${limits.accountHouseholds}
            ON CONFLICT (list_id, person_id) DO UPDATE
              SET left_at = NULL, role = 'member', joined_at = excluded.joined_at, seq = excluded.seq
            RETURNING id`,
      );
      if (added.length === 0) {
        // A list deleted since the link was made: the link is as dead as one revoked.
        const there = await dbGet<{ id: string }>(
          tx,
          sql`SELECT id FROM ${appTable(tx, 'list')} WHERE id = ${list} AND household_id = ${household} AND deleted_at IS NULL`,
        );
        if (!there) throw new Invalid();
        const members = await dbGet<{ n: number | string }>(
          tx,
          sql`SELECT COUNT(*) AS n FROM ${member} WHERE list_id = ${list} AND left_at IS NULL`,
        );
        throw new Refused(
          Number(members?.n ?? 0) >= limits.householdMembers
            ? limitSentence('householdMembers', limits.householdMembers)
            : limitSentence('accountHouseholds', limits.accountHouseholds),
        );
      }
      // The list's rows are stamped at this join, so that a device whose cursor for the group is past them pulls them (RFC 0004, "Sync").
      await stampList(tx, household, list, seq);
      // The list's other people hear of it on their devices (RFC 0002), queued in this transaction: who joined, never the list's name.
      const others = await dbAll<{ account_id: string }>(
        tx,
        sql`SELECT p.account_id FROM ${member} m JOIN ${appTable(tx, 'person')} p ON p.id = m.person_id
            WHERE m.list_id = ${list} AND m.left_at IS NULL AND p.account_id IS NOT NULL AND p.account_id <> ${accountId}`,
      );
      const store = pushStore(tx, ring);
      for (const other of others)
        await enqueuePush(store, {
          account: other.account_id,
          message: {
            title: `${person.name || 'Someone'} joined a list you share`,
            path: '/',
            tag: `joined-${household}`,
            kind: 'member_joined',
          },
          now,
        });
      return {
        status: 'joined' as const,
        household,
        list,
        person: person.id,
        wrappedKey: carried?.wrapped_key ?? null,
      };
    });
  } catch (error) {
    if (error instanceof Invalid) return { status: 'invalid' };
    if (error instanceof Already)
      return error.card
        ? { status: 'already', household: error.household, card: error.card }
        : { status: 'already', household: error.household, list: error.list };
    if (error instanceof Refused) return { status: 'refused', message: error.message };
    throw error;
  }
}
