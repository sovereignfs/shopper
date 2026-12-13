/**
 * **Going through core from the device** (DESIGN.md §15.1): the sync was told core is to be asked about the session. The browser goes there with
 * `prompt=none` and comes back to the address it left, renewed while the person is still signed in at core, or to sign-in when not. **Only when the
 * device says it is online, and no more than once an hour:** with core out of reach the person lands on a page the browser makes, and what they come back
 * to must stay theirs to use.
 */
const AGAIN_AFTER_MS = 60 * 60 * 1000;

export interface CoreCheckPage {
  readonly online: boolean;
  readonly address: string;
  readonly now: number;
  go(to: string): void;
}

const browser = (): CoreCheckPage => ({
  online: navigator.onLine,
  address: `${window.location.pathname}${window.location.search}`,
  now: Date.now(),
  go: (to) => window.location.assign(to),
});

export function goThroughCore(
  accountId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  page: CoreCheckPage = browser(),
): void {
  // With nowhere to remember that it was tried, it could not be kept to once an hour.
  if (!page.online || !storage) return;
  const key = `shopper.core-check.${accountId}`;
  if (page.now - Number(storage.getItem(key) ?? 0) < AGAIN_AFTER_MS) return;
  try {
    storage.setItem(key, String(page.now));
  } catch {
    return;
  }
  page.go(`/api/auth/sign-in/sovereign?prompt=none&returnTo=${encodeURIComponent(page.address)}`);
}
