import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { action, apartment, canvas, canvasHost, enterApartment, hit, scene, station, waitForMotion } from './apartment-helpers.ts';
import { decodePng } from './png.ts';

interface LumaSummary {
  pixels: number;
  median: number;
  atMostEight: number;
  litP99: number;
  meanLitSaturation: number;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return Number.NaN;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.min(ordered.length - 1, Math.floor((ordered.length - 1) * fraction))] ?? Number.NaN;
}

function lumaSummary(image: ReturnType<typeof decodePng>): LumaSummary {
  const luma: number[] = [];
  const lit: number[] = [];
  const saturation: number[] = [];
  let atMostEight = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [red, green, blue] = image.at(x, y);
      const value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      luma.push(value);
      if (value <= 8) atMostEight += 1;
      if (value >= 66.3) {
        lit.push(value);
        const high = Math.max(red, green, blue);
        const low = Math.min(red, green, blue);
        saturation.push(high === 0 ? 0 : 100 * (high - low) / high);
      }
    }
  }
  return {
    pixels: luma.length,
    median: percentile(luma, 0.5),
    atMostEight: atMostEight / luma.length,
    litP99: percentile(lit, 0.99),
    meanLitSaturation: saturation.reduce((sum, value) => sum + value, 0) / saturation.length,
  };
}

async function captureMetrics(page: Page, testInfo: TestInfo, name: string): Promise<LumaSummary> {
  await waitForMotion(page);
  await canvas(page).scrollIntoViewIfNeeded();
  const bounds = await canvas(page).boundingBox();
  expect(bounds, 'the Apartment scene canvas is visible for measurement').not.toBeNull();
  if (!bounds) throw new Error('The Apartment scene canvas has no visible bounds.');
  const controls = await page.locator('.ap-top-controls').boundingBox();
  // The game host portals its controls over the canvas; measure only the visible scene below them.
  const clipY = Math.max(bounds.y, Math.min(bounds.y + bounds.height, controls ? controls.y + controls.height : bounds.y));
  const screenshot = await page.screenshot({
    type: 'png',
    clip: { x: bounds.x, y: clipY, width: bounds.width, height: bounds.y + bounds.height - clipY },
  });
  const metrics = lumaSummary(decodePng(screenshot));
  await testInfo.attach(`${name}-luma`, { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' });
  await testInfo.attach(name, { body: screenshot, contentType: 'image/png' });
  await testInfo.attach(`${name}-controls`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  return metrics;
}

function expectDarkFrame(metrics: LumaSummary): void {
  expect(metrics.median, 'scene median Y prime').toBeLessThanOrEqual(15);
  expect(metrics.atMostEight, 'share of canvas pixels at or below Y prime 8').toBeGreaterThanOrEqual(0.6);
  expect(metrics.litP99, '99th percentile of pixels at or above Y prime 66.3').toBeGreaterThanOrEqual(150);
  expect(metrics.litP99).toBeLessThanOrEqual(200);
  expect(metrics.meanLitSaturation).toBeLessThanOrEqual(46);
}

test.describe('Apartment frames', () => {
  test.setTimeout(180_000);

  test('arrival, restored Table, Kitchen and Entry/Sofa stay within the dark-scene luma gates', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterApartment(page, { clearProgress: true });
    const arrival = await captureMetrics(page, testInfo, 'arrival-table');
    expectDarkFrame(arrival);

    for (const id of ['kitchen', 'entry-sofa'] as const) {
      await station(page, id).click();
      await expect(apartment(page)).toHaveAttribute('data-station', id);
      const frame = await captureMetrics(page, testInfo, `wide-${id}`);
      expectDarkFrame(frame);
    }

    await station(page, 'table').click();
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await page.reload();
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true');
    const restoredTable = await captureMetrics(page, testInfo, 'restored-table-wide');
    expectDarkFrame(restoredTable);

    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
    await waitForMotion(page);
    const firstTest = await captureMetrics(page, testInfo, 'desktop-first-test');
    expect(firstTest.median).toBeGreaterThanOrEqual(15);
    expect(firstTest.median).toBeLessThanOrEqual(40);
    expect(firstTest.litP99).toBeGreaterThanOrEqual(150);
    expect(firstTest.litP99).toBeLessThanOrEqual(200);
    expect(firstTest.meanLitSaturation).toBeLessThanOrEqual(46);
  });

  test('Test reveals a readable recess and wheel while retaining the measured dark surroundings', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterApartment(page, { clearProgress: true });
    const arrival = await captureMetrics(page, testInfo, 'phone-fresh-table');
    expectDarkFrame(arrival);
    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
    await waitForMotion(page);

    const wheel = await hit(page, 'wheel').boundingBox();
    expect(wheel, 'the wheel proxy is visible in the dedicated reveal').not.toBeNull();
    if (!wheel) throw new Error('The Apartment wheel proxy has no visible bounds.');
    const shutterTarget = await hit(page, 'shutter').boundingBox();
    expect(shutterTarget, 'the shutter interaction proxy is visible').not.toBeNull();
    if (!shutterTarget) throw new Error('The Apartment shutter proxy has no visible bounds.');
    expect(shutterTarget.width, 'shutter target width').toBeGreaterThanOrEqual(44);
    expect(shutterTarget.height, 'shutter target height').toBeGreaterThanOrEqual(44);
    expect(wheel.width, 'phone wheel target width').toBeGreaterThanOrEqual(44);
    expect(wheel.height, 'phone wheel target height').toBeGreaterThanOrEqual(44);

    const metrics = await captureMetrics(page, testInfo, 'phone-test-reveal');
    expect(metrics.median, 'Test scene median Y prime').toBeGreaterThanOrEqual(15);
    expect(metrics.median).toBeLessThanOrEqual(40);
    expect(metrics.litP99).toBeGreaterThanOrEqual(150);
    expect(metrics.litP99).toBeLessThanOrEqual(200);
    expect(metrics.meanLitSaturation).toBeLessThanOrEqual(46);
  });

  test('the phone scene band occupies at least 60 percent of a 390 by 844 viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterApartment(page, { clearProgress: true });
    const bounds = await canvasHost(page).boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error('The Apartment scene band has no visible bounds.');
    expect(bounds.y).toBeLessThanOrEqual(1);
    expect(bounds.height).toBeGreaterThanOrEqual(507);
  });

});
