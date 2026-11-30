import { expect, type Page } from '@playwright/test';
import { PHONE, seedItems, signUp, test } from './helpers';

/**
 * Swiping from a list to the one beside it, on a phone (DESIGN.md §16.5). The drags are real touches through the browser's own gesture handling, so that
 * what scrolls and what swipes is the browser's answer and not the test's. Chromium only: Playwright drives touches through its protocol, which WebKit does
 * not offer, so on Safari's engine this is checked by hand.
 */
test.use({ viewport: PHONE, hasTouch: true });
test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'real touches are driven in Chromium only',
);

type Point = [x: number, y: number];

/** One finger, down at the first point, through the others, and up at the last. */
async function drag(page: Page, ...path: [Point, Point, ...Point[]]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
    });
  const [start, ...rest] = path;
  await send('touchStart', start);
  let from = start;
  for (const to of rest) {
    for (let step = 1; step <= 6; step++)
      await send('touchMove', [
        from[0] + ((to[0] - from[0]) * step) / 6,
        from[1] + ((to[1] - from[1]) * step) / 6,
      ]);
    from = to;
  }
  await send('touchEnd');
  await cdp.detach();
}

const address = (page: Page) => new URL(page.url()).pathname;
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
/** Long enough for a drag that should have done nothing to have done it. */
const settle = (page: Page) => page.waitForTimeout(1_000);

/** A second list, made from the header's drawer, which is then the one shown. */
async function addList(page: Page, name: string): Promise<string> {
  await page.getByRole('button', { name: 'Open the navigation' }).click();
  await page
    .getByRole('dialog', { name: 'Shopper' })
    .getByRole('button', { name: 'New list' })
    .click();
  await page.getByRole('textbox', { name: 'Name of the new list' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(heading(page, name)).toBeVisible();
  await settle(page);
  return address(page);
}

async function newAccount(page: Page): Promise<string> {
  await signUp(page);
  await expect(heading(page, 'Groceries')).toBeVisible();
  return address(page);
}

/**
 * Whether this build of the browser scrolls for a finger sent through its protocol at all, found on a page of the test's own: CI's headless Chromium did not
 * for the protocol's scroll gesture, and a build that cannot be made to scroll says nothing about Shopper. `phone.spec.ts` checks in every browser that
 * nothing on a list forbids the scroll.
 */
async function scrollsByTouch(page: Page): Promise<boolean> {
  const probe = await page.context().newPage();
  await probe.setContent(
    '<meta name="viewport" content="width=device-width"><div style="height:100vh;overflow:auto"><div style="height:3000px"></div></div>',
  );
  await drag(probe, [180, 600], [180, 250]);
  const moved = await probe
    .waitForFunction(() => (document.querySelector('div')?.scrollTop ?? 0) > 100, undefined, {
      timeout: 3_000,
    })
    .then(
      () => true,
      () => false,
    );
  await probe.close();
  return moved;
}

test('a long list scrolls under a finger', async ({ page, baseURL }) => {
  test.skip(
    !(await scrollsByTouch(page)),
    'this browser build does not scroll for a finger sent through the protocol',
  );
  await newAccount(page);
  await seedItems(
    page,
    Array.from({ length: 30 }, (_, n) => ({ name: `Thing ${n + 1}`, category: 'dairy-eggs' })),
    baseURL ?? '',
  );
  await expect(page.getByRole('checkbox', { name: /Thing 30$/ })).toBeAttached({ timeout: 20_000 });
  const marker = page.getByRole('checkbox', { name: /Thing 5$/ });
  const before = (await marker.boundingBox())?.y ?? 0;
  await drag(page, [180, 600], [180, 250]);
  await expect.poll(async () => (await marker.boundingBox())?.y).toBeLessThan(before - 100);
});

test('a swipe goes to the list beside this one, round at both ends', async ({ page }) => {
  const groceries = await newAccount(page);
  const pharmacy = await addList(page, 'Pharmacy');
  // On the words of an empty list, which are no control; the page is theirs to the bottom.
  await drag(page, [300, 600], [80, 610]);
  await expect(heading(page, 'Groceries')).toBeVisible();
  expect(address(page)).toBe(groceries);
  await settle(page);
  await drag(page, [80, 600], [300, 590]);
  await expect(heading(page, 'Pharmacy')).toBeVisible();
  expect(address(page)).toBe(pharmacy);
});

test('a drag that sets off up or down changes nothing, wherever it goes next', async ({ page }) => {
  await newAccount(page);
  const pharmacy = await addList(page, 'Pharmacy');
  // Mostly vertical, drifting well past a swipe's distance sideways.
  await drag(page, [250, 650], [170, 350]);
  await settle(page);
  expect(address(page)).toBe(pharmacy);
  // Down first, then a long way across.
  await drag(page, [300, 500], [300, 450], [60, 450]);
  await settle(page);
  expect(address(page)).toBe(pharmacy);
});

test('a swipe inside the Share dialog stays in it', async ({ page }) => {
  await newAccount(page);
  const pharmacy = await addList(page, 'Pharmacy');
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog').first();
  await expect(dialog).toBeVisible();
  await settle(page);
  const box = await dialog.boundingBox();
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await drag(page, [300, y], [60, y]);
  await settle(page);
  expect(address(page)).toBe(pharmacy);
  await expect(dialog).toBeVisible();
});

test('a swipe from a tick box ticks and moves nothing; one from a row’s name moves and opens nothing', async ({
  page,
  baseURL,
}) => {
  const groceries = await newAccount(page);
  await seedItems(page, [{ name: 'Milk', category: 'dairy-eggs' }], baseURL ?? '');
  const milk = page.getByRole('checkbox', { name: 'Milk' });
  await expect(milk).toBeVisible({ timeout: 20_000 });
  const pharmacy = await addList(page, 'Pharmacy');
  await page.goto(groceries);
  await expect(milk).toBeVisible();
  await settle(page);

  const box = await milk.boundingBox();
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await drag(page, [(box?.x ?? 0) + (box?.width ?? 0) / 2, y], [300, y]);
  await settle(page);
  expect(address(page)).toBe(groceries);
  await expect(milk).not.toBeChecked();

  const name = await page.getByText('Milk', { exact: true }).boundingBox();
  const row = (name?.y ?? 0) + (name?.height ?? 0) / 2;
  await drag(page, [(name?.x ?? 0) + 5, row], [(name?.x ?? 0) + 240, row]);
  await expect(heading(page, 'Pharmacy')).toBeVisible();
  expect(address(page)).toBe(pharmacy);
  await expect(page.getByRole('complementary', { name: /Item:/ })).toHaveCount(0);
});
