import type { LocalDatabase } from './db';
import type { IdentityRecord } from './rows';

/**
 * **Identity persistence** (task 0003): who is signed in on this device, kept in IndexedDB so the offline shell can open without a connection. This is
 * the one copy of the truth: `src/identity.ts` reads it when the shell opens, and writes it when a signed-in page mounts.
 */

/** The one record of identity in the store. */
export const IDENTITY_KEY = 'current';

/**
 * Converts an Identity (with 'id' property) to IdentityRecord (with 'accountId' property).
 */
function identityToRecord(identity: { id: string; name: string; email: string }): IdentityRecord {
  return { accountId: identity.id, name: identity.name, email: identity.email };
}

/**
 * Saves who is signed in on this device, in IndexedDB (task 0003). Overwrites any previous identity.
 */
export async function rememberIdentityInDb(
  db: LocalDatabase,
  identity: { id: string; name: string; email: string },
): Promise<void> {
  await db.put('identity', identityToRecord(identity));
}

/**
 * Reads who is signed in on this device from IndexedDB (task 0003). Returns null if there is no identity or the database is not open.
 */
export async function readIdentityFromDb(
  accountId: string,
): Promise<{ id: string; name: string; email: string } | null> {
  try {
    const db = await import('./db').then((m) => m.openLocal(accountId));
    try {
      const record = await db.get('identity', IDENTITY_KEY);
      if (record) return { id: record.accountId, name: record.name, email: record.email };
      return null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Removes identity from IndexedDB (task 0003). Called when the account signs out.
 */
export async function forgetIdentityFromDb(accountId: string): Promise<void> {
  try {
    const db = await import('./db').then((m) => m.openLocal(accountId));
    try {
      await db.delete('identity', IDENTITY_KEY);
    } finally {
      db.close();
    }
  } catch {
    // Database might not exist (e.g., first account) or be inaccessible
  }
}
