import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { readSession } from '@sovereignfs/auth/server';
import { getAuthStore } from '../db/boot';
import { ensureAccountRecords } from '../people/account-records';
import { coreCheckDue } from './core-check';
import { authSettings, getAuth } from './server';
import type { Auth } from './auth';

export type Session = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;

/**
 * The signed-in person's session, or null: nobody is signed in, or sign-in is off. Read through the package (auth.md §6), which refuses a
 * deactivated account's session whatever the table says.
 *
 * **Reading it here renews nothing** (DESIGN.md §15.1). Only pages read it here, and a page's render cannot write a cookie: left to itself,
 * better-auth moves the session's end on in the database, fails to send the cookie without a word, and the request that follows finds nothing to
 * renew. So an app that loads afresh each time it is opened, as an installed one does, was signed out a week after signing in. **A route renews
 * it,** and answers with the cookie: first the sync that every signed-in page begins with.
 */
export async function getSession(): Promise<Session | null> {
  const auth = await getAuth();
  if (!auth) return null;
  return (await readSession(withoutRenewal(auth), await headers())) as Session | null;
}

/** The same sign-in, whose reads leave a session's end where it is. */
const withoutRenewal = (auth: Auth) => ({
  api: {
    getSession: (input: { headers: Headers; query: { disableCookieCache: true } }) =>
      auth.api.getSession({ ...input, query: { ...input.query, disableRefresh: true } }),
  },
});

/**
 * For a page or action that is only for someone signed in: **the account id** (better-auth's user id), which is what everything of a person is
 * owned by (AGENTS.md). Sends a visitor to sign in, and answers 404 where there is no sign-in at all.
 */
export async function requireAccount(): Promise<string> {
  return (await requireSession()).user.id;
}

/** As `requireAccount`, for a layout that also shows who the person is. */
export async function requireSession(): Promise<Session> {
  const settings = authSettings();
  if (!settings) notFound();
  const session = await getSession();
  if (!session) redirect('/sign-in');
  // A session that came from core follows core's: a week after its last check (`core-check.ts`) it goes through core with `prompt=none`, which
  // renews it in place while the person is still signed in there and ends it when they are not (sdk §9.7, auth.md §8).
  if (settings.sovereign && (await coreCheckDue(await getAuthStore(), session.session.id)))
    redirect('/api/auth/sign-in/sovereign?prompt=none');
  // The app's own records of the account (its person), made again if the sign-up could not make them (`ensureAccountRecords`).
  await ensureAccountRecords(session.user);
  return session;
}
