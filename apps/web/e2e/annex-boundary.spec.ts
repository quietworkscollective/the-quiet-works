import { expect, test } from '@playwright/test';
import { door, expectSpine } from './helpers.ts';

test.describe('Outline Room public release gate', () => {
  test('the direct route opens the public room in text mode', async ({ page }) => {
    await page.goto('/outline-room?mode=text');
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'outline-room');
    await expect(page.locator('.annex-codex-room')).toBeVisible();
  });

  test('the Outline Room door shows the open state in the corridor', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Enter The Quiet Works' }).click();
    await expectSpine(page, 'corridor');

    await expect(door(page, 'The Outline Room', 'open')).toBeAttached();
    await expect(door(page, 'The Outline Room', 'sealed')).toHaveCount(0);
  });
});
