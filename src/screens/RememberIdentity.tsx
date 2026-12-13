'use client';

import { useEffect } from 'react';
import { markSignedIn, rememberIdentity, rememberKeySource } from '../identity';
import type { PageKeySource } from '../keys/keys';

/**
 * Keeps who is signed in on this device, for the shell that opens it from then on without asking the server, and tells the worker so (`src/identity.ts`).
 * Draws nothing.
 */
export function RememberIdentity({
  accountId,
  name,
  email,
  picture,
  locale,
  timeZone,
  keys,
}: {
  accountId: string;
  name: string;
  email: string;
  picture?: string | undefined;
  locale?: string | undefined;
  timeZone?: string | undefined;
  /** Where the account's key comes from, for the shell too (RFC 0001). */
  keys?: PageKeySource | undefined;
}) {
  useEffect(() => {
    rememberIdentity({ id: accountId, name, email, picture, locale, timeZone });
    void markSignedIn();
  }, [accountId, name, email, picture, locale, timeZone]);
  useEffect(() => rememberKeySource(keys), [keys]);
  return null;
}
