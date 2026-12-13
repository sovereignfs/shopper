import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The door of an account's routes, for a session that came from core and is due to be checked there again (DESIGN.md §15.1): refused as `core_check`,
 * which the device answers by going through core, and only then.
 */
afterEach(() => {
  vi.resetModules();
  for (const module of [
    '../auth/server',
    '../auth/core-check',
    '../config/current',
    '../db/boot',
    '@sovereignfs/auth/server',
  ])
    vi.doUnmock(module);
});

async function call(
  { sovereign, due }: { sovereign: boolean; due: boolean },
  options?: { evenIfCoreCheckDue?: boolean },
) {
  vi.doMock('../auth/server', () => ({ getAuth: async () => ({}) }));
  vi.doMock('../auth/core-check', () => ({ coreCheckDue: async () => due }));
  vi.doMock('../config/current', () => ({
    getConfig: () => ({
      url: 'http://localhost:3000',
      auth: { sovereign: sovereign || undefined },
    }),
  }));
  vi.doMock('../db/boot', () => ({ getAuthStore: async () => ({}) }));
  vi.doMock('@sovereignfs/auth/server', () => ({
    readSession: async () => ({ user: { id: 'ada' }, session: { id: 's1' } }),
  }));
  const { accountRoute } = await import('./route');
  const handler = vi.fn(async () => Response.json({ ok: true }));
  const reply = await accountRoute(handler, options)(new Request('http://localhost:3000/api/x'));
  return { status: reply.status, body: (await reply.json()) as object, handler };
}

describe('a session from core at an account’s route', () => {
  it('is refused, with nothing done, once it is due to be checked at core', async () => {
    const reply = await call({ sovereign: true, due: true });
    expect([reply.status, reply.body]).toEqual([401, { ok: false, error: 'core_check' }]);
    expect(reply.handler).not.toHaveBeenCalled();
  });

  it('is served until then, on an instance with no core, and by the one route that says so', async () => {
    expect((await call({ sovereign: true, due: false })).status).toBe(200);
    vi.resetModules();
    expect((await call({ sovereign: false, due: true })).status).toBe(200);
    vi.resetModules();
    expect((await call({ sovereign: true, due: true }, { evenIfCoreCheckDue: true })).status).toBe(
      200,
    );
  });
});
