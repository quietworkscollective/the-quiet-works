import { expect, test } from '@playwright/test';
import { codexViewport, action, canvas, canvasHost, clickAction, closeSheet, control, dragToYaw, enterCodexRoom, expectLeaveVisible, hit, muteCodexRoom, object, requireVisualHook, room, station, turnWithArrow, waitForMotion } from './codex-room-helpers.ts';
import { closeMenu, door, openMenu } from './helpers.ts';

async function closeIfOpen(page: Parameters<typeof enterCodexRoom>[0]): Promise<void> {
  if (await room(page).getByTestId('cr-sheet').count() > 0) await closeSheet(page);
}

test.use(codexViewport);

test.describe('Codex Room access and input', () => {
  test('keyboard visitors can enter the released text route and leave by the first room control', async ({ page }) => {
    await page.goto('/?mode=text');
    const target = door(page, 'The Codex Room', 'open');
    await expect(target).toBeVisible();
    await target.focus();
    await page.keyboard.press('Enter');
    await expect(room(page)).toHaveAttribute('data-mode', 'text');
    await expect(room(page).getByTestId('cr-diagram')).toBeVisible();
    await expectLeaveVisible(page);

    const firstButton = room(page).locator('button:visible').first();
    await expect(firstButton).toHaveAttribute('data-testid', 'cr-room-control-leave');
    await firstButton.focus();
    await page.keyboard.press('Enter');
    await expect(room(page)).toHaveCount(0);
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');
    await expect(target).toBeFocused();
  });

  test('a press under the pointer threshold acts and a drag over it cancels', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    const press = async (part: string, distance: number) => {
      const bounds = await hit(page, part).boundingBox();
      expect(bounds).not.toBeNull();
      if (!bounds) throw new Error(`Codex physical target ${part} has no visible bounds.`);
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + distance, y + 1, { steps: 4 });
      await page.mouse.up();
    };

    await press('index-board', 5);
    await waitForMotion(page);
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');
    await closeIfOpen(page);
    await station(page, 'binder').click();
    await expect(room(page)).toHaveAttribute('data-station', 'binder');
    await expect(room(page)).toHaveAttribute('data-object', 'register');
    await expect(room(page)).toHaveAttribute('data-frame', 'binder');
    await waitForMotion(page);
    const registerBefore = await room(page).getAttribute('data-register');
    await press('register-cover', 12);
    await waitForMotion(page);
    await expect(room(page)).toHaveAttribute('data-register', registerBefore ?? 'closed');
    await expectLeaveVisible(page);
  });

  test('the drag gaze covers the full 180 degree station range', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page);
    await requireVisualHook(page);
    const left = await dragToYaw(page, 'left');
    expect(left, 'left station gaze limit').toBeLessThanOrEqual(-88);
    await testInfo.attach('codex-yaw-left-limit', {
      body: JSON.stringify({ yawDegrees: left, viewport: page.viewportSize(), project: testInfo.project.name }, null, 2),
      contentType: 'application/json',
    });
    const right = await dragToYaw(page, 'right');
    expect(right, 'right station gaze limit').toBeGreaterThanOrEqual(88);
    await testInfo.attach('codex-yaw-right-limit', {
      body: JSON.stringify({ yawDegrees: right, viewport: page.viewportSize(), project: testInfo.project.name }, null, 2),
      contentType: 'application/json',
    });
  });

  test('arrow keys turn the view in both directions', { tag: '@codex-room-authored' }, async ({ page }) => {
    await enterCodexRoom(page);
    await requireVisualHook(page);
    expect(await turnWithArrow(page, 'ArrowLeft')).toBeLessThan(0);
    expect(await turnWithArrow(page, 'ArrowRight')).toBeGreaterThan(0);
  });

  test('numbered tab targets meet the minimum size and centre spacing', async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'open-register');
    await waitForMotion(page);
    await page.keyboard.press('Escape');
    await waitForMotion(page);
    const boxes: Array<{ tab: string; x: number; y: number; width: number; height: number }> = [];
    for (const tab of ['tab-1', 'tab-2', 'tab-3'] as const) {
      const bounds = await hit(page, tab).boundingBox();
      expect(bounds, `${tab} target bounds`).not.toBeNull();
      if (!bounds) throw new Error(`Codex target ${tab} has no visible bounds.`);
      expect(bounds.width, `${tab} target width`).toBeGreaterThanOrEqual(44);
      expect(bounds.height, `${tab} target height`).toBeGreaterThanOrEqual(44);
      boxes.push({ tab, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    }
    const centers = boxes.map(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }));
    expect(Math.hypot(centers[1]!.x - centers[0]!.x, centers[1]!.y - centers[0]!.y)).toBeGreaterThanOrEqual(48);
    expect(Math.hypot(centers[2]!.x - centers[1]!.x, centers[2]!.y - centers[1]!.y)).toBeGreaterThanOrEqual(48);
    await testInfo.attach('codex-tab-target-measurements', {
      body: JSON.stringify({ viewport: page.viewportSize(), project: testInfo.project.name, boxes }, null, 2),
      contentType: 'application/json',
    });
    await expectLeaveVisible(page);
  });

  test('text mode, reduced motion and sound off retain actions and exit', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterCodexRoom(page, { text: true, clearProgress: true });
    await expect(room(page)).toHaveAttribute('data-reduced-motion', 'true');
    await expect(room(page).getByTestId('cr-diagram')).toBeVisible();
    await expect(action(page, 'read-index')).toBeVisible();
    await expectLeaveVisible(page);
    await control(page, 'hint').click();
    await expect(room(page).getByTestId('cr-hint')).toBeVisible();
    await expectLeaveVisible(page);
    await closeSheet(page);
    await control(page, 'archive').click();
    await expect(room(page).getByTestId('cr-archive')).toBeVisible();
    await expectLeaveVisible(page);

    await page.goto('/codex-room');
    await expect(room(page)).toBeVisible();
    await muteCodexRoom(page);
    await expectLeaveVisible(page);
  });

  test('the phone scene band and single compact tray fit at 100 and 200 percent', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterCodexRoom(page, { clearProgress: true });
    const sceneBounds = await room(page).getByTestId('cr-scene').boundingBox();
    expect(sceneBounds).not.toBeNull();
    if (!sceneBounds) throw new Error('The Codex Room phone scene has no bounds.');
    expect(sceneBounds.height).toBeGreaterThanOrEqual(844 * 0.6);
    const tray = room(page).getByTestId('cr-tray');
    await expect(tray).toHaveCount(1);
    const trayBounds = await tray.boundingBox();
    expect(trayBounds).not.toBeNull();
    if (!trayBounds) throw new Error('The Codex Room phone tray has no bounds.');
    expect(trayBounds.height).toBeLessThanOrEqual(120);
    await expectLeaveVisible(page);

    await page.evaluate(() => { document.documentElement.style.zoom = '200%'; });
    const layout = await room(page).evaluate((root) => ({
      width: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      buttonsOutside: [...root.querySelectorAll<HTMLElement>('button')].some((button) => {
        if (button.getClientRects().length === 0 || getComputedStyle(button).visibility === 'hidden') return false;
        const bounds = button.getBoundingClientRect();
        return bounds.left < -0.5 || bounds.right > document.documentElement.clientWidth + 0.5;
      }),
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.buttonsOutside).toBe(false);
    await expect(room(page).getByTestId('cr-tray')).toHaveCount(1);
    await expectLeaveVisible(page);
  });

  test('graphics loss and retry preserve the physical state and sheet', async ({ page }) => {
    await enterCodexRoom(page);
    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeSheet(page);
    await page.evaluate(() => {
      const target = document.querySelector<HTMLCanvasElement>('[data-testid="cr-canvas"] canvas');
      const gl = target?.getContext('webgl2') ?? target?.getContext('webgl');
      const extension = gl?.getExtension('WEBGL_lose_context');
      if (!extension) throw new Error('The Codex Room context-loss extension is unavailable.');
      extension.loseContext();
    });
    await expect(room(page)).toHaveAttribute('data-mode', 'text');
    await expect(control(page, 'retry-3d')).toBeVisible();
    await control(page, 'retry-3d').click();
    await expect(room(page)).toHaveAttribute('data-mode', 'visual');
    await expect(room(page)).toHaveAttribute('data-index-raised', 'true');
    await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
    await expect(canvas(page)).toHaveAttribute('data-baked', 'codex-room');
    await expectLeaveVisible(page);
  });

  test('the hint sheet advances three rungs and stays inside the same room sheet', async ({ page }) => {
    await enterCodexRoom(page, { text: true, clearProgress: true });
    await control(page, 'hint').click();
    const hint = room(page).getByTestId('cr-hint');
    await expect(hint).toBeVisible();
    const first = await hint.innerText();
    await expectLeaveVisible(page);
    await control(page, 'hint').click();
    const second = await hint.innerText();
    await control(page, 'hint').click();
    const third = await hint.innerText();
    await control(page, 'hint').click();
    await expect(hint).toHaveText(third);
    expect(new Set([first, second, third]).size).toBe(3);
    await expectLeaveVisible(page);
  });

  test('sound and object controls stay reachable with one-step focus restoration', async ({ page }) => {
    await enterCodexRoom(page, { text: true });
    await control(page, 'objects').click();
    await expect(room(page).getByTestId('cr-objects')).toBeVisible();
    await expectLeaveVisible(page);
    await object(page, 'door').click();
    await expect(room(page)).toHaveAttribute('data-object', 'door');
    await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
    await expectLeaveVisible(page);
    await control(page, 'objects').click();
    await expect(room(page).getByTestId('cr-objects')).toBeVisible();
    await control(page, 'close').click();
    await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
    await expectLeaveVisible(page);
    const menu = await openMenu(page);
    await expect(menu.getByRole('button', { name: 'Sound', exact: true })).toBeVisible();
    await expectLeaveVisible(page);
    await closeMenu(page);
  });
});
