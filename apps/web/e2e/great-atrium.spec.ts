import { expect, test } from '@playwright/test';
import { ARCHIVE_RECORDS } from '../src/chambers/great-atrium/contract.ts';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import { action, atrium, enterAtrium, mute, wrongStopsAtEveryLeg } from './great-atrium-helpers.ts';

test('a fresh muted trace reads each source, resists every wrong stop, and survives Leave', async ({ page }) => {
  await enterAtrium(page);
  await mute(page);
  await expect(atrium(page)).toHaveAttribute('data-phase', 'parked');
  await expect(atrium(page).getByTestId('ga-reader')).toHaveCount(0);
  await expect(atrium(page).getByTestId('ga-source-current')).toContainText(COPY.source['memo-onward']);
  await expect(atrium(page).getByTestId('ga-caption')).toHaveText(COPY.caption.arrival);

  await action(page, 'trace-return').click();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await wrongStopsAtEveryLeg(page);

  await expect(atrium(page)).toHaveAttribute('data-phase', 'returned');
  await expect(atrium(page).getByTestId('ga-caption')).toHaveText(COPY.caption.circuitTraced);
  await expect(atrium(page).getByTestId('ga-filing')).toContainText(ARCHIVE_RECORDS.find((record) => record.id === 'operating-diagram-return-circuit')!.title);
  await expect(atrium(page).getByTestId('ga-result')).toBeVisible();

  await atrium(page).getByTestId('ga-exit').getByRole('button', { name: COPY.exit.leave }).click();
  await expect(atrium(page)).toHaveCount(0);
  await page.goto('/great-atrium?mode=text');
  await expect(atrium(page)).toHaveAttribute('data-phase', 'returned');
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
  await expect(atrium(page).getByTestId('ga-filing')).toContainText(ARCHIVE_RECORDS.find((record) => record.id === 'operating-diagram-return-circuit')!.title);
});
