import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../db/client';
import { makeStore, testTarget } from '../db/test-support';
import { rateBucketSweep } from './job';
import { KEEP_MS, RateLimiter } from './rate';

const { leg } = testTarget();
const RULE = { limit: 1, windowMs: 10_000 };

let database: Database;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ database, close } = await makeStore());
});
afterAll(async () => close());

const run = (now: number) =>
  rateBucketSweep(async () => database).run({
    now: new Date(now),
    signal: new AbortController().signal,
  });

describe(`the rate limits' sweep (${leg})`, () => {
  it('forgets a row counted by a limiter made for one request, a day after its window began, and keeps a recent one', async () => {
    const start = 40_000_000;
    // As a route does: a new limiter for each request, which never counts enough to sweep by itself.
    await new RateLimiter(database, () => start).take('job:old', RULE);
    await new RateLimiter(database, () => start + KEEP_MS).take('job:fresh', RULE);
    expect((await new RateLimiter(database, () => start + 1).take('job:old', RULE)).ok).toBe(false);

    await run(start + KEEP_MS + 1);

    // The old row is gone: its holder starts from nothing. The fresh one still counts.
    expect(
      (await new RateLimiter(database, () => start + KEEP_MS + 2).take('job:old', RULE)).ok,
    ).toBe(true);
    expect(
      (await new RateLimiter(database, () => start + KEEP_MS + 2).take('job:fresh', RULE)).ok,
    ).toBe(false);
  });

  it('can run twice, and at once', async () => {
    await Promise.all([run(90_000_000), run(90_000_000)]);
    await run(90_000_000);
  });
});
