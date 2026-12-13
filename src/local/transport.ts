import { ACCOUNT_HEADER, type SyncAnswer, type SyncRequest } from '../sync/protocol';

/**
 * How a device reaches the server (DESIGN.md §12.3): one request, and what came of it. **Every way it can go wrong is a value, not an exception**, so that
 * the loop decides what each means without guessing from an error's text: no network, or no answer in time, is `offline`, a session that ended (or is
 * another account's) is `signed-out`, one core is to be asked about is `core-check`, a device too old is `update-required`, and the rest are
 * `rate-limited` or `error`.
 */
export type TransportResult =
  | { kind: 'ok'; answer: SyncAnswer }
  | { kind: 'offline' }
  | { kind: 'signed-out' }
  | { kind: 'core-check' }
  | { kind: 'update-required' }
  | { kind: 'rate-limited'; retryAfterMs: number }
  | { kind: 'error'; status: number };

export type Transport = (request: SyncRequest) => Promise<TransportResult>;

/** A connection that answers nothing would otherwise hold the loop for as long as the browser waits, which is minutes. */
export const SYNC_TIMEOUT_MS = 30_000;

/** The browser's: a `fetch` to the same origin, with the session cookie. `Origin` is the browser's own, which is what the server checks. */
export function fetchTransport(
  url = '/api/sync',
  fetcher: typeof fetch = (...args) => fetch(...args),
  /** The account whose working copy this is. */
  accountId?: string,
): Transport {
  return async (request) => {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          ...(accountId ? { [ACCOUNT_HEADER]: accountId } : {}),
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
      });
    } catch {
      // A fetch rejects when there is no network, and for nothing else that a device could tell apart.
      return { kind: 'offline' };
    }
    if (response.status === 401) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
      return { kind: error === 'core_check' ? 'core-check' : 'signed-out' };
    }
    // The browser is signed in as someone else now: this account is not.
    if (response.status === 409) return { kind: 'signed-out' };
    if (response.status === 426) return { kind: 'update-required' };
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'));
      return {
        kind: 'rate-limited',
        retryAfterMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 5) * 1000,
      };
    }
    if (!response.ok) return { kind: 'error', status: response.status };
    try {
      const body = (await response.json()) as SyncAnswer;
      if (!Array.isArray(body.applied) || !Array.isArray(body.households))
        return { kind: 'error', status: 502 };
      return { kind: 'ok', answer: body };
    } catch {
      // A proxy that answered with a page, or a connection cut in the middle of the body: nothing to apply, and not an answer to remember.
      return { kind: 'error', status: 502 };
    }
  };
}
