import { createClient } from '@libsql/client';
import { type BrowserContext, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { signUp, test } from './helpers';
import { PORTS } from './ports';

/**
 * Staying signed in (DESIGN.md §15.1): **opening Shopper after a day or more renews the sign-in in the browser as well as on the server**, as an installed
 * app needs, since it loads afresh each time it is opened. "Two days later" is made by moving the session's end two days nearer, in the instance's database
 * and in the browser's cookie, with no page open. The database is read where the run keeps it, a SQLite file of its own: with another database named, these
 * are skipped.
 */
test.skip(!!process.env.SHOPPER_DB_DIALECT, 'changes the instance’s own SQLite file');

const DAY = 86_400_000;
const directory = () => process.env.SHOPPER_E2E_DIR ?? '';

const sessionCookie = async (context: BrowserContext) =>
  (await context.cookies()).find((each) => each.name.endsWith('session_token'));

/** How long the browser will go on sending the sign-in. */
const daysLeft = async (context: BrowserContext): Promise<number> =>
  (((await sessionCookie(context))?.expires ?? 0) * 1000 - Date.now()) / DAY;

async function twoDaysLater(
  page: Page,
  database: string,
  { checkedDaysAgo }: { checkedDaysAgo?: number } = {},
) {
  // The page is left, and the server given time for whatever it had sent: a request answered after the session was moved would renew it, with the cookie going
  // to a page that has gone, and the app opened next would find nothing to renew.
  await page.goto('about:blank');
  await page.waitForTimeout(2_000);
  const cookie = await sessionCookie(page.context());
  if (!cookie) throw new Error('not signed in');
  const token = decodeURIComponent(cookie.value).split('.')[0] ?? '';
  const end = Date.now() + 5 * DAY;
  const store = createClient({ url: `file:${database}` });
  const moved = await store.execute({
    sql: 'update sessions set expires_at = ?, updated_at = ? where token = ?',
    args: [end, Date.now() - 2 * DAY, token],
  });
  expect(moved.rowsAffected).toBe(1);
  // When Sovereign was last asked about this sign-in, for one that came from there.
  if (checkedDaysAgo !== undefined) {
    const checked = await store.execute({
      sql: 'update sv_core_sign_ins set checked_at = ? where session_id in (select id from sessions where token = ?)',
      args: [Date.now() - checkedDaysAgo * DAY, token],
    });
    expect(checked.rowsAffected).toBe(1);
  }
  store.close();
  await page.context().addCookies([{ ...cookie, expires: Math.floor(end / 1000) }]);
}

test('with Shopper’s own account, opening the app two days later renews the sign-in for a week', async ({
  page,
  context,
}) => {
  await signUp(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
  await twoDaysLater(page, join(directory(), 'shopper_auth.db'));
  expect(await daysLeft(context)).toBeLessThan(5.1);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'User menu' })).toBeVisible();
  await expect.poll(() => daysLeft(context), { timeout: 15_000 }).toBeGreaterThan(6.9);
});

test.describe('signed in through Sovereign', () => {
  test.use({ baseURL: `http://localhost:${PORTS.sovereign}` });

  const control = `http://localhost:${PORTS.coreControl}`;

  async function signInThroughSovereign(page: Page, label: string) {
    const stamp = `${process.pid}-${Date.now()}`;
    const who = {
      sub: `e2e-${label}-${stamp}`,
      email: `${label}-${stamp}@sovereign.test`,
      name: 'Sam',
    };
    expect((await page.request.post(`${control}/sign-in-as`, { data: who })).ok()).toBe(true);
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'User menu' })).toBeVisible({ timeout: 30_000 });
  }

  /** What the app has asked Sovereign to do since this was called, one `prompt` a request. */
  async function promptsFrom(page: Page): Promise<() => Promise<(string | null)[]>> {
    const all = async () =>
      (await (await page.request.get(`${control}/prompts`)).json()) as (string | null)[];
    const before = (await all()).length;
    return async () => (await all()).slice(before);
  }

  test('opening the app two days later renews the sign-in for a week, and asks Sovereign nothing', async ({
    page,
    context,
  }) => {
    await signInThroughSovereign(page, 'session');
    await twoDaysLater(page, join(directory(), 'sovereign', 'shopper_auth.db'), {
      checkedDaysAgo: 2,
    });
    expect(await daysLeft(context)).toBeLessThan(5.1);
    const asked = await promptsFrom(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'User menu' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => daysLeft(context), { timeout: 15_000 }).toBeGreaterThan(6.9);
    expect(await asked()).toEqual([]);
  });

  test('a week after Sovereign was last asked, opening the app goes there and back', async ({
    page,
    context,
  }) => {
    await signInThroughSovereign(page, 'week');
    await twoDaysLater(page, join(directory(), 'sovereign', 'shopper_auth.db'), {
      checkedDaysAgo: 8,
    });
    const asked = await promptsFrom(page);
    await page.goto('/');
    await expect.poll(asked, { timeout: 30_000 }).toContain('none');
    await expect(page.getByRole('button', { name: 'User menu' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => daysLeft(context), { timeout: 15_000 }).toBeGreaterThan(6.9);
  });
});
