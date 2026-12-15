import type { Database } from '../db/client';
import { getDatabase } from '../db/boot';
import type { JobDefinition } from '../jobs/runner';
import { sweepRateBuckets } from './rate';

/**
 * **Forgets the rate limits' rows whose window is long over** (`./rate.ts`): a row is kept per holder, and a holder can be an address (opening an
 * invitation), which is not kept longer than a day after its last count. One `DELETE` by age, so two processes running it at once do no harm. Every
 * hour, and once at start.
 */
export function rateBucketSweep(open: () => Promise<Database> = getDatabase): JobDefinition {
  return {
    name: 'rate limit sweep',
    everyMs: 60 * 60_000,
    runAtStart: true,
    async run({ now }) {
      await sweepRateBuckets(await open(), now.getTime());
    },
  };
}

export const rateBucketSweepJob = rateBucketSweep();
