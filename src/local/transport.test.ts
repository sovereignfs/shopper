import { describe, expect, it } from 'vitest';
import { ACCOUNT_HEADER, PROTOCOL } from '../sync/protocol';
import { fetchTransport } from './transport';

const request = { version: PROTOCOL, outbox: [], cursors: {} };
const answering = (status: number, body: unknown = {}) =>
  fetchTransport(
    '/api/sync',
    async () => Response.json(body as object, { status }),
    'ada',
  )(request);

describe('what a sync’s answer means', () => {
  it('tells a session that ended from one core is to be asked about', async () => {
    expect(await answering(401, { error: 'signed_out' })).toEqual({ kind: 'signed-out' });
    expect(await answering(401, { error: 'core_check' })).toEqual({ kind: 'core-check' });
  });

  it('is signed out for an account the browser is not signed in as any more', async () => {
    expect(await answering(409, { error: 'other_account' })).toEqual({ kind: 'signed-out' });
  });

  it('names the account whose working copy it is, and gives up on a server that says nothing', async () => {
    let sent: RequestInit | undefined;
    await fetchTransport(
      '/api/sync',
      async (_input, init) => {
        sent = init;
        throw new DOMException('timed out', 'TimeoutError');
      },
      'ada',
    )(request).then((result) => expect(result).toEqual({ kind: 'offline' }));
    expect(new Headers(sent?.headers).get(ACCOUNT_HEADER)).toBe('ada');
    expect(sent?.signal).toBeInstanceOf(AbortSignal);
  });
});
