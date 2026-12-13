import { describe, expect, it } from 'vitest';
import { goThroughCore } from './core-check';

const HOUR = 60 * 60 * 1000;

function device() {
  const kept = new Map<string, string>();
  const gone: string[] = [];
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const page = (online: boolean, now: number) => ({
    online,
    now,
    address: '/l/abc?view=added',
    go: (to: string) => void gone.push(to),
  });
  return { storage, page, gone };
}

describe('going through core when the session is due to be checked there', () => {
  it('goes with no prompt to the person, and comes back to where they were', () => {
    const d = device();
    goThroughCore('ada', d.storage, d.page(true, 10 * HOUR));
    expect(d.gone).toEqual([
      '/api/auth/sign-in/sovereign?prompt=none&returnTo=%2Fl%2Fabc%3Fview%3Dadded',
    ]);
  });

  it('goes no more than once an hour, so that core out of reach does not take the app away again and again', () => {
    const d = device();
    goThroughCore('ada', d.storage, d.page(true, 10 * HOUR));
    goThroughCore('ada', d.storage, d.page(true, 10 * HOUR + HOUR - 1));
    expect(d.gone).toHaveLength(1);
    goThroughCore('ada', d.storage, d.page(true, 11 * HOUR));
    expect(d.gone).toHaveLength(2);
  });

  it('does not leave the app while the device says it is offline, or where it cannot remember having tried', () => {
    const d = device();
    goThroughCore('ada', d.storage, d.page(false, 10 * HOUR));
    goThroughCore('ada', undefined, d.page(true, 10 * HOUR));
    expect(d.gone).toEqual([]);
  });
});
