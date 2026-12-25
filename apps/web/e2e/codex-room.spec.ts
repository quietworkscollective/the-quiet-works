import { expect, test, type Page } from '@playwright/test';
import {
  codexViewport,
  canvas,
  clickAction,
  closeSheet,
  control,
  enterCodexRoom,
  expectLeaveVisible,
  found,
  hit,
  muteCodexRoom,
  openArchive,
  room,
  station,
  waitForMotion,
} from './codex-room-helpers.ts';

async function closeIfOpen(page: Parameters<typeof enterCodexRoom>[0]): Promise<void> {
  if (await room(page).getByTestId('cr-sheet').count() > 0) await closeSheet(page);
}

async function readInteractionState(page: Page) {
  return room(page).evaluate((root) => ({
    phase: root.getAttribute('data-phase'),
    station: root.getAttribute('data-station'),
    object: root.getAttribute('data-object'),
    panel: root.getAttribute('data-panel'),
    register: root.getAttribute('data-register'),
    leaf: root.getAttribute('data-leaf'),
    indexRaised: root.getAttribute('data-index-raised'),
    selection: root.querySelector('[data-testid="cr-selection"]')?.textContent,
    contact: root.querySelector('[data-testid="cr-contact"]')?.getAttribute('data-contact'),
    caption: root.querySelector('[data-testid="cr-caption"]')?.textContent,
  }));
}

test.use(codexViewport);

test.describe('Codex Room investigation', () => {
  test.setTimeout(120_000);

  test('a fresh muted five-step investigation files its main finding and keeps Leave available', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);

    for (const verb of ['read-index', 'open-register', 'turn-leaf-2', 'turn-leaf-3', 'overlay-1976'] as const) {
      await clickAction(page, verb);
      await waitForMotion(page);
      await closeIfOpen(page);
      await expectLeaveVisible(page);
    }

    await openArchive(page);
    await expect(found(page, 'codex-room-accumulated-amendments')).toBeVisible();
    await expect(found(page, 'codex-room-index')).toBeVisible();
    await expect(found(page, 'codex-room-leaf-1972')).toBeVisible();
    await expect(found(page, 'codex-room-leaf-1974')).toBeVisible();
    await expect(found(page, 'codex-room-leaf-1976')).toBeVisible();
    await expect(found(page, 'codex-room-corrected-duplicate')).toBeVisible();
    await expect(found(page, 'codex-room-duplicate-text')).toBeVisible();
    await expectLeaveVisible(page);
  });

  test('alternative order, direct tab actions and repeated commands preserve one finding per record', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'open-register');
    await waitForMotion(page);
    await closeIfOpen(page);
    await station(page, 'index').click();
    await expect(room(page)).toHaveAttribute('data-station', 'index');
    await station(page, 'binder').click();
    await expect(room(page)).toHaveAttribute('data-station', 'binder');
    await expect(room(page)).toHaveAttribute('data-object', 'register');
    await expect(room(page)).toHaveAttribute('data-frame', 'binder');
    await waitForMotion(page);

    let needsWideBinder = false;
    for (const [tab, leaf] of [
      ['tab-2', 'middle'],
      ['tab-3', 'back'],
      ['tab-1', 'front'],
    ] as const) {
      if (needsWideBinder) {
        await station(page, 'index').click();
        await expect(room(page)).toHaveAttribute('data-station', 'index');
        await station(page, 'binder').click();
        await expect(room(page)).toHaveAttribute('data-station', 'binder');
        await expect(room(page)).toHaveAttribute('data-object', 'register');
        await expect(room(page)).toHaveAttribute('data-frame', 'binder');
        await waitForMotion(page);
      }
      await hit(page, tab).click();
      await expect(room(page)).toHaveAttribute('data-leaf', leaf);
      await waitForMotion(page);
      await expectLeaveVisible(page);
      needsWideBinder = true;
    }

    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'read-leaf-1');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'read-leaf-1');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'turn-leaf-3');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'overlay-1976');
    await waitForMotion(page);
    await closeIfOpen(page);
    await openArchive(page);
    await expect(found(page, 'codex-room-leaf-1974')).toHaveCount(1);
    await expect(found(page, 'codex-room-accumulated-amendments')).toHaveCount(1);
  });

  test('a scene tap acts on its fitting and a structural surface ignores the same input', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await hit(page, 'index-board').click();
    await waitForMotion(page);
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');
    await expect(room(page).getByTestId('cr-caption')).toBeVisible();
    await closeIfOpen(page);
    const observed = await readInteractionState(page);
    await station(page, 'binder').click();
    await expect(room(page)).toHaveAttribute('data-station', 'binder');
    await expect(room(page)).toHaveAttribute('data-object', 'register');
    await expect(room(page)).toHaveAttribute('data-frame', 'binder');
    await waitForMotion(page);
    await hit(page, 'register-cover').click();
    await waitForMotion(page);
    await expect(room(page)).toHaveAttribute('data-register', 'open');
    await expect(room(page)).toHaveAttribute('data-leaf', 'front');
    await closeIfOpen(page);
    await expectLeaveVisible(page);

    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeIfOpen(page);
    expect(await readInteractionState(page)).toEqual(observed);
    const structuralState = await readInteractionState(page);
    await canvas(page).click({ position: { x: 2, y: 2 } });
    await waitForMotion(page);
    expect(await readInteractionState(page)).toEqual(structuralState);
    await expectLeaveVisible(page);
  });

  test('station and object selections keep the single tray and room exit available', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    for (const id of ['binder', 'frame', 'index'] as const) {
      await station(page, id).click();
      await expect(room(page)).toHaveAttribute('data-station', id);
      await expect(room(page).getByTestId('cr-tray')).toHaveCount(1);
      await expectLeaveVisible(page);
    }
    await control(page, 'objects').click();
    await expect(room(page).getByTestId('cr-objects')).toBeVisible();
    await expectLeaveVisible(page);
    await control(page, 'close').click();
    await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
    await expectLeaveVisible(page);
  });
});
