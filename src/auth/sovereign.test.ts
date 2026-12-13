import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbAll, dbRun } from '../db/exec';
import { authTable } from '../db/tables';
import { testTarget } from '../db/test-support';
import {
  type FakeSovereign,
  type FakeUser,
  type LoginOverrides,
  startFakeSovereign,
} from './testing/fake-sovereign';
import { CORE_CHECK_AFTER_MS, coreCheckDue } from './core-check';
import { type TestAuth, type TestClient, makeAuth } from './test-support';

/**
 * Sign-in through Sovereign (DESIGN.md §15.1), over real requests: better-auth's own handler on one
 * side, a fake Sovereign (`testing/fake-sovereign.ts`) on the other, and whichever database the
 * leg runs on in between. What is tested is what the sign-in promises: who gets in, as whom, and
 * what a forged or refused login leaves behind.
 */
const { leg } = testTarget();

/** What a test expects to be there, and says so plainly when it is not. */
function got<T>(value: T | null | undefined): T {
  if (value === undefined || value === null)
    throw new Error('expected a value, and there was none');
  return value;
}

let addresses = 0;
const visitor = (t: TestAuth): TestClient =>
  t.client().from(`10.9.${Math.floor(addresses / 250)}.${(addresses++ % 250) + 1}`);

let people = 0;
const person = (extra: Partial<FakeUser> = {}): FakeUser => {
  const n = ++people;
  return {
    sub: `sovereign-user-${n}`,
    email: `person${n}@sovereign.test`,
    name: `Person ${n}`,
    ...extra,
  };
};

interface Login {
  /** Where the callback sent the browser. */
  location: URL;
  status: number;
  signedIn: boolean;
}

/** The whole dance a browser does, without the browser: start, go to Sovereign, come back. */
async function login(
  t: TestAuth,
  fake: FakeSovereign,
  client: TestClient,
  user: FakeUser,
  overrides?: LoginOverrides,
): Promise<Login> {
  fake.signInAs(user, overrides);
  // The package's route (auth.md §8): the SDK's pending sign-in in its cookie, and the browser sent to core.
  const start = await client.get('/api/auth/sign-in/sovereign?returnTo=%2F');
  expect(start.status).toBe(302);
  const authorize = await fetch(got(start.headers.get('location')), { redirect: 'manual' });
  const back = authorize.headers.get('location');
  expect(back).toBeTruthy();
  const callback = await client.follow(back as string);
  const location = new URL(callback.headers.get('location') ?? '/', t.settings.url);
  return { location, status: callback.status, signedIn: client.has('session_token') };
}

/** The auth store's tables, `@sovereignfs/auth`'s since the move (ADR 0001). */
const tables = (t: TestAuth) => ({
  user: authTable(t.database, 'users'),
  account: authTable(t.database, 'accounts'),
  session: authTable(t.database, 'sessions'),
});
const accounts = (t: TestAuth) =>
  dbAll<{
    provider_id: string;
    account_id: string;
    access_token: string | null;
    id_token: string | null;
  }>(
    t.database,
    sql`SELECT provider_id, account_id, access_token, id_token FROM ${tables(t).account}`,
  );
const users = (t: TestAuth) =>
  dbAll<{ id: string; email: string; name: string; email_verified: boolean | number }>(
    t.database,
    sql`SELECT id, email, name, email_verified FROM ${tables(t).user}`,
  );

describe(`Sovereign sign-in, open sign-up (${leg})`, () => {
  let fake: FakeSovereign;
  let t: TestAuth;
  beforeAll(async () => {
    fake = await startFakeSovereign();
    t = await makeAuth({
      local: false,
      signUp: 'open',
      sovereign: { issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret },
    });
  });
  afterAll(async () => {
    await t.close();
    await fake.close();
  });

  it('signs a new person in as the account Sovereign says they are: its sub, email and name', async () => {
    const who = person();
    const result = await login(t, fake, visitor(t), who);
    expect(result.signedIn).toBe(true);
    expect(result.location.pathname).toBe('/');

    const user = (await users(t)).find((u) => u.email === who.email);
    expect(user).toMatchObject({ email: who.email, name: who.name });
    expect(Boolean(user?.email_verified)).toBe(true);
    const account = (await accounts(t)).find((a) => a.account_id === who.sub);
    expect(account).toMatchObject({ provider_id: 'sovereign', account_id: who.sub });
  });

  it('passes what Shopper asks of core on to it: its sign-up for Create an account, a fresh sign-in when something wants one, and nothing otherwise', async () => {
    for (const [prompt, expected] of [
      ['create', 'create'],
      ['login', 'login'],
      ['nonsense', null],
      [undefined, null],
    ] as const) {
      const before = fake.authorizations.length;
      fake.signInAs(person());
      const query = `${prompt ? `prompt=${prompt}&` : ''}returnTo=%2F`;
      const start = await visitor(t).get(`/api/auth/sign-in/sovereign?${query}`);
      expect(start.status, String(prompt)).toBe(302);
      const asked = new URL(got(start.headers.get('location')));
      expect(asked.searchParams.get('prompt'), String(prompt)).toBe(expected);
      expect(fake.authorizations.length).toBe(before);
    }
  });

  it('asks Sovereign the way its client was registered: the exact callback, PKCE S256, the client secret by basic auth', async () => {
    const before = fake.authorizations.length;
    await login(t, fake, visitor(t), person());
    const asked = got(fake.authorizations[before]).searchParams;
    expect(asked.get('redirect_uri')).toBe(`${t.settings.url}/api/auth/callback/sovereign`);
    expect(asked.get('client_id')).toBe(fake.clientId);
    expect(asked.get('code_challenge_method')).toBe('S256');
    expect(asked.get('scope')?.split(/[ +]/)).toEqual(
      expect.arrayContaining(['openid', 'profile', 'email']),
    );
    expect(asked.get('nonce')).toBeTruthy();
    const token = got(fake.tokenRequests.at(-1));
    expect(token.authorization).toMatch(/^Basic /);
    expect(token.form.get('code_verifier')).toBeTruthy();
  });

  it('gives a session through core its key secret under core’s sub, which core’s key release is bound to', async () => {
    const who = person();
    const client = visitor(t);
    await login(t, fake, client, who);
    const reply = await client.get('/api/auth/sv/key-secret', { 'sec-fetch-site': 'same-origin' });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      sub: who.sub,
      secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
  });

  it('has a session from core checked there again once a week has passed without it, and not the package’s hour', async () => {
    const before = Date.now();
    const client = visitor(t);
    await login(t, fake, client, person());
    const token = decodeURIComponent(client.jar.get('better-auth.session_token') ?? '').split(
      '.',
    )[0];
    const session = await (await t.auth.$context).internalAdapter.findSession(token ?? '');
    const id = got(session?.session.id);
    const hour = 60 * 60 * 1000;
    expect(await coreCheckDue(t.store, id, before + 2 * hour)).toBe(false);
    expect(await coreCheckDue(t.store, id, before + CORE_CHECK_AFTER_MS - hour)).toBe(false);
    expect(await coreCheckDue(t.store, id, Date.now() + CORE_CHECK_AFTER_MS)).toBe(true);
  });

  it('recognises the same person next time by their sub, and does not make another account', async () => {
    const who = person();
    await login(t, fake, visitor(t), who);
    const first = (await users(t)).length;
    const again = await login(t, fake, visitor(t), who);
    expect(again.signedIn).toBe(true);
    expect((await users(t)).length).toBe(first);
  });

  it('signs in by sub even when the email address has changed at Sovereign', async () => {
    const who = person();
    await login(t, fake, visitor(t), who);
    const before = (await users(t)).length;
    const result = await login(t, fake, visitor(t), { ...who, email: `moved-${who.email}` });
    expect(result.signedIn).toBe(true);
    expect((await users(t)).length).toBe(before);
  });

  it('falls back to the part of the email before the @ when Sovereign sends no name', async () => {
    const who = person({ name: undefined as unknown as string });
    delete (who as { name?: string }).name;
    const result = await login(t, fake, visitor(t), who);
    expect(result.signedIn).toBe(true);
    expect((await users(t)).find((u) => u.email === who.email)?.name).toBe(who.email.split('@')[0]);
  });

  it('keeps none of the tokens Sovereign handed over on the account, and a refresh token only sealed', async () => {
    await login(t, fake, visitor(t), person());
    const token = got(fake.accessTokensIssued.at(-1));
    const stored = await accounts(t);
    expect(stored.length).toBeGreaterThan(0);
    // Core's refresh token is the SDK's alone, in its token store (auth.md §8, sdk §5.1): better-auth's row holds none.
    for (const row of stored) expect([row.access_token, row.id_token]).toEqual([null, null]);
    const sealed = await dbAll<{ sealed: string }>(
      t.database,
      sql`SELECT sealed FROM ${authTable(t.database, 'sv_tokens')}`,
    );
    for (const row of sealed) expect(row.sealed).not.toContain(token);
  });

  // `@sovereignfs/sdk` 2.11.0's `finishSignIn` did not check the signature of the ID token it takes from core's token endpoint (openid-client checks it only with
  // `enableNonRepudiationChecks`), though sdk §9.1 says it does, so this was kept as a failing test. 2.11.1 checks it against the keys core publishes, and this
  // holds it: someone able to answer for core's token endpoint cannot sign a person in as anyone.
  it('refuses an ID token signed by a key Sovereign does not publish, and leaves no account', async () => {
    const who = person();
    const before = (await users(t)).length;
    const result = await login(t, fake, visitor(t), who, { signWithWrongKey: true });
    expect(result.signedIn).toBe(false);
    expect(result.location.searchParams.get('error')).toBeTruthy();
    expect((await users(t)).length).toBe(before);
    expect((await users(t)).some((u) => u.email === who.email)).toBe(false);
  });

  it('refuses an ID token meant for another client', async () => {
    const result = await login(t, fake, visitor(t), person(), { claims: { aud: 'someone-else' } });
    expect(result.signedIn).toBe(false);
    expect(result.location.searchParams.get('error')).toBeTruthy();
  });

  it('refuses an ID token that does not carry the nonce it was asked to', async () => {
    const result = await login(t, fake, visitor(t), person(), { omitNonce: true });
    expect(result.signedIn).toBe(false);
    expect(result.location.searchParams.get('error')).toBeTruthy();
  });

  it('brings the person back to the sign-in page with a reason when they decline', async () => {
    const client = visitor(t);
    fake.denyNext();
    const start = await client.get('/api/auth/sign-in/sovereign?returnTo=%2F');
    const authorize = await fetch(got(start.headers.get('location')), { redirect: 'manual' });
    const callback = await client.follow(authorize.headers.get('location') as string);
    const location = new URL(callback.headers.get('location') ?? '', t.settings.url);
    expect(location.pathname).toBe('/sign-in');
    // The package's one word for a sign-in through core that did not work (auth.md §8), which the page says in words.
    expect(location.searchParams.get('error')).toBe('sovereign');
    expect(client.has('session_token')).toBe(false);
  });

  it('does not accept a callback twice', async () => {
    const client = visitor(t);
    fake.signInAs(person());
    const start = await client.get('/api/auth/sign-in/sovereign?returnTo=%2F');
    const authorize = await fetch(got(start.headers.get('location')), { redirect: 'manual' });
    const back = authorize.headers.get('location') as string;
    await client.follow(back);
    const replay = visitor(t);
    const second = await replay.follow(back);
    expect(replay.has('session_token')).toBe(false);
    expect(
      new URL(second.headers.get('location') ?? '', t.settings.url).searchParams.get('error'),
    ).toBeTruthy();
  });

  it('ends the session on sign-out without sending the person to Sovereign to sign out there', async () => {
    const client = visitor(t);
    await login(t, fake, client, person());
    const out = await client.post('/api/auth/sign-out', {});
    expect(out.status).toBe(200);
    expect(JSON.stringify(out.body ?? {})).not.toContain(fake.issuer);
    expect(client.has('session_token')).toBe(false);
  });

  it('has no email and password, passkeys or two-factor: none of their routes is there', async () => {
    const before = (await users(t)).length;
    const client = visitor(t);
    for (const path of ['/api/auth/sign-in/email', '/api/auth/sign-up/email']) {
      const reply = await client.post(path, {
        name: 'Mallory',
        email: 'mallory@example.com',
        password: 'correct horse battery',
      });
      expect(reply.status, path).toBe(404);
    }
    for (const path of [
      '/api/auth/two-factor/enable',
      '/api/auth/passkey/generate-register-options',
    ]) {
      expect((await client.post(path, { password: 'x' })).status, path).toBe(404);
    }
    expect(client.has('session_token')).toBe(false);
    expect((await users(t)).length).toBe(before);
  });
});

describe(`Sovereign sign-in, with sign-up closed (${leg})`, () => {
  let fake: FakeSovereign;
  let t: TestAuth;
  beforeAll(async () => {
    fake = await startFakeSovereign();
    t = await makeAuth({
      local: false,
      signUp: 'closed',
      sovereign: { issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret },
    });
  });
  afterAll(async () => {
    await t.close();
    await fake.close();
  });

  it('does not refuse anyone Sovereign signs in: an account made through core is made whatever the sign-up setting says', async () => {
    const first = await login(t, fake, visitor(t), person());
    const second = person();
    const next = await login(t, fake, visitor(t), second);
    const third = person();
    const last = await login(t, fake, visitor(t), third);
    for (const result of [first, next, last]) {
      expect(result.signedIn).toBe(true);
      expect(result.location.searchParams.get('error')).toBeNull();
    }
    expect((await users(t)).map((u) => u.email)).toEqual(
      expect.arrayContaining([second.email, third.email]),
    );
    expect((await users(t)).length).toBe(3);
  });
});

describe(`Sovereign beside local sign-in (${leg})`, () => {
  let fake: FakeSovereign;
  let t: TestAuth;
  beforeAll(async () => {
    fake = await startFakeSovereign();
    t = await makeAuth({
      signUp: 'open',
      sovereign: { issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret },
    });
  });
  afterAll(async () => {
    await t.close();
    await fake.close();
  });

  it('does not attach a Sovereign login to a local account because the email address is the same', async () => {
    const email = 'shared@example.com';
    const signedUp = await visitor(t).post('/api/auth/sign-up/email', {
      name: 'Local Ada',
      email,
      password: 'correct horse battery',
    });
    expect(signedUp.status).toBe(200);
    // An address that has been confirmed is the strongest case for linking by email: it is the
    // one that better-auth's own safeguards would allow, so what refuses is ours.
    await dbRun(
      t.database,
      sql`UPDATE ${tables(t).user} SET email_verified = ${t.database.dialect === 'postgres' ? true : 1} WHERE email = ${email}`,
    );
    const before = (await users(t)).length;

    const result = await login(t, fake, visitor(t), person({ email }));
    expect(result.signedIn).toBe(false);
    expect(result.location.searchParams.get('error')).toBe('account_not_linked');
    expect((await users(t)).length).toBe(before);
    expect((await accounts(t)).some((a) => a.provider_id === 'sovereign')).toBe(false);
  });

  it('still signs a local account in with its password', async () => {
    const email = 'local-only@example.com';
    await visitor(t).post('/api/auth/sign-up/email', {
      name: 'Local',
      email,
      password: 'correct horse battery',
    });
    const client = visitor(t);
    const reply = await client.post('/api/auth/sign-in/email', {
      email,
      password: 'correct horse battery',
    });
    expect(reply.status).toBe(200);
    expect(client.has('session_token')).toBe(true);
  });

  it('lets a Sovereign login with a different email make its own account', async () => {
    const result = await login(t, fake, visitor(t), person());
    expect(result.signedIn).toBe(true);
  });
});

describe(`Sovereign beside local sign-in, sign-up closed (${leg})`, () => {
  let fake: FakeSovereign;
  let t: TestAuth;
  beforeAll(async () => {
    fake = await startFakeSovereign();
    t = await makeAuth({
      signUp: 'closed',
      sovereign: { issuer: fake.issuer, clientId: fake.clientId, clientSecret: fake.clientSecret },
    });
  });
  afterAll(async () => {
    await t.close();
    await fake.close();
  });

  it('keeps local sign-up closed after the first account, and still lets a stranger in through Sovereign', async () => {
    const owner = await visitor(t).post('/api/auth/sign-up/email', {
      name: 'Owner',
      email: 'owner@example.com',
      password: 'correct horse battery',
    });
    expect(owner.status).toBe(200);
    const second = await visitor(t).post('/api/auth/sign-up/email', {
      name: 'Mallory',
      email: 'mallory@example.com',
      password: 'correct horse battery',
    });
    expect(second.status).toBe(422);
    expect(second.body.code).toBe('SIGNUP_CLOSED');
    const result = await login(t, fake, visitor(t), person());
    expect(result.signedIn).toBe(true);
  });

  it('refuses a Sovereign login whose email is a local account’s, whether or not that address was confirmed, and leaves the local account as it was', async () => {
    const email = 'taken@example.com';
    const [owner] = await users(t);
    expect(owner).toBeTruthy();
    // Sign-up is closed, so the local account is put in the way a sign-up would have: through the database.
    const id = crypto.randomUUID();
    await dbRun(
      t.database,
      sql`INSERT INTO ${tables(t).user} (id, name, email, email_verified, created_at, updated_at)
          VALUES (${id}, 'Local', ${email}, ${t.database.dialect === 'postgres' ? false : 0}, ${t.database.dialect === 'postgres' ? sql`now()` : Date.now()}, ${t.database.dialect === 'postgres' ? sql`now()` : Date.now()})`,
    );
    const identities = async () =>
      (await users(t))
        .map(({ id, email, name }) => ({ id, email, name }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    const before = await identities();
    const accountsBefore = (await accounts(t)).length;
    for (const verified of [false, true]) {
      await dbRun(
        t.database,
        sql`UPDATE ${tables(t).user} SET email_verified = ${t.database.dialect === 'postgres' ? verified : verified ? 1 : 0} WHERE id = ${id}`,
      );
      const result = await login(t, fake, visitor(t), person({ email }));
      expect(result.signedIn, String(verified)).toBe(false);
      expect(result.location.searchParams.get('error'), String(verified)).toBe(
        'account_not_linked',
      );
    }
    expect(await identities()).toEqual(before);
    expect((await accounts(t)).length).toBe(accountsBefore);
    expect(
      (await accounts(t)).some((a) => a.provider_id === 'sovereign' && a.account_id === 'none'),
    ).toBe(false);
  });
});
