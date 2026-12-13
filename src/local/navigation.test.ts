import { describe, expect, it } from 'vitest';
import { wayTo } from './navigation';

/**
 * How one signed-in screen is reached from another (DESIGN.md §16.11): by the history wherever the screen is the device's, so that nothing is asked of
 * the server. `e2e/local-first.spec.ts` holds the same in a browser.
 */
const at = (pathname: string) => ({ pathname });
const LIST = '/l/11111111-1111-4111-8111-111111111111';

describe('getting to another screen', () => {
  it('is by the history in the shell, for every screen the device has', () => {
    for (const to of ['/', LIST, '/shop', '/inventory', '/cards'])
      expect(wayTo(at(to), at('/elsewhere'), { shell: true, workerAnswers: true }), to).toBe(
        'history',
      );
  });

  it('is a document from the shell to a page only the server has', () => {
    expect(wayTo(at('/settings'), at(LIST), { shell: true, workerAnswers: true })).toBe('document');
  });

  it('is a document from a server page to a device screen, which the worker answers with the shell, and Next’s where it does not', () => {
    expect(wayTo(at('/inventory'), at(LIST), { shell: false, workerAnswers: true })).toBe(
      'document',
    );
    expect(wayTo(at('/inventory'), at(LIST), { shell: false, workerAnswers: false })).toBe(
      'router',
    );
    expect(wayTo(at('/settings'), at(LIST), { shell: false, workerAnswers: true })).toBe('router');
  });

  it('is only the address for another query of the same screen, but for shopping mode’s own page', () => {
    expect(wayTo(at(LIST), at(LIST), { shell: false, workerAnswers: true })).toBe('history');
    expect(wayTo(at('/shop'), at('/shop'), { shell: false, workerAnswers: false })).toBe('router');
    expect(wayTo(at('/shop'), at('/shop'), { shell: true, workerAnswers: true })).toBe('history');
  });
});
