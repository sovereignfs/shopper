import { SIGNED_IN_CACHE, SIGNED_IN_PATH } from './sw/shared';

/**
 * Who is signed in on this device, kept **on the device** so that the shell can open Shopper with no server to ask (DESIGN.md §16.11). It is the
 * person's id, name and address, and how they are shown and dates written for them: what the account menu shows and which working copy to open. It is
 * written by every signed-in page the server renders, read only by the shell, and **removed when the person signs out** (`leaveDevice`), as the working
 * copy is, or when the server says the session has ended (`forgetSignIn`). It is never in the service worker's cache, nor in any page the worker keeps:
 * those hold nothing of a person. The worker is only told that someone is signed in (`markSignedIn`), which is what lets it open the shell at once.
 */
export const IDENTITY_KEY = 'shopper.me';

export interface Identity {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly picture?: string | undefined;
  readonly locale?: string | undefined;
  readonly timeZone?: string | undefined;
}

const OPTIONAL = ['picture', 'locale', 'timeZone'] as const;

/** Reads what a stored value says, or nothing for anything that is not exactly an identity. */
export function parseIdentity(text: string | null): Identity | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const { id, name, email } = value as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      id === '' ||
      typeof name !== 'string' ||
      typeof email !== 'string'
    )
      return null;
    const extra: Partial<Record<(typeof OPTIONAL)[number], string>> = {};
    for (const key of OPTIONAL) {
      const each = (value as Record<string, unknown>)[key];
      if (typeof each === 'string' && each !== '') extra[key] = each;
    }
    return { id, name, email, ...extra };
  } catch {
    return null;
  }
}

export function rememberIdentity(identity: Identity): void {
  try {
    window.localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // Storage that is full or blocked: the shell then has no one to open for, and says to sign in.
  }
}

/** Tells the worker that someone is signed in here. Without a cache (no secure context) there is no worker to tell. */
export async function markSignedIn(): Promise<void> {
  try {
    const marks = await window.caches.open(SIGNED_IN_CACHE);
    await marks.put(SIGNED_IN_PATH, new Response(''));
  } catch {
    // The worker then asks the server first, as it does for a visitor.
  }
}

async function unmarkSignedIn(): Promise<void> {
  try {
    await window.caches.delete(SIGNED_IN_CACHE);
  } catch {
    // Nothing was there to take away.
  }
}

/**
 * The server says the session has ended: **the device shows nothing of the person until they sign in again** (DESIGN.md §12.10), and the next page is
 * asked of the server. The working copy, its outbox and what is needed to encrypt it stay, for the same account.
 */
export async function forgetSignIn(): Promise<void> {
  try {
    window.localStorage.removeItem(IDENTITY_KEY);
  } catch {
    // Nothing to remove from.
  }
  await unmarkSignedIn();
}

export function readIdentity(): Identity | null {
  try {
    return parseIdentity(window.localStorage.getItem(IDENTITY_KEY));
  } catch {
    return null;
  }
}

export async function forgetIdentity(): Promise<void> {
  try {
    const who = readIdentity();
    window.localStorage.removeItem(IDENTITY_KEY);
    window.localStorage.removeItem(KEY_SOURCE_KEY);
    // Which of the account's households have moved (RFC 0001, `src/keys/transport.ts`).
    if (who) window.localStorage.removeItem(`shopper.encrypted.${who.id}`);
    // The apps core listed for the account, for the launcher, and when (`src/frame/launcher-apps.ts`).
    if (who) window.localStorage.removeItem(`shopper.apps.${who.id}`);
    if (who) window.localStorage.removeItem(`shopper.apps-asked.${who.id}`);
    // When core was last asked about the session (`src/local/react.tsx`).
    if (who) window.localStorage.removeItem(`shopper.core-check.${who.id}`);
  } catch {
    // Nothing to remove from.
  }
  await unmarkSignedIn();
}

/**
 * Where the account's key comes from (RFC 0001, `PageKeySource`), kept beside who is signed in so that the offline shell can open the key once there is
 * a network again. It names a way to the key, never the key: core's address and the app's client id, or the vault's id and the address the password is
 * derived with. Removed at sign-out with the rest.
 */
export const KEY_SOURCE_KEY = 'shopper.keys';

export function rememberKeySource(source: unknown): void {
  try {
    if (source === undefined) window.localStorage.removeItem(KEY_SOURCE_KEY);
    else window.localStorage.setItem(KEY_SOURCE_KEY, JSON.stringify(source));
  } catch {
    // Storage that is full or blocked: the shell then holds the sync until a signed-in page has opened the key.
  }
}

export function readKeySource(): unknown {
  try {
    const text = window.localStorage.getItem(KEY_SOURCE_KEY);
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}
