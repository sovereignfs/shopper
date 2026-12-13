import { expect, type Page } from '@playwright/test';
import { accountOf, deviceRows, seedItems, signUp, test } from './helpers';
import { PORTS } from './ports';

/**
 * **Once signed in, Shopper opens and moves about from the device** (DESIGN.md §16.11): no page is asked of the server, so a connection that answers nothing,
 * or an instance that is down behind its reverse proxy, costs nothing but the sync. The network is a proxy the test breaks (`e2e/flaky-proxy.ts`), which
 * the browser cannot tell from the real thing: it says it is online throughout. Chromium's, as `offline.spec.ts` is.
 */
test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'a network that fails under a service worker is checked in Chromium',
);
test.use({ baseURL: `http://localhost:${PORTS.flaky}` });

const CONTROL = `http://localhost:${PORTS.flakyControl}`;
/** Far less than the worker waits for a server that says nothing, and ample for a page read from the device. */
const AT_ONCE = { timeout: 3_000 };

async function network(page: Page, mode: 'up' | 'stalled' | 'broken'): Promise<void> {
  expect((await page.request.post(`${CONTROL}/mode`, { data: JSON.stringify(mode) })).ok()).toBe(
    true,
  );
}

const seen = async (page: Page): Promise<string[]> =>
  (await (await page.request.get(`${CONTROL}/seen`)).json()) as string[];

/** Signed in, with items on the first list and the worker in charge of the page, as an installed app is from its second opening. */
async function installed(page: Page): Promise<string> {
  await signUp(page);
  await seedItems(page, [{ name: 'Milk' }, { name: 'Spinach' }], '');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect(page.getByRole('checkbox', { name: /Milk/ })).toBeVisible();
  const [list] = await deviceRows<{ id: string }>(page, await accountOf(page), 'list');
  return list?.id ?? '';
}

test.afterEach(async ({ page }) => network(page, 'up'));

for (const mode of ['stalled', 'broken'] as const) {
  test(`with the server ${mode}, the app opens and moves about at once, with no password asked`, async ({
    page,
  }) => {
    await installed(page);
    await network(page, mode);

    await page.goto('/', { timeout: 3_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible(AT_ONCE);
    await page.getByRole('link', { name: /^Continue/ }).click();
    await expect(page.getByRole('checkbox', { name: /Milk/ })).toBeVisible(AT_ONCE);
    await page.getByRole('checkbox', { name: /Milk/ }).click();
    await expect(page.getByRole('button', { name: /Bought \(1\)/ })).toBeVisible(AT_ONCE);
    await page.getByRole('link', { name: 'Inventory' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible(AT_ONCE);
    await page.getByRole('link', { name: 'Loyalty cards' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Loyalty cards' })).toBeVisible(
      AT_ONCE,
    );
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible(AT_ONCE);
    await expect(page.getByRole('textbox', { name: 'Your password' })).toHaveCount(0);
  });
}

test('opening the app and moving about asks the server for no page', async ({ page }) => {
  const list = await installed(page);
  await network(page, 'up');
  await page.goto(`/l/${list}`);
  await expect(page.getByRole('checkbox', { name: /Spinach/ })).toBeVisible();
  await page.getByRole('link', { name: 'Inventory' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible();
  await page.getByRole('link', { name: 'Home' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  // The sync goes to the server, and what it needs for that; no page and no page's data does.
  await expect.poll(async () => (await seen(page)).includes('POST /api/sync')).toBe(true);
  const asked = (await seen(page)).filter(
    (each) => !/ \/(api\/|sw\.js|_next\/|icons\/|manifest\.webmanifest)/.test(each),
  );
  expect(asked).toEqual([]);
});

test('a change made while the server says nothing reaches it when it answers again, with no reload', async ({
  page,
}) => {
  // The request already sent into the silence is given up after half a minute, and the next one goes.
  test.setTimeout(90_000);
  await installed(page);
  await network(page, 'stalled');
  await page.goto('/', { timeout: 3_000 });
  await page.getByRole('link', { name: /^Continue/ }).click();
  await page.getByRole('checkbox', { name: /Milk/ }).click();
  await expect(page.getByRole('button', { name: /Bought \(1\)/ })).toBeVisible(AT_ONCE);
  await network(page, 'up');
  // As coming back to the app does.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const account = await accountOf(page);
  await expect
    .poll(async () => (await deviceRows(page, account, 'outbox')).length, { timeout: 60_000 })
    .toBe(0);
});

test('a session that ended elsewhere shows sign-in, and the app then shows none of the lists', async ({
  page,
  context,
}) => {
  const list = await installed(page);
  await context.clearCookies();
  await page.goto(`/l/${list}`);
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 30_000 });
  await context.setOffline(true);
  await page.goto(`/l/${list}`);
  await expect(page.getByText('Sign in to use Shopper')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Spinach')).toHaveCount(0);
});
