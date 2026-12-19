import { expect, test, type Page } from '@playwright/test';
import { action, apartment, canvas, closeSheet, control, enterApartment, expectLeaveVisible, hit, object, scene, selectObject, tapButton, waitForMotion } from './apartment-helpers.ts';
import { contrast, decodePng } from './png.ts';

async function sceneFrame(page: Page): Promise<Buffer> {
  await waitForMotion(page);
  return canvas(page).screenshot({ type: 'png' });
}

function changedPixelShare(before: Buffer, after: Buffer, channelDelta = 14): number {
  const a = decodePng(before);
  const b = decodePng(after);
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  const background = [5, 4, 3] as const;
  const isBackground = (pixel: readonly number[]) => pixel.every((channel, index) => Math.abs(channel - background[index]!) <= 2);
  let samples = 0;
  let changed = 0;
  for (let y = 0; y < a.height; y += 12) {
    for (let x = 0; x < a.width; x += 12) {
      const left = a.at(x, y);
      const right = b.at(x, y);
      if (isBackground(left) && isBackground(right)) continue;
      if (left.some((channel, index) => Math.abs(channel - (right[index] ?? channel)) >= channelDelta)) changed += 1;
      samples += 1;
    }
  }
  expect(samples, 'the compared frames contain visible scene pixels').toBeGreaterThan(0);
  return changed / samples;
}

test.describe('Apartment access', () => {
  test.setTimeout(180_000);

  test('the main physical sequence is available from the keyboard action list', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    const open = action(page, 'open-service-flap');
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    const testAction = action(page, 'test');
    await testAction.focus();
    await page.keyboard.press('Enter');
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expectLeaveVisible(page);
  });

  test('the station keys and six 15 degree arrow presses reach distinct, bounded 180 degree views', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterApartment(page, { clearProgress: true });
    const host = scene(page);
    await host.focus();
    await expect(host).toBeFocused();
    await expect(host).toHaveAttribute('data-yaw', '0');

    for (let press = 0; press < 6; press += 1) await page.keyboard.press('ArrowRight');
    const rightLimit = await sceneFrame(page);
    await expect(host, 'six right-arrow presses reach the +90 degree contract limit').toHaveAttribute('data-yaw', '90');
    const rightYaw = Number(await host.getAttribute('data-yaw'));
    for (let press = 0; press < 6; press += 1) await page.keyboard.press('ArrowRight');
    const heldAtRightLimit = await sceneFrame(page);
    await expect(host).toHaveAttribute('data-yaw', '90');
    expect(changedPixelShare(rightLimit, heldAtRightLimit), 'gaze remains bounded at +90 degrees').toBeLessThan(0.025);

    for (let press = 0; press < 12; press += 1) await page.keyboard.press('ArrowLeft');
    const leftLimit = await sceneFrame(page);
    await expect(host, 'twelve left-arrow presses traverse to the -90 degree contract limit').toHaveAttribute('data-yaw', '-90');
    const leftYaw = Number(await host.getAttribute('data-yaw'));
    expect(rightYaw - leftYaw, 'the two bounded views span the full half-turn').toBe(180);
    for (let press = 0; press < 6; press += 1) await page.keyboard.press('ArrowLeft');
    const heldAtLeftLimit = await sceneFrame(page);
    await expect(host).toHaveAttribute('data-yaw', '-90');
    expect(changedPixelShare(leftLimit, heldAtLeftLimit), 'gaze remains bounded at -90 degrees').toBeLessThan(0.025);

    await page.keyboard.press('1');
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await page.keyboard.press('2');
    await expect(apartment(page)).toHaveAttribute('data-station', 'kitchen');
    await page.keyboard.press('3');
    await expect(apartment(page)).toHaveAttribute('data-station', 'entry-sofa');
    await expectLeaveVisible(page);
  });

  test('a 360 pixel drag reaches either 90 degree stop without changing station', async ({ page }) => {
    test.skip(test.info().project.name === 'mobile', 'desktop supplies the measured 360 CSS pixel drag');
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterApartment(page, { clearProgress: true });
    const bounds = await scene(page).boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error('The Apartment scene has no visible bounds.');
    const y = bounds.y + bounds.height / 2;
    const centreX = bounds.x + bounds.width / 2;
    await expect(scene(page)).toHaveAttribute('data-yaw', '0');

    await page.mouse.move(centreX - 30, y);
    await page.mouse.down();
    await page.mouse.move(centreX + 330, y, { steps: 24 });
    await page.mouse.up();
    await expect(scene(page), 'a 360 CSS pixel drag reaches the +90 degree contract limit').toHaveAttribute('data-yaw', '90');
    const rightYaw = Number(await scene(page).getAttribute('data-yaw'));
    await page.reload();
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(scene(page)).toHaveAttribute('data-yaw', '0');
    await page.mouse.move(centreX + 30, y);
    await page.mouse.down();
    await page.mouse.move(centreX - 330, y, { steps: 24 });
    await page.mouse.up();
    await expect(scene(page), 'a 360 CSS pixel drag reaches the -90 degree contract limit').toHaveAttribute('data-yaw', '-90');
    const leftYaw = Number(await scene(page).getAttribute('data-yaw'));
    expect(rightYaw - leftYaw, 'opposite drags reach views separated by 180 degrees').toBe(180);
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await expectLeaveVisible(page);
  });

  test('the scene tap targets meet 44 pixels and Leave stays visible through every sheet', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the phone project supplies touch input');
    await page.setViewportSize({ width: 390, height: 844 });
    await enterApartment(page, { clearProgress: true });

    for (const part of ['button', 'wheel']) {
      if (part === 'button') await action(page, 'open-service-flap').click();
      const bounds = await hit(page, part).boundingBox();
      expect(bounds, `${part} has a visible proxy`).not.toBeNull();
      if (!bounds) throw new Error(`The Apartment ${part} proxy has no visible bounds.`);
      expect(bounds.width, `${part} target width`).toBeGreaterThanOrEqual(44);
      expect(bounds.height, `${part} target height`).toBeGreaterThanOrEqual(44);
      await tapButton(page, hit(page, part));
      if (part === 'button') {
        await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
        await expect(scene(page)).not.toHaveAttribute('data-motion', 'false');
        await waitForMotion(page);
      }
      await expectLeaveVisible(page);
    }

    await control(page, 'objects').click();
    await expect(apartment(page).getByTestId('ap-objects')).toBeVisible();
    await expectLeaveVisible(page);
    await closeSheet(page);

    await control(page, 'hint').click();
    await expect(apartment(page).getByTestId('ap-hint')).toBeVisible();
    await expectLeaveVisible(page);
    await closeSheet(page);

    await control(page, 'archive').click();
    await expect(apartment(page).getByTestId('ap-archive')).toBeVisible();
    await expectLeaveVisible(page);
    await closeSheet(page);

    await selectObject(page, 'service-papers');
    await action(page, 'read-service-papers').click();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    await expectLeaveVisible(page);
    await closeSheet(page);

    await selectObject(page, 'table-plate');
    await action(page, 'read-plate').click();
    await expect(apartment(page).getByTestId('ap-transcription')).toBeVisible();
    await expectLeaveVisible(page);
  });

  test('Escape closes a sheet and returns focus, 200 percent text stays on screen, and text mode has an equivalent diagram', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await selectObject(page, 'phone');
    await expect(scene(page)).toHaveAttribute('data-frame', 'fit-phone');
    const objects = control(page, 'objects');
    await objects.focus();
    await page.keyboard.press('Enter');
    await expect(apartment(page).getByTestId('ap-objects')).toBeVisible();
    await object(page, 'phone').focus();
    await page.keyboard.press('Escape');
    await expect(apartment(page).getByTestId('ap-sheet')).toHaveCount(0);
    await expect(scene(page)).toHaveAttribute('data-frame', 'fit-phone');
    await expect(objects).toBeFocused();
    await scene(page).focus();
    await page.keyboard.press('Escape');
    await expect(scene(page)).toHaveAttribute('data-frame', 'table');

    await page.evaluate(() => { document.documentElement.style.zoom = '200%'; });
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      leaveOutside: (() => {
        const bounds = document.querySelector<HTMLElement>('[data-testid="ap-room-control-leave"]')?.getBoundingClientRect();
        return bounds ? bounds.left < -0.5 || bounds.right > document.documentElement.clientWidth + 0.5 : true;
      })(),
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewport);
    expect(layout.leaveOutside).toBe(false);
    await expectLeaveVisible(page);

    await enterApartment(page, { text: true });
    await expect(apartment(page)).toHaveAttribute('data-mode', 'text');
    await expect(apartment(page).getByTestId('ap-diagram')).toBeVisible();
    await expect(action(page, 'open-service-flap')).toBeVisible();
    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await expect(action(page, 'test')).toBeVisible();
    await action(page, 'test').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expectLeaveVisible(page);
  });

  test('reduced motion keeps every visual response and readable captions retain strong contrast', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterApartment(page, { clearProgress: true });
    await expect(apartment(page)).toHaveAttribute('data-reduced-motion', 'true');
    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await expect(scene(page)).toHaveAttribute('data-motion', 'false');
    await expectLeaveVisible(page);

    const caption = apartment(page).getByTestId('ap-caption');
    await expect(caption).toBeVisible();
    const colors = await caption.evaluate((element) => {
      const style = getComputedStyle(element);
      const parent = getComputedStyle(element.parentElement!);
      return { foreground: style.color, background: style.backgroundColor === 'rgba(0, 0, 0, 0)' ? parent.backgroundColor : style.backgroundColor };
    });
    const color = (raw: string): readonly [number, number, number] => {
      const match = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(raw);
      if (!match) throw new Error(`Cannot read caption colour ${raw}`);
      return [Number(match[1]), Number(match[2]), Number(match[3])];
    };
    expect(contrast(color(colors.foreground), color(colors.background))).toBeGreaterThanOrEqual(4.5);
  });

  test('Leave remains present during the correspondence comparison', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await selectObject(page, 'phone');
    await action(page, 'lift-phone').click();
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    await closeSheet(page);
    await selectObject(page, 'transmitter');
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expect(apartment(page)).toHaveAttribute('data-phone', 'up');
    const comparison = apartment(page).getByTestId('ap-comparison');
    await expect(comparison).toBeVisible();
    await expect(comparison).toContainText('Transmitter record');
    await expect(comparison).toContainText('Correspondence record');
    await expect(apartment(page).getByTestId('ap-comparison-leader')).toBeVisible();
    await expectLeaveVisible(page);
  });

  test('a lost WebGL context exposes the retry control and restores the same room', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="ap-canvas"] canvas');
      const context = canvas?.getContext('webgl2');
      const extension = context?.getExtension('WEBGL_lose_context');
      if (!extension) throw new Error('The browser does not expose WEBGL_lose_context.');
      extension.loseContext();
    });
    const retry = apartment(page).getByTestId('ap-retry-3d');
    await expect(retry).toBeVisible();
    await expectLeaveVisible(page);
    await retry.click();
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true', { timeout: 60_000 });
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await expectLeaveVisible(page);
  });
});
