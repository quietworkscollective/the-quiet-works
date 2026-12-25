import { expect, test, type Page } from '@playwright/test';
import {
  codexViewport,
  clickAction,
  closeSheet,
  control,
  enterCodexRoom,
  expectAuthenticatedReader,
  expectLeaveVisible,
  found,
  openArchive,
  room,
  waitForMotion,
} from './codex-room-helpers.ts';
import { door } from './helpers.ts';

const RECORD_IDS = [
  'codex-room-accumulated-amendments',
  'codex-room-binding-order',
  'codex-room-repaired-binding',
  'codex-room-corrected-duplicate',
  'codex-room-index',
  'codex-room-leaf-1972',
  'codex-room-leaf-1974',
  'codex-room-leaf-1976',
  'codex-room-duplicate-text',
] as const;

async function closeIfOpen(page: Page): Promise<void> {
  if (await room(page).getByTestId('cr-sheet').count() > 0) await closeSheet(page);
}

async function completeInvestigation(page: Page): Promise<void> {
  for (const verb of ['read-index', 'open-register', 'turn-leaf-2', 'turn-leaf-3', 'overlay-1976', 'lift-cloth-guard'] as const) {
    await clickAction(page, verb);
    await waitForMotion(page);
    await closeIfOpen(page);
  }
}

test.use(codexViewport);

test.describe('Codex Room Archive and restore', () => {
  test.setTimeout(180_000);

  test('empty and partial Archives show only canonical found entries without totals', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await openArchive(page);
    await expect(room(page).getByTestId('cr-archive').locator('[data-testid^="cr-found-"]')).toHaveCount(0);
    const emptyText = await room(page).getByTestId('cr-archive').innerText();
    expect(emptyText).not.toMatch(/\b\d+\s*(?:of|out of|\/)\s*\d+\b|\b(?:count|counts|total|totals|unfound)\b/i);
    await closeSheet(page);

    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeIfOpen(page);
    await openArchive(page);
    await expect(found(page, 'codex-room-binding-order')).toBeVisible();
    await expect(found(page, 'codex-room-index')).toBeVisible();
    await expect(room(page).getByTestId('cr-archive').locator('[data-testid^="cr-found-"]')).toHaveCount(2);
    const partialText = await room(page).getByTestId('cr-archive').innerText();
    expect(partialText).not.toMatch(/\b\d+\s*(?:of|out of|\/)\s*\d+\b|\b(?:count|counts|total|totals|unfound)\b/i);
    await expect(found(page, 'codex-room-leaf-1976')).toHaveCount(0);
  });

  test('all nine filings reread only authenticated record bodies in canonical Archive order', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await completeInvestigation(page);
    await openArchive(page);
    const entries = room(page).getByTestId('cr-archive').locator('[data-testid^="cr-found-"]');
    await expect(entries).toHaveCount(9);
    const ids = await entries.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')?.replace('cr-found-', '') ?? ''));
    expect(ids).toEqual(RECORD_IDS);
    const archiveText = await room(page).getByTestId('cr-archive').innerText();
    expect(archiveText).not.toMatch(/\b\d+\s*(?:of|out of|\/)\s*\d+\b|\b(?:count|counts|total|totals|unfound|sealed)\b/i);

    for (const recordId of RECORD_IDS) {
      await found(page, recordId).click();
      await expectAuthenticatedReader(page, recordId);
      await expectLeaveVisible(page);
      await closeSheet(page);
      await openArchive(page);
      await expect(room(page).getByTestId('cr-archive').locator('[data-testid^="cr-found-"]')).toHaveCount(9);
    }
  });

  test('a partial restore survives reload while incomplete motion settles to its committed target', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeIfOpen(page);
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');

    await clickAction(page, 'open-register');
    await page.waitForTimeout(70);
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(room(page)).toHaveAttribute('data-register', 'open');
    await clickAction(page, 'turn-leaf-2');
    await waitForMotion(page);
    await closeIfOpen(page);
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-leaf', 'middle');
    await openArchive(page);
    await expect(found(page, 'codex-room-leaf-1972')).toBeVisible();
    await closeSheet(page);

    await clickAction(page, 'turn-leaf-3');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'overlay-1976');
    await waitForMotion(page);
    await closeIfOpen(page);
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-duplicate-down', 'true');
    await openArchive(page);
    await expect(found(page, 'codex-room-corrected-duplicate')).toBeVisible();
    await closeSheet(page);
    await clickAction(page, 'lift-cloth-guard');
    await waitForMotion(page);
    await closeIfOpen(page);
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-guard-lifted', 'true');
    await openArchive(page);
    await expect(found(page, 'codex-room-repaired-binding')).toBeVisible();
  });

  test('corridor re-entry resets the physical presentation and retains found records', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeIfOpen(page);
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');
    await control(page, 'leave').click();
    await expect(room(page)).toHaveCount(0);
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');
    const target = door(page, 'The Codex Room', 'open');
    await target.focus();
    await page.keyboard.press('Enter');
    await expect(room(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(room(page)).toHaveAttribute('data-index-raised', 'false');
    await openArchive(page);
    await expect(found(page, 'codex-room-index')).toBeVisible();
    await expect(found(page, 'codex-room-binding-order')).toBeVisible();
  });

  test('the first payoff is filed once and unfound archive titles remain absent', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    for (const verb of ['read-index', 'open-register', 'turn-leaf-2', 'turn-leaf-3', 'overlay-1976'] as const) {
      await clickAction(page, verb);
      await waitForMotion(page);
      await closeIfOpen(page);
    }
    await openArchive(page);
    await expect(found(page, 'codex-room-accumulated-amendments')).toHaveCount(1);
    await expect(room(page).getByTestId('cr-archive').locator('[data-testid^="cr-found-codex-room-"]')).toHaveCount(8);
    await expectLeaveVisible(page);
  });

  test('a refused first storage write stays playable and a later action retries persistence', async ({ page }) => {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      let fail = true;
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === 'unheld.v1' && fail) {
          fail = false;
          throw new DOMException('Storage full', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    });
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await expect(room(page).getByTestId('cr-receipt')).toContainText(/visit/i);
    await closeIfOpen(page);
    await clickAction(page, 'open-register');
    await waitForMotion(page);
    await page.reload();
    await expect(room(page)).toHaveAttribute('data-register', 'open');
    await openArchive(page);
    await expect(found(page, 'codex-room-index')).toBeVisible();
  });

  test('global reread, import and Forget retain canonical room identities', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('unheld.v1', JSON.stringify({
        version: 1,
        found: { 'codex-room': [{ id: 'codex-room-index', kind: 'line' }] },
        recognitions: [],
      }));
    });
    await enterCodexRoom(page);
    await page.goto('/');
    const global = page.locator('#archive');
    await global.scrollIntoViewIfNeeded();
    const reread = global.locator('[data-room="codex-room"] .tqw-paper__reread');
    await expect(reread).toHaveCount(1);
    await reread.first().click();
    await expect(room(page)).toBeVisible();
    await expectAuthenticatedReader(page, 'codex-room-index');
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
        found: { 'codex-room': [{ id: 'codex-room-index', kind: 'line', title: 'ignored imported title' }] },
        recognitions: [],
      })),
    });
    await expect(page.locator('#archive [data-room="codex-room"] .tqw-paper__reread')).toHaveCount(1);
    await expect(global).not.toContainText('ignored imported title');
    await page.locator('#archive .tqw-archive__forget-button').click();
    const confirm = page.getByRole('dialog');
    await expect(confirm).toBeVisible();
    await confirm.locator('.tqw-forget__button--confirm').click();
    await expect(page.locator('#archive [data-room="codex-room"]')).toHaveCount(0);
  });

  test('closing a pending reader prevents stale asynchronous work from reopening the sheet', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('unheld.v1', JSON.stringify({
        version: 1,
        found: { 'codex-room': [{ id: 'codex-room-index', kind: 'line' }] },
        recognitions: [],
      }));
    });
    await enterCodexRoom(page);
    await openArchive(page);
    await found(page, 'codex-room-index').click();
    await control(page, 'close').click();
    await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
    await page.waitForTimeout(250);
    await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
    await expectLeaveVisible(page);
  });
});
