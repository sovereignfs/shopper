import { describe, expect, it } from 'vitest';
import { site } from './site';

// A runner that finds no tests passes silently, so there is always one that cannot: the app names itself.
describe('the test runner', () => {
  it('runs, and the app is called Shopper', () => {
    expect(site.name).toBe('Shopper');
  });
});

// What the browser shows and installs (the page's description, the manifest's) uses the words a person sees (AGENTS.md, DESIGN.md §4): the group that
// holds a person's lists is never shown (RFC 0004).
describe('what the app says of itself', () => {
  it('uses none of the words a person is never shown', () => {
    const said = Object.values(site).join(' ').toLowerCase();
    for (const word of [
      'household',
      'group',
      'ledger',
      'owner',
      'viewer',
      'editor',
      'tenant',
      'client',
      'plugin',
    ])
      expect(said, word).not.toMatch(new RegExp(`\\b${word}`));
  });
});
