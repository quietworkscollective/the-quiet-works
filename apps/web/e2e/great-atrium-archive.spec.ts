import { expect, test, type Page } from '@playwright/test';
import { ARCHIVE_RECORDS } from '../src/chambers/great-atrium/contract.ts';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import { action, atrium, closePanel, correctLeg, enterAtrium, readAction, selectObject, solveCircuit } from './great-atrium-helpers.ts';

async function openRoomArchive(page: Page): Promise<void> {
  await atrium(page).getByTestId('ga-room-control-archive').click();
  await expect(atrium(page).getByTestId('ga-archive')).toBeVisible();
}

async function readReference(page: Page, object: 'office-inspection' | 'tomorrow-dispatch'): Promise<void> {
  await selectObject(page, object);
  await readAction(page, 'open-reference-copy');
}

async function triggerAllRecords(page: Page): Promise<void> {
  await readReference(page, 'office-inspection');
  await readReference(page, 'tomorrow-dispatch');

  await selectObject(page, 'bracket');
  await action(page, 'turn-bracket').click();
  await readAction(page, 'read-support-section');
  await readAction(page, 'examine-open-bracket');

  await page.getByTestId('ga-station-low-arm').click();
  await action(page, 'tilt-arm').click();
  await readAction(page, 'rub-leather');
  await readAction(page, 'read-ledger');

  await page.getByTestId('ga-station-repair-anchor').click();
  await action(page, 'lift-repair-tag').click();
  await readAction(page, 'read-repair-note');
  await readAction(page, 'examine-packing-shim');
  await readAction(page, 'turn-spare');

  await page.getByTestId('ga-station-bench').click();
  await readAction(page, 'read-bench-note');

  await page.getByTestId('ga-station-inspection-table').click();
  // The verbs shown are the selected fitting's: the trace belongs to the drawing.
  await selectObject(page, 'drawing');
  await action(page, 'trace-return').click();
  await correctLeg(page, 0);
  await correctLeg(page, 1);
  await correctLeg(page, 2);
}

async function sourceRoomFindings(page: Page): Promise<Record<string, Array<{ id: string; kind: string; title?: string }>>> {
  return page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('unheld.v1') ?? '{}') as {
      found?: Record<string, Array<{ id: string; kind: string; title?: string }>>;
    };
    return stored.found ?? {};
  });
}

test('all eleven triggers file in Atrium order and local reread opens only the chosen record', async ({ page }) => {
  await enterAtrium(page);
  await openRoomArchive(page);
  await expect(atrium(page).getByTestId('ga-archive')).toContainText(COPY.archive.empty);
  await expect(atrium(page).locator('.ga-archive-list')).toHaveCount(0);
  await closePanel(page);

  await triggerAllRecords(page);
  await openRoomArchive(page);
  const records = atrium(page).locator('.ga-archive-list button');
  await expect(records).toHaveText(ARCHIVE_RECORDS.map((record) => record.title));
  const ids = await records.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid')));
  expect(ids).toEqual(ARCHIVE_RECORDS.map((record) => `ga-found-${record.id}`));
  const archiveText = await atrium(page).getByTestId('ga-archive').innerText();
  expect(archiveText).not.toMatch(/\b\d+\s*(?:of|out of|\/)\s*\d+\b|\b(?:count|counts|total|totals|sealed|not yet open)\b/i);

  await atrium(page).getByTestId('ga-found-operating-diagram-return-circuit').click();
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-busy', 'false');
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-label', ARCHIVE_RECORDS.find((record) => record.id === 'operating-diagram-return-circuit')!.title);
});

test('reference copies stay owned by the Atrium when source room records are absent', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('unheld.v1'));
  await enterAtrium(page);
  await readReference(page, 'office-inspection');
  await readReference(page, 'tomorrow-dispatch');

  const found = await sourceRoomFindings(page);
  expect(found['certification-office']).toBeUndefined();
  expect(found['tomorrow-engine']).toBeUndefined();
  expect(found['great-atrium']).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'office-inspection', kind: 'memo' }),
    expect.objectContaining({ id: 'tomorrow-dispatch', kind: 'memo' }),
  ]));
});

test('reference copies do not duplicate existing source room records', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('unheld.v1', JSON.stringify({
      version: 1,
      found: {
        'certification-office': [{ id: 'memo-001', kind: 'memo', title: 'Memo 001' }],
        'tomorrow-engine': [{ id: 'dispatch-ticket', kind: 'memo', title: 'Dispatch ticket' }],
      },
      recognitions: [],
    }));
  });
  await enterAtrium(page);
  const before = await sourceRoomFindings(page);
  await readReference(page, 'office-inspection');
  await readReference(page, 'tomorrow-dispatch');
  const after = await sourceRoomFindings(page);
  expect(after['certification-office']).toEqual(before['certification-office']);
  expect(after['tomorrow-engine']).toEqual(before['tomorrow-engine']);
  expect(after['great-atrium']).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'office-inspection', kind: 'memo' }),
    expect.objectContaining({ id: 'tomorrow-dispatch', kind: 'memo' }),
  ]));
});

test('empty, partial and replay Archives show only records found', async ({ page }) => {
  await enterAtrium(page);
  await openRoomArchive(page);
  await expect(atrium(page).getByTestId('ga-archive')).toContainText(COPY.archive.empty);
  await expect(atrium(page).getByTestId('ga-archive').locator('.ga-archive-list')).toHaveCount(0);
  await closePanel(page);

  await selectObject(page, 'office-inspection');
  await readAction(page, 'open-reference-copy');
  await openRoomArchive(page);
  await expect(atrium(page).locator('.ga-archive-list button')).toHaveText(['Office inspection']);
  await expect(atrium(page).getByTestId('ga-archive')).not.toContainText(/\b(?:count|total|sealed|not yet open)\b/i);
  await closePanel(page);

  // The verbs shown are the selected fitting's: the trace belongs to the drawing.
  await selectObject(page, 'drawing');
  await solveCircuit(page);
  await action(page, 'trace-again').click();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
  await openRoomArchive(page);
  await expect(atrium(page).locator('.ga-archive-list button')).toHaveText([
    'Office inspection',
    ARCHIVE_RECORDS.find((record) => record.id === 'operating-diagram-return-circuit')!.title,
  ]);
});

test('the room Leave action keeps its result for another same-tab entry', async ({ page }) => {
  await enterAtrium(page);
  await solveCircuit(page);
  await atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' }).click();
  await expect(atrium(page)).toHaveCount(0);
  await enterAtrium(page);
  await expect(atrium(page)).toHaveAttribute('data-phase', 'returned');
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
});

test('reload restores every leg and a partially replayed sheet without duplicating the filed circuit', async ({ page }) => {
  await enterAtrium(page);
  await action(page, 'trace-return').click();
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');

  await correctLeg(page, 0);
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'exchange');
  await correctLeg(page, 1);
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'tomorrow');
  await correctLeg(page, 2);
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'returned');

  await action(page, 'trace-again').click();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await correctLeg(page, 0);
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'exchange');
  await openRoomArchive(page);
  await expect(atrium(page).locator('.ga-archive-list button').filter({ hasText: ARCHIVE_RECORDS.find((record) => record.id === 'operating-diagram-return-circuit')!.title })).toHaveCount(1);
});

test('a failed first write survives an in-page Leave and a later successful write survives reload', async ({ page }) => {
  await page.addInitScript(() => {
    // An init script runs again on every load. The store is cleared once, on the first: the reload
    // at the end of this case must find what the visit wrote.
    if (sessionStorage.getItem('atrium-storage-probe') === null) {
      sessionStorage.setItem('atrium-storage-probe', 'started');
      localStorage.removeItem('unheld.v1');
    }
    const probe = { failed: false };
    Object.defineProperty(window, '__atriumStorageProbe', { value: probe });
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'unheld.v1' && !probe.failed) {
        probe.failed = true;
        throw new DOMException('Storage full', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  });
  await enterAtrium(page);
  await action(page, 'trace-return').click();
  await expect(atrium(page).getByTestId('ga-receipt')).toHaveText(COPY.caption.saveVisit);
  expect(await page.evaluate(() => localStorage.getItem('unheld.v1'))).toBeNull();

  await atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' }).click();
  await expect(atrium(page)).toHaveCount(0);
  await page.locator('[aria-label="Doors"]').getByRole('button', { name: 'The Great Atrium, open the door' }).click();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');

  await correctLeg(page, 0);
  await expect(atrium(page).getByTestId('ga-receipt')).toHaveText(COPY.caption.saveDevice);
  const written = await page.evaluate(() => JSON.parse(localStorage.getItem('unheld.v1') ?? 'null')) as {
    roomState?: Record<string, { phase?: string }>;
  } | null;
  expect(written?.roomState?.['great-atrium']?.phase).toBe('exchange');
  await page.reload();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'exchange');
});

test('global Archive reread returns to the selected Atrium record', async ({ page }) => {
  await enterAtrium(page);
  await selectObject(page, 'bracket');
  await action(page, 'turn-bracket').click();
  await readAction(page, 'read-support-section');
  const title = ARCHIVE_RECORDS.find((record) => record.id === 'unfinished-section')!.title;
  const reread = page.locator('#archive [data-room="great-atrium"] .tqw-paper__reread');
  await expect(reread).toHaveAccessibleName(`Read again: ${title}`);
  await reread.click();
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-busy', 'false');
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-label', title);
});
