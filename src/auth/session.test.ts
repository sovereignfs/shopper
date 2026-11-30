import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { testTarget } from '../db/test-support';
import { type TestAuth, type TestClient, makeAuth } from './test-support';

/**
 * **Who renews a session** (DESIGN.md §15.1). A session lasts seven days, and a read a day or more after its last renewal makes it seven again, in the
 * database and in the browser's cookie. A page's render cannot write a cookie, so a page must not renew: the database would be renewed alone, and the
 * request that follows, which could have sent the cookie, would find nothing to do. `e2e/session.spec.ts` holds the same in a browser, where the cookie
 * is.
 */
const { leg } = testTarget();
const DAY = 24 * 60 * 60 * 1000;

let t: TestAuth;
let client: TestClient;
let token = '';

beforeAll(async () => {
  t = await makeAuth();
  client = t.client();
  const reply = await client.post('/api/auth/sign-up/email', {
    name: 'Ada',
    email: 'ada@example.com',
    password: 'correct horse battery',
  });
  expect(reply.status).toBe(200);
  const cookie = client.jar.get('better-auth.session_token') ?? '';
  token = decodeURIComponent(cookie).split('.')[0] ?? '';
});
afterAll(async () => t.close());
afterEach(() => {
  vi.resetModules();
  vi.doUnmock('./server');
  vi.doUnmock('next/headers');
});

const sessions = async () => (await t.auth.$context).internalAdapter;
/** Two days on: five of the seven are left, and the last renewal is two days old. */
const twoDaysLater = async () =>
  (await sessions()).updateSession(token, {
    expiresAt: new Date(Date.now() + 5 * DAY),
    updatedAt: new Date(Date.now() - 2 * DAY),
  });
const daysLeft = async () => {
  const found = await (await sessions()).findSession(token);
  return ((found?.session.expiresAt.getTime() ?? 0) - Date.now()) / DAY;
};

describe(`renewing a session (${leg})`, () => {
  it('is not done by a page, which reads who is signed in and leaves the session as it was', async () => {
    await twoDaysLater();
    expect((await asAPage())?.user.email).toBe('ada@example.com');
    expect(await daysLeft()).toBeLessThan(5.01);
  });

  const asAPage = async () => {
    vi.doMock('./server', () => ({ getAuth: async () => t.auth }));
    vi.doMock('next/headers', () => ({
      headers: async () => new Headers({ cookie: client.cookieHeader() }),
    }));
    return (await import('./session')).getSession();
  };

  it('is done by a request that can answer with the cookie, which it sends for seven days more', async () => {
    await twoDaysLater();
    const reply = await client.get('/api/auth/get-session');
    expect(await daysLeft()).toBeGreaterThan(6.99);
    const sent = reply.setCookies.find((line) => line.startsWith('better-auth.session_token='));
    expect(sent).toMatch(/Max-Age=604800/i);
  });

  // Last, since it ends the session.
  it('leaves a session that has run out refused to a page, as to everything else', async () => {
    await (await sessions()).updateSession(token, { expiresAt: new Date(Date.now() - 1000) });
    expect(await asAPage()).toBeNull();
  });
});
