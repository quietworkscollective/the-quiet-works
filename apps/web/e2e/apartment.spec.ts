import { expect, test } from '@playwright/test';
import {
  action,
  apartment,
  enterApartment,
  expectLeaveVisible,
  filing,
  found,
  hit,
  muteApartment,
  openArchive,
  selectObject,
  station,
  tapButton,
  waitForMotion,
} from './apartment-helpers.ts';

test.describe('Apartment scene', () => {
  test.setTimeout(120_000);

  test('a fresh muted visit accepts the physical Test tap and files its result without opening a reader', async ({ page }, info) => {
    await enterApartment(page, { clearProgress: true });
    await muteApartment(page);
    await expect(apartment(page)).toHaveAttribute('data-tested', 'false');
    await expectLeaveVisible(page);

    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    if (info.project.name === 'mobile') await tapButton(page, hit(page, 'button'));
    else await hit(page, 'button').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await expect(apartment(page).getByTestId('ap-reader')).toHaveCount(0);
    await expectLeaveVisible(page);

    await waitForMotion(page);
    await action(page, 'test').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await openArchive(page);
    await expect(found(page, 'a-transmission-recorded')).toHaveCount(1);
    await expectLeaveVisible(page);
  });

  test('a structural floor tap does not select an object or trigger an action', async ({ page }, info) => {
    await enterApartment(page, { clearProgress: true });
    const initial = {
      station: await apartment(page).getAttribute('data-station'),
      selected: await apartment(page).getAttribute('data-object'),
      tested: await apartment(page).getAttribute('data-tested'),
      contact: await apartment(page).getByTestId('ap-contact').getAttribute('data-contact'),
    };
    const bounds = await page.getByTestId('ap-canvas').boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error('The Apartment canvas has no visible bounds.');
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height * 0.9;
    if (info.project.name === 'mobile') await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(apartment(page)).toHaveAttribute('data-station', initial.station ?? 'table');
    await expect(apartment(page)).toHaveAttribute('data-object', initial.selected ?? 'transmitter');
    await expect(apartment(page)).toHaveAttribute('data-tested', initial.tested ?? 'false');
    await expect(apartment(page).getByTestId('ap-contact')).toHaveAttribute('data-contact', initial.contact ?? 'rest');
    await expectLeaveVisible(page);
  });

  test('a new accepted operation interrupts the current presentation without losing the physical state', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await action(page, 'open-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await action(page, 'test').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expect(apartment(page)).toHaveAttribute('data-flap', 'true');
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await action(page, 'close-service-flap').click();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'false');
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    await expectLeaveVisible(page);
  });

  test('the wheel rolls through a complete cycle without duplicating the payoff', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(filing(page, 'a-transmission-recorded')).toHaveCount(1);
    await waitForMotion(page);
    for (let advance = 0; advance < 23; advance += 1) {
      await action(page, 'test').click();
      await waitForMotion(page);
    }
    await openArchive(page);
    await expect(found(page, 'a-transmission-recorded')).toHaveCount(1);
    await expect(apartment(page).getByTestId('ap-reader')).toHaveCount(0);
    await expectLeaveVisible(page);
  });

  test('a direct key inspection works from another station without completing an optional setup action', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await station(page, 'kitchen').click();
    await expect(apartment(page)).toHaveAttribute('data-station', 'kitchen');
    await selectObject(page, 'bent-key');
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await action(page, 'examine-key').click();
    await expect(filing(page, 'bent-house-key')).toHaveCount(1);
    await expect(apartment(page).getByTestId('ap-reader')).toBeVisible();
    await expect(apartment(page)).toHaveAttribute('data-flap', 'false');
    await expectLeaveVisible(page);
  });

  test('Leave stays available during the reveal and exits immediately', async ({ page }) => {
    await enterApartment(page, { clearProgress: true });
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(apartment(page)).toHaveAttribute('data-tested', 'true');
    const leave = page.getByTestId('ap-room-control-leave');
    await expect(leave).toBeVisible();
    await leave.click();
    await expect(apartment(page)).toHaveCount(0);
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');
  });
});
