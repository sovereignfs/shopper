import { coreCheckDue } from '../auth/core-check';
import { getAuth } from '../auth/server';
import { readSession } from '@sovereignfs/auth/server';
import { getConfig } from '../config/current';
import { getAuthStore } from '../db/boot';
import { sameOrigin } from './origin';

/**
 * **A route for a signed-in account** (DESIGN.md §5.2, §21): the session is found first, a request that changes something is accepted only from a page of
 * this app (`Origin`, `src/access/origin.ts`), and the handler is given the account id and nothing it could use to act for another. With no sign-in at all
 * the route is not there. The handler's statements carry the permission themselves; this is the door, not the permission.
 *
 * A session that came from core and is due to be checked there again (`src/auth/core-check.ts`) is refused as `core_check`, which the device answers by
 * going through core: a route cannot send a person there itself.
 */
export interface AccountRequest {
  readonly request: Request;
  readonly accountId: string;
}

const refuse = (status: number, error: string) =>
  Response.json({ ok: false, error }, { status, headers: { 'cache-control': 'no-store' } });

export function accountRoute(
  handler: (context: AccountRequest) => Promise<Response>,
  /** For what a person must be able to do all the same: finding out where to sign out. */
  options: { evenIfCoreCheckDue?: boolean } = {},
) {
  return async (request: Request): Promise<Response> => {
    const auth = await getAuth();
    if (!auth) return new Response(null, { status: 404 });
    const session = await readSession(auth, request.headers);
    if (!session) return refuse(401, 'signed_out');
    if (
      !options.evenIfCoreCheckDue &&
      getConfig().auth?.sovereign &&
      (await coreCheckDue(await getAuthStore(), session.session.id))
    )
      return refuse(401, 'core_check');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const url = getConfig().url;
      if (!url || !sameOrigin(request, url)) return refuse(403, 'origin');
    }
    return handler({ request, accountId: session.user.id });
  };
}
