import { expect, type Page } from '@playwright/test';
import { PHONE, recordViolations, seedItems, signUp, test } from './helpers';

/**
 * The phone, in a browser (tasks 8.8 and 22.11): the design system's footer (Home and Inventory, the lists' grid, the loyalty cards and Settings), the way back to the lists, the add field at the top, ticking and a long
 * press to edit, the item's dialog the whole screen, and nothing that scrolls sideways at a phone's width. The same routes and the same data as on a wide
 * screen: only what is drawn differs, so the wide screen has no footer.
 */
const footer = (page: Page) => page.getByRole('navigation', { name: 'App navigation' });
const nothingSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('a wide screen has no footer', async ({ page }) => {
  await signUp(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
  await expect(footer(page).getByRole('button', { name: 'Lists' })).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE });

  test('the footer is Home, Inventory, the lists’ grid, the cards and Settings; the header opens the sidebar’s drawer', async ({
    page,
  }) => {
    const violations = await recordViolations(page);
    await signUp(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    await expect(footer(page).getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(footer(page).getByRole('link', { name: 'Inventory' })).toBeVisible();
    await footer(page).getByRole('button', { name: 'Lists' }).click();
    const grid = page.getByRole('dialog', { name: 'Lists' });
    await expect(grid.getByRole('link', { name: /Groceries/ })).toBeVisible();
    await expect(grid.getByRole('button', { name: 'New list' })).toBeVisible();
    expect(await nothingSideways(page)).toBe(true);
    // Choosing the list that is shown closes it too.
    await grid.getByRole('link', { name: /Groceries/ }).click();
    await expect(grid).toHaveCount(0);

    // The header's button opens the frame's own drawer, with the sidebar's places.
    await page.getByRole('button', { name: 'Open the navigation' }).click();
    const drawer = page.getByRole('dialog', { name: 'Shopper' });
    await expect(drawer.getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'New list' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);

    // The footer's links mark the page shown. There is no app launcher on a phone.
    await footer(page).getByRole('link', { name: 'Loyalty cards' }).click();
    await expect(page).toHaveURL(/\/cards$/);
    await expect(footer(page).getByRole('link', { name: 'Loyalty cards' })).toHaveAttribute(
      'aria-current',
      /.+/,
    );
    await footer(page).getByRole('link', { name: 'Inventory' }).click();
    await expect(page).toHaveURL(/\/inventory$/);
    await expect(page.getByRole('button', { name: 'Apps' })).toHaveCount(0);
    expect(await nothingSideways(page)).toBe(true);
    expect(await violations()).toEqual([]);
  });

  test('Settings is in the footer, and in the avatar’s menu', async ({ page }) => {
    await signUp(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    await footer(page).getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('button', { name: 'Preferences' })).toBeVisible();
    await settings.getByRole('button', { name: /close/i }).click();
    await expect(settings).toHaveCount(0);
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(settings).toBeVisible();
  });

  test('New list from the footer’s grid opens its dialog, and the grid then has both lists', async ({
    page,
  }) => {
    await signUp(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    const grid = page.getByRole('dialog', { name: 'Lists' });
    await footer(page).getByRole('button', { name: 'Lists' }).click();
    await grid.getByRole('button', { name: 'New list' }).click();
    const dialog = page.getByRole('dialog', { name: 'New list' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Name of the new list' }).fill('Pharmacy');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Pharmacy' })).toBeVisible();
    await expect(grid).toHaveCount(0);

    await footer(page).getByRole('button', { name: 'Lists' }).click();
    await expect(grid.getByRole('link', { name: /Pharmacy/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await grid.getByRole('link', { name: /Groceries/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    await expect(grid).toHaveCount(0);
  });

  test('nothing under a finger on a list forbids scrolling it up and down', async ({
    page,
    baseURL,
  }) => {
    await signUp(page);
    await seedItems(page, [{ name: 'Milk', category: 'dairy-eggs' }], baseURL ?? '');
    const row = page.getByText('Milk', { exact: true });
    await expect(row).toBeVisible({ timeout: 15_000 });
    // A finger on a row may scroll only if every element from it to the top of the page allows it, whatever the swipe between lists asks for (§16.5).
    const forbidding = await row.evaluate((start) => {
      const found: string[] = [];
      for (let node: Element | null = start; node; node = node.parentElement) {
        const action = getComputedStyle(node).touchAction || 'auto';
        if (action !== 'auto' && action !== 'manipulation' && !action.includes('pan-y'))
          found.push(`${node.tagName} ${node.className}: ${action}`);
      }
      return found;
    });
    expect(forbidding).toEqual([]);
  });

  test('a list is used end to end: add, tick, open the item by a tap and by the pencil, with nothing sideways', async ({
    page,
    baseURL,
  }) => {
    await signUp(page);
    await seedItems(page, [{ name: 'Milk', category: 'dairy-eggs' }], baseURL ?? '');
    const field = page.getByRole('combobox', { name: 'Add an item' });
    await field.focus({ timeout: 15_000 });
    // The add field is the first thing on a list, above the items.
    const fieldBox = await field.boundingBox();
    const firstRow = await page.getByRole('checkbox', { name: /Milk/ }).boundingBox();
    expect(fieldBox && firstRow && fieldBox.y < firstRow.y).toBe(true);
    await page.keyboard.type('bread');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('checkbox', { name: /Bread/ })).toBeVisible();
    await page.getByRole('checkbox', { name: /Milk/ }).click();
    await expect(page.getByRole('button', { name: /Bought \(1\)/ })).toBeVisible();
    expect(await nothingSideways(page)).toBe(true);

    // A tap on the row, away from its checkbox, opens the item as a page of its own and ticks nothing; there is no long press on a list (RFC 0005).
    await page.getByText('Bread', { exact: true }).click();
    const panel = page.getByRole('complementary', { name: /Item: Bread/ });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(PHONE.width - 1);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /Bread/ })).not.toBeChecked();

    // The pencil is a target a finger can hit.
    const pencil = await page.getByRole('button', { name: 'Edit Bread' }).boundingBox();
    expect(Math.min(pencil?.width ?? 0, pencil?.height ?? 0)).toBeGreaterThanOrEqual(32);
    await page.getByRole('button', { name: 'Edit Bread' }).click();
    await expect(panel).toBeVisible();
    expect(await nothingSideways(page)).toBe(true);
  });
});
