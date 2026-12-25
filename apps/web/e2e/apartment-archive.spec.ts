import { expect, test } from '@playwright/test';
import {
  action,
  apartment,
  closeSheet,
  control,
  enterApartment,
  filing,
  found,
  openArchive,
  selectObject,
} from './apartment-helpers.ts';

const manifestOrder = [
  'missed-call', 'unpaid-bill', 'bent-house-key-note', 'under-saucer',
  'apartment-service-card', 'apartment-shopping-list', 'bent-house-key', 'repair-patch',
  'saucer-inscription', 'apartment-tin-packing', 'phone-message', 'a-transmission-recorded',
] as const;

async function orderedReaderIds(page: import('@playwright/test').Page): Promise<string[]> {
  return apartment(page).locator('[data-testid^="ap-reader-"]').evaluateAll((members) => members.map((member) => member.getAttribute('data-testid') ?? ''));
}

test.describe('Apartment Archive', () => {
  test.setTimeout(180_000);

  test('the empty Archive stays found-only, then all twelve triggers file in manifest order', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await openArchive(page);
    const emptyArchive = apartment(page).getByTestId('ap-archive');
    await expect(emptyArchive.locator('[data-testid^="ap-found-"]')).toHaveCount(0);
    await expect(emptyArchive).not.toContainText(/\b(?:count|counts|total|totals|sealed|not yet open)\b/i);
    await closeSheet(page);

    await action(page, 'open-service-flap').click();
    await selectObject(page, 'phone');
    await action(page, 'lift-phone').click();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    // Each record opens independently; the reader lists them in order once both have opened.
    await expect.poll(() => orderedReaderIds(page)).toEqual(['ap-reader-phone-message', 'ap-reader-missed-call']);
    await closeSheet(page);

    await selectObject(page, 'bill');
    await action(page, 'read-bill').click();
    await expect(filing(page, 'unpaid-bill')).toHaveCount(1);
    await closeSheet(page);

    await selectObject(page, 'service-papers');
    await action(page, 'read-service-papers').click();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    // Each record opens independently; the reader lists them in order once both have opened.
    await expect.poll(() => orderedReaderIds(page)).toEqual(['ap-reader-bent-house-key-note', 'ap-reader-apartment-service-card']);
    await expect(filing(page, 'bent-house-key-note')).toHaveCount(1);
    await expect(filing(page, 'apartment-service-card')).toHaveCount(1);
    await closeSheet(page);

    await selectObject(page, 'cup-saucer');
    await action(page, 'lift-cup').click();
    await expect(filing(page, 'under-saucer')).toHaveCount(1);
    await closeSheet(page);
    await action(page, 'turn-saucer').click();
    await expect(filing(page, 'saucer-inscription')).toHaveCount(1);
    await closeSheet(page);
    await action(page, 'reread-saucer').click();
    await expect(apartment(page).getByTestId('ap-reader-saucer-inscription')).toBeVisible();
    await closeSheet(page);
    await action(page, 'set-cup-down').click();

    await selectObject(page, 'shopping-list');
    await action(page, 'turn-magnet').click();
    await expect(filing(page, 'apartment-shopping-list')).toHaveCount(1);
    await closeSheet(page);

    await selectObject(page, 'bent-key');
    await action(page, 'examine-key').click();
    await expect(filing(page, 'bent-house-key')).toHaveCount(1);
    await closeSheet(page);

    await selectObject(page, 'cushion');
    await action(page, 'lift-cushion').click();
    await expect(filing(page, 'repair-patch')).toHaveCount(1);
    await closeSheet(page);
    await action(page, 'replace-cushion').click();
    await action(page, 'lift-cushion').click();
    await expect(apartment(page).getByTestId('ap-reader-repair-patch')).toBeVisible();
    await closeSheet(page);

    await selectObject(page, 'repair-cover');
    await action(page, 'lift-repair-cover').click();
    await expect(filing(page, 'apartment-tin-packing')).toHaveCount(1);
    await closeSheet(page);

    await selectObject(page, 'transmitter');
    await action(page, 'test').click();
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await expect(apartment(page).getByTestId('ap-reader')).toHaveCount(0);

    await selectObject(page, 'table-plate');
    await action(page, 'read-plate').click();
    await expect(apartment(page).getByTestId('ap-transcription')).toBeVisible();
    await closeSheet(page);
    await selectObject(page, 'transmitter');
    await action(page, 'close-service-flap').click();
    await action(page, 'open-service-flap').click();
    await selectObject(page, 'service-tag');
    await action(page, 'read-service-tag').click();
    await expect(apartment(page).getByTestId('ap-transcription')).toBeVisible();
    await closeSheet(page);

    await openArchive(page);
    const archivedIds = await apartment(page).getByTestId('ap-archive')
      .locator('[data-testid^="ap-found-"]')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid') ?? ''));
    expect(archivedIds).toEqual(manifestOrder.map((id) => `ap-found-${id}`));
    await expect(found(page, 'missed-call')).toHaveCount(1);
    await expect(found(page, 'phone-message')).toHaveCount(1);
  });

  test('a Test-first result is committed without a reader and restores after reload and room re-entry', async ({ page }) => {
    await enterApartment(page);
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await expect(apartment(page).getByTestId('ap-reader')).toHaveCount(0);
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');

    await page.reload();
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await openArchive(page);
    await expect(found(page, 'a-transmission-recorded')).toHaveCount(1);
    await closeSheet(page);
    await control(page, 'leave').click();
    await expect(apartment(page)).toHaveCount(0);

    await page.goto('/apartment');
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await openArchive(page);
    await expect(found(page, 'a-transmission-recorded')).toHaveCount(1);
  });

  test('an eligible local reread opens the chosen record without duplicating it', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await selectObject(page, 'phone');
    await action(page, 'lift-phone').click();
    await closeSheet(page);
    await openArchive(page);
    const call = found(page, 'missed-call');
    await call.click();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    await expect(apartment(page).getByTestId('ap-reader-missed-call')).toBeVisible();
    await closeSheet(page);
    await openArchive(page);
    await found(page, 'missed-call').click();
    await expect(apartment(page).getByTestId('ap-reader-missed-call')).toBeVisible();
    await closeSheet(page);
    await openArchive(page);
    await expect(apartment(page).getByTestId('ap-archive').locator('[data-testid="ap-found-missed-call"]')).toHaveCount(1);
  });

  test('retired identities are filtered while valid findings remain canonical', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('unheld.v1', JSON.stringify({
        version: 1,
        found: { apartment: [
          { id: 'missed-call', kind: 'memo', title: 'ignored imported title' },
          { id: 'fourth-line', kind: 'memo', title: 'retired' },
          { id: 'reply-options-default', kind: 'memo', title: 'retired' },
        ] },
        roomState: { apartment: {
          version: 1, flapOpen: false, tested: false, wheelAngle: 0, shutterOpen: false,
          repairCoverOpen: false, phoneUp: false, cupPose: 'seated', listOpen: false,
          cushionUp: false, billOpen: false, servicePapersOpen: false, saucerNoteOpen: false,
          tablePlateRaised: false, serviceTagTurned: false, found: ['missed-call', 'fourth-line', 'reply-options-default'],
        } },
        recognitions: [],
      }));
    });
    await enterApartment(page);
    await openArchive(page);
    await expect(found(page, 'missed-call')).toBeVisible();
    await expect(found(page, 'fourth-line')).toHaveCount(0);
    await expect(found(page, 'reply-options-default')).toHaveCount(0);
    await expect(apartment(page).getByTestId('ap-archive')).not.toContainText('ignored imported title');
  });

  test('a raised phone can reread correspondence without filing the missed-call memo', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('unheld.v1', JSON.stringify({
        version: 1,
        found: {},
        roomState: { apartment: {
          version: 1, flapOpen: false, tested: false, wheelAngle: 0, shutterOpen: false,
          repairCoverOpen: false, phoneUp: true, cupPose: 'seated', listOpen: false,
          cushionUp: false, billOpen: false, servicePapersOpen: false, saucerNoteOpen: false,
          tablePlateRaised: false, serviceTagTurned: false, found: [],
        } },
        recognitions: [],
      }));
    });
    await enterApartment(page);
    await selectObject(page, 'phone');
    await action(page, 'read-correspondence').click();
    await expect(filing(page, 'phone-message')).toHaveCount(1);
    await expect(filing(page, 'missed-call')).toHaveCount(0);
    await expect(apartment(page).getByTestId('ap-reader-phone-message')).toBeVisible();
    await closeSheet(page);
    await openArchive(page);
    await expect(found(page, 'phone-message')).toHaveCount(1);
    await expect(found(page, 'missed-call')).toHaveCount(0);
  });

  test('global Archive reread, import and Forget preserve the room allowlist', async ({ page }) => {
    await enterApartment(page);
    await selectObject(page, 'phone');
    await action(page, 'lift-phone').click();
    await closeSheet(page);
    await page.goto('/');
    const globalArchive = page.locator('#archive');
    await globalArchive.scrollIntoViewIfNeeded();
    const reread = globalArchive.locator('[data-room="apartment"] .tqw-paper__reread');
    await expect(reread).toHaveCount(2);
    await reread.nth(1).click();
    await expect(apartment(page)).toBeVisible();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    await expect(apartment(page).getByTestId('ap-reader-phone-message')).toBeVisible();
    await closeSheet(page);

    await page.goto('/');
    await page.locator('#archive .tqw-archive__forget-button').click();
    const firstConfirm = page.getByRole('dialog');
    await expect(firstConfirm).toBeVisible();
    await firstConfirm.locator('.tqw-forget__button--confirm').click();

    const archiveInput = page.locator('#archive input[type="file"]');
    await archiveInput.setInputFiles({
      name: 'unheld-discoveries.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 1,
        found: { apartment: [{ id: 'bent-house-key', kind: 'specimen', title: 'ignored imported title' }] },
        recognitions: [],
      })),
    });
    await expect(page.locator('#archive [data-room="apartment"] .tqw-paper__reread')).toHaveCount(1);
    await expect(page.locator('#archive')).not.toContainText('ignored imported title');

    await page.locator('#archive .tqw-archive__forget-button').click();
    const confirm = page.getByRole('dialog');
    await expect(confirm).toBeVisible();
    await confirm.locator('.tqw-forget__button--confirm').click();
    await expect(page.locator('#archive [data-room="apartment"]')).toHaveCount(0);
  });

  test('a refused storage write leaves the room playable with visit-only receipt', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Storage.prototype, 'setItem', {
        configurable: true,
        value() { throw new DOMException('blocked', 'QuotaExceededError'); },
      });
    });
    await enterApartment(page);
    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await expect(apartment(page).getByTestId('ap-receipt')).toContainText(/visit/i);
    await action(page, 'test').click();
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await expect(apartment(page)).toBeVisible();
  });
});
