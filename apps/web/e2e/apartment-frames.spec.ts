import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { action, apartment, canvas, canvasHost, enterApartment, hit, scene, station, waitForMotion } from './apartment-helpers.ts';
import { decodePng } from './png.ts';

interface LumaSummary {
  pixels: number;
  median: number;
  floorP99: number;
  atMostEight: number;
  litP99: number;
  meanLitSaturation: number;
  focusMedian: number | null;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return Number.NaN;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.min(ordered.length - 1, Math.floor((ordered.length - 1) * fraction))] ?? Number.NaN;
}

function lumaSummary(image: ReturnType<typeof decodePng>, focus?: { x: number; y: number; width: number; height: number }): LumaSummary {
  const luma: number[] = [];
  const floor: number[] = [];
  const focusLuma: number[] = [];
  const lit: number[] = [];
  const saturation: number[] = [];
  let atMostEight = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [red, green, blue] = image.at(x, y);
      const value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      luma.push(value);
      if (focus && x >= focus.x && x < focus.x + focus.width && y >= focus.y && y < focus.y + focus.height) focusLuma.push(value);
      // This lower-left patch stays clear of the room objects in the authored camera frames.
      if (x < image.width * 0.3 && y >= image.height * 0.8) floor.push(value);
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
    floorP99: percentile(floor, 0.99),
    atMostEight: atMostEight / luma.length,
    litP99: percentile(lit, 0.99),
    meanLitSaturation: saturation.reduce((sum, value) => sum + value, 0) / saturation.length,
    focusMedian: focus ? percentile(focusLuma, 0.5) : null,
  };
}

async function captureMetrics(page: Page, testInfo: TestInfo, name: string, readableParts: readonly string[] = []): Promise<LumaSummary> {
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
  const clipHeight = bounds.y + bounds.height - clipY;
  const image = decodePng(screenshot);
  let focus: { x: number; y: number; width: number; height: number } | undefined;
  if (readableParts.length) {
    const targets = (await Promise.all(readableParts.map((part) => hit(page, part).boundingBox()))).filter((target) => target !== null);
    expect(targets, 'the Test reveal targets are projected into the visible scene').not.toHaveLength(0);
    if (targets.length) {
      const pad = 20;
      const left = Math.max(bounds.x, Math.min(...targets.map((target) => target.x)) - pad);
      const top = Math.max(clipY, Math.min(...targets.map((target) => target.y)) - pad);
      const right = Math.min(bounds.x + bounds.width, Math.max(...targets.map((target) => target.x + target.width)) + pad);
      const bottom = Math.min(bounds.y + bounds.height, Math.max(...targets.map((target) => target.y + target.height)) + pad);
      const pixelScaleX = image.width / bounds.width;
      const pixelScaleY = image.height / clipHeight;
      focus = {
        x: Math.floor((left - bounds.x) * pixelScaleX),
        y: Math.floor((top - clipY) * pixelScaleY),
        width: Math.ceil((right - left) * pixelScaleX),
        height: Math.ceil((bottom - top) * pixelScaleY),
      };
      console.log(`${name} focus crop: ${JSON.stringify({ focus, targets })}`);
    }
  }
  const metrics = lumaSummary(image, focus);
  console.log(`${name} luma: ${JSON.stringify(metrics)}`);
  await testInfo.attach(`${name}-luma`, { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' });
  await testInfo.attach(name, { body: screenshot, contentType: 'image/png' });
  await testInfo.attach(`${name}-controls`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  return metrics;
}

function expectDarkFrame(metrics: LumaSummary): void {
  expect(metrics.median, 'scene median Y prime').toBeLessThanOrEqual(15);
  expect(metrics.floorP99, 'lower-left floor patch 99th percentile Y prime').toBeLessThanOrEqual(5);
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
    const darkFrames: LumaSummary[] = [];
    const arrival = await captureMetrics(page, testInfo, 'arrival-table');
    darkFrames.push(arrival);

    for (const id of ['kitchen', 'entry-sofa'] as const) {
      await station(page, id).click();
      await expect(apartment(page)).toHaveAttribute('data-station', id);
      const frame = await captureMetrics(page, testInfo, `wide-${id}`);
      darkFrames.push(frame);
    }

    await station(page, 'table').click();
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await page.reload();
    await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(apartment(page)).toHaveAttribute('data-station', 'table');
    await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true');
    const restoredTable = await captureMetrics(page, testInfo, 'restored-table-wide');
    darkFrames.push(restoredTable);

    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
    await waitForMotion(page);
    const firstTest = await captureMetrics(page, testInfo, 'desktop-first-test', ['shutter']);
    for (const frame of darkFrames) expectDarkFrame(frame);
    expectDarkFrame(firstTest);
    expect(firstTest.focusMedian, 'the revealed Test controls remain readable in their projected focus area').toBeGreaterThanOrEqual(15);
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

    const metrics = await captureMetrics(page, testInfo, 'phone-test-reveal', ['shutter']);
    expectDarkFrame(metrics);
    expect(metrics.focusMedian, 'the revealed Test controls remain readable in their projected focus area').toBeGreaterThanOrEqual(15);
  });

  for (const size of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    test(`the sofa can be seen by the lamp's own light on a ${size.name}`, async ({ page }, testInfo) => {
      await page.setViewportSize(size);
      await enterApartment(page, { clearProgress: true });
      await station(page, 'entry-sofa').click();
      await expect(apartment(page)).toHaveAttribute('data-station', 'entry-sofa');
      await waitForMotion(page);
      // Lettering over the canvas is brighter than the room: measure the picture without it.
      await canvas(page).evaluate((drawn) => {
        for (const node of document.querySelectorAll<HTMLElement>('body *')) node.style.visibility = node === drawn ? 'visible' : 'hidden';
      });
      const picture = await canvas(page).screenshot();
      await testInfo.attach(`sofa-${size.name}`, { body: picture, contentType: 'image/png' });
      const image = decodePng(picture);
      const luma: number[] = [];
      for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
        const [red, green, blue] = image.at(x, y);
        luma.push(0.2126 * red + 0.7152 * green + 0.0722 * blue);
      }
      const readable = luma.filter((value) => value >= 20).length / luma.length;
      console.log(`sofa ${size.name}: ${JSON.stringify({ readable, median: percentile(luma, 0.5), p99: percentile(luma, 0.99) })}`);
      expect(readable, 'share of the picture bright enough to read').toBeGreaterThanOrEqual(0.08);
      expect(percentile(luma, 0.5), 'scene median Y prime').toBeLessThanOrEqual(15);
      expect(percentile(luma, 0.99), 'brightest hundredth Y prime').toBeLessThanOrEqual(200);
    });
  }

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
