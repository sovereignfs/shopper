import { expect, type Page } from '@playwright/test';
import {
  PASSWORD,
  PHONE,
  accountOf,
  anotherDevice,
  deviceRows,
  fillSignUp,
  keepKit,
  makeLink,
  newEmail,
  offline,
  online,
  recordViolations,
  signUp,
  test,
  waitMoved,
} from './helpers';

/**
 * Loyalty cards in a browser (task 24.3, RFC 0007, DESIGN.md §16.14): `/cards` is in the sidebar and the phone's footer; a card is added by typing its number and choosing its kind (checked as it
 * is typed: a check digit is added or refused), each kind shows a code, a card opens full screen with its number in text beneath it and the screen kept on, it is all read from the device so it opens
 * with no network, and its Admin changes it and deletes it (an online operation that asks first). A card is encrypted on the device whether or not the group has moved to device encryption,
 * which a new account's does at its first load and a group with a shared list cannot yet.
 */
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Shopper' });
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Loyalty cards' });

interface CardRow {
  id: string;
  shop: string;
  number: string;
  kind: string;
  code: string;
  deletedAt: number | null;
}
const rowsOf = async (page: Page): Promise<CardRow[]> =>
  (await deviceRows<CardRow>(page, await accountOf(page), 'card')).filter(
    (row) => row.deletedAt === null,
  );

async function open(page: Page, baseURL: string | undefined) {
  await signUp(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
  await sidebar(page).getByRole('link', { name: 'Loyalty cards' }).click();
  await expect(page).toHaveURL('/cards');
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  // Most tests are of a group that has moved to device encryption, which a new account's does at its first load.
  await waitMoved(page, baseURL ?? '');
}

async function addCard(
  page: Page,
  card: { shop: string; number: string; kind?: string; code?: string },
) {
  await page.getByRole('button', { name: 'Add card' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a card' });
  // A header of its own, with the close button in it: the title is there on a desktop too, where a dialog with a title alone has no row for it.
  await expect(dialog.getByText('Add a card', { exact: true })).toBeVisible();
  await dialog.getByLabel('Shop or brand').fill(card.shop);
  await dialog.getByLabel('Number', { exact: true }).fill(card.number);
  if (card.kind) await dialog.getByLabel('Kind of code').selectOption({ label: card.kind });
  if (card.code)
    await dialog.getByLabel('What the QR code holds (if not the number)').fill(card.code);
  await dialog.getByRole('button', { name: 'Add the card' }).click();
  return dialog;
}

test('a card of each kind is added by typing, checked as it is typed, and shown full screen with its number beneath its code', async ({
  page,
  baseURL,
}) => {
  test.slow();
  const violations = await recordViolations(page);
  await open(page, baseURL);
  await expect(page.getByText('No cards yet')).toBeVisible();

  // A check digit is added to a number that lacks one, and a wrong one is refused with a sentence and makes no card.
  const dialog = await addCard(page, { shop: 'Refused', number: '5901234123450', kind: 'EAN-13' });
  await expect(dialog.getByRole('alert')).toContainText('13 digits');
  expect(await rowsOf(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const made = [
    { shop: 'Tesco', number: '590123412345', kind: 'EAN-13', shown: '5901234123457' },
    { shop: 'Boots', number: '036000291452', kind: 'UPC-A', shown: '036000291452' },
    { shop: 'Aldi', number: '9638507', kind: 'EAN-8', shown: '96385074' },
    { shop: 'Spar', number: 'CARD 4321-9', kind: 'Code 128', shown: 'CARD 4321-9' },
    { shop: 'Coop', number: 'ABC-12', kind: 'Code 39', shown: 'ABC-12' },
    {
      shop: 'Lidl',
      number: 'MEMBER 77',
      kind: 'QR code',
      code: 'https://example.com/lidl/77',
      shown: 'MEMBER 77',
    },
  ];
  for (const card of made) {
    await addCard(page, card);
    await expect(page.getByRole('link', { name: new RegExp(card.shop) })).toBeVisible();
  }
  await expect.poll(async () => (await rowsOf(page)).length).toBe(6);
  expect((await rowsOf(page)).map((row) => row.kind).sort()).toEqual(
    ['code128', 'code39', 'ean13', 'ean8', 'qr', 'upca'].sort(),
  );
  // The check digit is in what is held, and what a QR code holds is what was typed for it.
  expect((await rowsOf(page)).find((row) => row.shop === 'Tesco')).toMatchObject({
    number: '5901234123457',
    code: '5901234123457',
  });
  expect((await rowsOf(page)).find((row) => row.shop === 'Lidl')).toMatchObject({
    number: 'MEMBER 77',
    code: 'https://example.com/lidl/77',
  });

  // Each opens full screen: its code drawn, its number in text, and nothing drawn that a scanner could not read.
  for (const card of made) {
    await page.getByRole('link', { name: new RegExp(card.shop) }).click();
    await expect(page).toHaveURL(/\/cards\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: card.shop })).toBeVisible();
    await expect(page.getByRole('img', { name: new RegExp(`^${card.shop}: `) })).toBeVisible();
    await expect(page.getByLabel('Number', { exact: true })).toContainText(card.shown);
    await page.getByRole('link', { name: 'Cards' }).first().click();
    await expect(heading(page)).toBeVisible();
  }
  expect(await violations()).toEqual([]);
});

test('a card opens with no network, and the screen is asked to stay on while it is shown', async ({
  page,
  context,
  baseURL,
}) => {
  await page.addInitScript(() => {
    (window as unknown as { __wake: number }).__wake = 0;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          (window as unknown as { __wake: number }).__wake += 1;
          return { release: async () => undefined };
        },
      },
    });
  });
  await open(page, baseURL);
  await addCard(page, { shop: 'Tesco', number: '590123412345', kind: 'EAN-13' });
  await expect.poll(async () => (await rowsOf(page)).length).toBe(1);
  const id = (await rowsOf(page))[0]?.id ?? '';
  const account = await accountOf(page);
  await expect
    .poll(async () => (await deviceRows(page, account, 'outbox')).length, { timeout: 30_000 })
    .toBe(0);
  await offline(context);
  // The shell answers the address with no network, and the card is read from the device.
  await page.goto(`/cards/${id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Tesco' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('img', { name: /^Tesco: EAN-13/ })).toBeVisible();
  await expect(page.getByLabel('Number', { exact: true })).toHaveText('5901234123457');
  expect(
    await page.evaluate(() => (window as unknown as { __wake: number }).__wake),
  ).toBeGreaterThan(0);
  await page.goto('/cards');
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: /Tesco/ })).toBeVisible();
  // Deleting needs the server, and says so.
  await page.getByRole('link', { name: /Tesco/ }).click();
  await page.getByRole('button', { name: 'Delete this card…' }).click();
  await page.getByRole('button', { name: 'Delete the card' }).click();
  await expect(page.getByText('This needs a connection')).toBeVisible();
  await online(context);
});

test('its Admin changes a card, with a cleared note, and deletes it, which takes it from the grid and the device', async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL);
  await addCard(page, { shop: 'Boots', number: '77', kind: 'Code 128' });
  await page.getByRole('link', { name: /Boots/ }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Change the card' });
  await edit.getByLabel('Shop or brand').fill('Boots Advantage');
  await edit.getByLabel('Name on the card (optional)').fill('A. Lovelace');
  await edit.getByLabel('Note (optional)').fill('Scan before paying');
  await edit.getByRole('button', { name: 'Save the card' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Boots Advantage' })).toBeVisible();
  await expect(page.getByText('A. Lovelace')).toBeVisible();
  await expect(page.getByText('Scan before paying')).toBeVisible();
  await expect
    .poll(async () => (await rowsOf(page))[0]?.shop, { timeout: 10_000 })
    .toBe('Boots Advantage');
  // The note cleared: it is gone from the card.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Change the card' })
    .getByLabel('Note (optional)')
    .fill('');
  await page
    .getByRole('dialog', { name: 'Change the card' })
    .getByRole('button', { name: 'Save the card' })
    .click();
  await expect(page.getByText('Scan before paying')).toHaveCount(0);
  const account = await accountOf(page);
  await expect
    .poll(async () => (await deviceRows(page, account, 'outbox')).length, { timeout: 30_000 })
    .toBe(0);
  expect(await deviceRows(page, account, 'failed')).toEqual([]);

  // Delete asks first; Cancel keeps it, and Delete takes it from the server and the device.
  await page.getByRole('button', { name: 'Delete this card…' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Boots Advantage' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete this card…' }).click();
  await page.getByRole('button', { name: 'Delete the card' }).click();
  await expect(page).toHaveURL('/cards');
  await expect(page.getByText('No cards yet')).toBeVisible();
  await expect.poll(async () => (await deviceRows(page, account, 'card')).length).toBe(0);
});

test('on a phone the cards keep to the width, the footer has the cards, and a card’s code is as wide as the screen', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize(PHONE);
  await signUp(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
  await page.goto('/cards');
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  await waitMoved(page, baseURL ?? '');
  await addCard(page, { shop: 'Tesco', number: '590123412345', kind: 'EAN-13' });
  await expect(page.getByRole('link', { name: /Tesco/ })).toBeVisible();
  // The phone's footer has the cards on its right, as a link that is the page shown.
  await expect(page.getByRole('link', { name: 'Loyalty cards' }).last()).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('link', { name: /Tesco/ }).click();
  const image = page.getByRole('img', { name: /^Tesco: EAN-13/ });
  await expect(image).toBeVisible();
  const box = await image.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(PHONE.width * 0.7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test.describe('a new account, before its move to device encryption', () => {
  // The test holds the move's request back with `page.route`, which in WebKit never sees a request from a page
  // a service worker controls: the move finished at once there, and the form was rightly enabled.
  test.use({ serviceWorkers: 'block' });

  test('a card is added before the group has moved, and the move still comes when the key opens while the working copy is still opening, leaving the card as it was', async ({
    page,
    baseURL,
  }) => {
    test.slow();
    // The move to device encryption needs both the open key and the opened working copy. Delay the
    // working copy's open (only the account's own database, never the SDK's vault store) so the key
    // is certainly open first — the race that once left the group plain for ever. And delay the
    // move's answer, so the card is certainly added before it ends.
    await page.addInitScript(() => {
      const realOpen = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, version) {
        const request = realOpen.call(this, name as string, version);
        if (!String(name).startsWith('shopper-')) return request;
        const add = request.addEventListener.bind(request) as (type: string) => void;
        let delayed = false;
        request.addEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: AddEventListenerOptions | boolean,
        ) => {
          if (!delayed && type === 'success' && typeof listener === 'function') {
            delayed = true;
            const wrapped = (event: Event) => setTimeout(() => listener(event), 5000);
            (add as (t: string, l: EventListener, o?: AddEventListenerOptions | boolean) => void)(
              type,
              wrapped,
              options,
            );
            return;
          }
          (add as (t: string, l: typeof listener, o?: AddEventListenerOptions | boolean) => void)(
            type,
            listener,
            options,
          );
        }) as typeof request.addEventListener;
        return request;
      };
    });
    await page.route('**/api/keys/move*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await route.fallback();
    });
    await signUp(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    await sidebar(page).getByRole('link', { name: 'Loyalty cards' }).click();
    await expect(heading(page)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Add card' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a card' });
    await dialog.getByLabel('Shop or brand').fill('Tesco');
    await dialog.getByLabel('Number', { exact: true }).fill('590123412345');
    await dialog.getByLabel('Kind of code').selectOption({ label: 'EAN-13' });
    // Nothing to wait for, with the move still ten seconds off: the card is encrypted under keys of the person's own, which the move then uses.
    const submit = dialog.getByRole('button', { name: 'Add the card' });
    await expect(submit).toBeEnabled({ timeout: 2_000 });
    await submit.click();
    await expect(page.getByRole('link', { name: /Tesco/ })).toBeVisible();
    await waitMoved(page, baseURL ?? '');
    await page.reload();
    await expect(page.getByRole('link', { name: /Tesco/ })).toBeVisible({ timeout: 30_000 });
  });

  test('with a list shared before the move, which holds the move back for good, a card is still added, kept on the server and opened on the person’s other device', async ({
    page,
    browser,
    baseURL,
  }) => {
    test.slow();
    const base = baseURL ?? '';
    // The move is kept from happening while the list is shared, as it is for a list shared before the account's device had its key.
    let held = true;
    await page.route('**/api/keys/move*', (route) => (held ? route.abort() : route.fallback()));
    const email = await signUp(page);
    const link = await makeLink(page, base);
    const grace = await anotherDevice(browser, base);
    await grace.page.goto(link.path);
    await grace.page.getByRole('link', { name: 'create an account' }).click();
    await fillSignUp(grace.page, { name: 'Grace', email: newEmail('grace'), password: PASSWORD });
    await grace.page.getByRole('button', { name: 'Create account' }).click();
    await keepKit(grace.page);
    await grace.page.getByRole('button', { name: 'Join' }).click();
    await expect(sidebar(grace.page).getByText('Shared with me')).toBeVisible({ timeout: 30_000 });
    await grace.context.close();
    held = false;

    await page.goto('/cards');
    await expect(heading(page)).toBeVisible({ timeout: 30_000 });
    await addCard(page, { shop: 'Tesco', number: '590123412345', kind: 'EAN-13' });
    await expect(page.getByRole('link', { name: /Tesco/ })).toBeVisible();

    // The server has it, and the group is as sealed as it was.
    const onServer = async () => {
      const reply = await page.request.post(`${base}/api/sync`, {
        headers: { origin: base, 'content-type': 'application/json' },
        data: { version: 3, outbox: [], cursors: {} },
      });
      const body = (await reply.json()) as {
        households: { encryption: { state: string }; cards: { encrypted?: object }[] }[];
      };
      return body.households.map((h) => [h.encryption.state, h.cards.length]);
    };
    await expect.poll(onServer, { timeout: 30_000 }).toEqual([['plain', 1]]);

    const other = await anotherDevice(browser, base);
    await other.page.goto('/sign-in');
    await other.page.getByLabel('Email').fill(email);
    await other.page.getByLabel('Password').fill(PASSWORD);
    await other.page.getByRole('button', { name: 'Sign in' }).click();
    await expect(other.page).toHaveURL('/');
    await other.page.goto('/cards');
    await expect(other.page.getByRole('link', { name: /Tesco/ })).toBeVisible({ timeout: 30_000 });
    await other.context.close();
  });
});

test('on a phone the two ways to add a card are icon buttons on the title’s row, at the right', async ({
  page,
}) => {
  await signUp(page);
  await page.setViewportSize(PHONE);
  await page.goto('/cards');
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  const scanButton = page.getByRole('button', { name: 'Scan card' });
  const addButton = page.getByRole('button', { name: 'Add card' });
  const title = await heading(page).boundingBox();
  const scan = await scanButton.boundingBox();
  const add = await addButton.boundingBox();
  if (!title || !scan || !add) throw new Error('the header is not there');
  // The words are put away, and the buttons are still named for a screen reader.
  await expect(scanButton.getByText('Scan card')).toBeHidden();
  await expect(addButton.getByText('Add card')).toBeHidden();
  expect(add.y).toBe(scan.y);
  expect(add.x).toBeGreaterThan(scan.x + scan.width);
  expect(add.y).toBeLessThan(title.y + title.height);
  expect(add.y + add.height).toBeGreaterThan(title.y);
  // Only the page’s own padding is between the last one and the edge.
  expect(add.x + add.width).toBeGreaterThan(PHONE.width - 24);
});
