import { expect, test } from '@playwright/test';
import { action, enterApartment, scene, waitForMotion } from './apartment-helpers.ts';

test.describe('Apartment authored frame checks', () => {
  test.setTimeout(180_000);

  test('the Test recess is projected inside the viewport and unobstructed', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterApartment(page, { clearProgress: true });
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
    await waitForMotion(page);

    const measurement = page.getByTestId('ap-test-measurements');
    await expect(measurement).toHaveAttribute('data-recess-visible', 'true');
    const recess = await measurement.evaluate((node) => ({
      width: Number(node.getAttribute('data-recess-width')),
      height: Number(node.getAttribute('data-recess-height')),
    }));
    expect(recess.width, 'phone physical recess width projected from the rig bounds').toBeGreaterThanOrEqual(120);
    expect(recess.height, 'phone physical recess height projected from the rig bounds').toBeGreaterThanOrEqual(15);
  });
});
