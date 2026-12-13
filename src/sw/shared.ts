/** What the service worker (`source.ts`) and the pages share, with nothing of the worker's package in it, so that a page's bundle does not carry it. */
export const SYNC_TAG = 'shopper-sync';
export const SYNC_MESSAGE = 'shopper-sync';

/**
 * Where a page tells the worker that someone is signed in on this device: one entry, in a cache of its own that a new build's worker does not clear
 * (its name does not begin with the shell's). It holds nothing of anyone, only that it is there. Written by a signed-in page, removed at sign-out and
 * when the server says the session has ended (`src/identity.ts`).
 */
export const SIGNED_IN_CACHE = 'shopper-signed-in';
export const SIGNED_IN_PATH = '/__signed-in';

/**
 * The signed-in addresses the shell answers with no network (DESIGN.md §16.11), as regular expression sources: the front address and `/home` (the last
 * list), a list and its settings, shopping mode, Inventory and loyalty cards (the grid and one card). **Settings of the account, sign-in and the API are not here**: they are read from the server, and
 * with no network the shell says they need a connection.
 */
export const SHELL_ADDRESSES: readonly string[] = [
  '^\\/(home)?$',
  '^\\/l\\/[0-9a-f-]{36}(\\/settings)?$',
  '^\\/shop$',
  '^\\/inventory$',
  '^\\/cards$',
  '^\\/cards\\/[0-9a-f-]{36}$',
];

const SHELL_PATTERNS = SHELL_ADDRESSES.map((source) => new RegExp(source));

/** Whether the shell, opened at `pathname` with no network, has a screen for it; otherwise it says the page needs a connection. */
export function answersOffline(pathname: string): boolean {
  return SHELL_PATTERNS.some((pattern) => pattern.test(pathname));
}
