import { needsCoreCheck } from '@sovereignfs/auth/core';

/**
 * **When a session that came from core is checked against it again** (DESIGN.md §15.1): once it has gone without a check for as long as a session lasts,
 * a week. Until then Shopper asks core nothing about it: an app opens and syncs on its own session, and core ends sessions itself by its notices (a
 * sign-out there, an account deleted). This is for a notice that never arrived.
 *
 * `needsCoreCheck` has the package's hour built in (auth.md §8), so it is asked as of that much less than the week ago.
 */
export const CORE_CHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const PACKAGE_WAITS_MS = 60 * 60 * 1000;

export function coreCheckDue(
  store: Parameters<typeof needsCoreCheck>[0],
  sessionId: string,
  now: number = Date.now(),
): Promise<boolean> {
  return needsCoreCheck(store, sessionId, now - (CORE_CHECK_AFTER_MS - PACKAGE_WAITS_MS));
}
