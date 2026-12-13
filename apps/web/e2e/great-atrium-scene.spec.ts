import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { AtriumRig } from '../src/chambers/great-atrium/scene/rig-types.ts';
import { action, atrium, correctLeg, enterAtrium } from './great-atrium-helpers.ts';
import { decodePng } from './png.ts';

/**
 * The Great Atrium answers in the room itself: a tap on a fitting moves it, a drag or the arrow
 * keys turn the view across the built half-circle, and the arrival frame is a dark hall with one
 * lamp pool. Each guard reads the production build.
 */
const rig = JSON.parse(readFileSync(new URL('../src/chambers/great-atrium/rig.json', import.meta.url), 'utf8')) as AtriumRig;
const scene = (page: Page) => page.locator('.ga-canvas');
const canvas = (page: Page) => page.locator('.ga-canvas canvas');
const caption = (page: Page) => atrium(page).getByTestId('ga-caption');

async function enterRoom(page: Page): Promise<void> {
  await enterAtrium(page, false);
  await expect(atrium(page)).toHaveAttribute('data-mode', 'visual');
  await expect(canvas(page)).toHaveCount(1);
}

/** The camera has stopped travelling. A build with no camera travel has nothing to wait for but the frame. */
async function viewSettled(page: Page): Promise<void> {
  await expect.poll(async () => await scene(page).getAttribute('data-travelling') ?? 'false').toBe('false');
  await page.waitForTimeout(400);
}

/** A point on the canvas where a fitting answers the pointer, found by hovering across the frame. */
async function pointOn(page: Page, hotspot: string, fallback: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('The scene has no canvas.');
  const nearest = { x: box.x + box.width * fallback.x, y: box.y + box.height * fallback.y };
  await page.mouse.move(nearest.x, nearest.y);
  if (await scene(page).getAttribute('data-hotspot') === hotspot) return nearest;
  for (let row = 0.2; row <= 0.8; row += 0.03) {
    for (let column = 0.1; column <= 0.9; column += 0.03) {
      const x = box.x + box.width * column;
      const y = box.y + box.height * row;
      await page.mouse.move(x, y);
      if (await scene(page).getAttribute('data-hotspot') === hotspot) return { x, y };
    }
  }
  return nearest;
}

interface Tones {
  /** The luma, 0 to 255, at or below which this share of the region's pixels fall. */
  percentile(share: number): number;
  /** Mean HSV saturation, 0 to 1, of the pixels at or above luma 66.3: the lit part of the picture. */
  litSaturation(): number;
}

/** Rec. 709 luma of the displayed pixels of part of an element: `within` is [left, top, right, bottom] as shares of it. */
async function tonesOf(page: Page, selector: string, within: readonly [number, number, number, number] = [0, 0, 1, 1]): Promise<Tones> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Nothing to measure at ${selector}.`);
  const clip = {
    x: box.x + box.width * within[0], y: box.y + box.height * within[1],
    width: box.width * (within[2] - within[0]), height: box.height * (within[3] - within[1]),
  };
  const raster = decodePng(await page.screenshot({ clip }));
  const histogram = new Array<number>(256).fill(0);
  let lit = 0;
  let saturation = 0;
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      const [red, green, blue] = raster.at(x, y);
      const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      histogram[Math.round(luma)]! += 1;
      if (luma >= 66.3) {
        const high = Math.max(red, green, blue);
        lit += 1;
        saturation += high > 0 ? (high - Math.min(red, green, blue)) / high : 0;
      }
    }
  }
  const count = raster.width * raster.height;
  return {
    percentile(share) {
      let seen = 0;
      for (let value = 0; value < 256; value += 1) {
        seen += histogram[value]!;
        if (seen >= count * share) return value;
      }
      return 255;
    },
    litSaturation: () => lit > 0 ? saturation / lit : 0,
  };
}

test.describe('desktop scene', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'One desktop run covers the pointer and the keyboard.');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('a tap on the low arm in the scene tilts it: the arm moves and the rail reports the verb', async ({ page }) => {
    await enterRoom(page);
    await atrium(page).getByTestId('ga-station-low-arm').click();
    await expect(atrium(page)).toHaveAttribute('data-station', 'low-arm');
    await viewSettled(page);
    const arm = await pointOn(page, 'low-arm', { x: 0.4, y: 0.41 });
    await page.mouse.click(arm.x, arm.y);
    // The room carries out the verb; the rail reports it. A tap that only selects leaves "Low arm" here.
    await expect(caption(page)).toHaveText('Arm tilted. Leather stop in view.');
    await expect(scene(page)).toHaveAttribute('data-motion', 'true');
    await expect(scene(page)).toHaveAttribute('data-motion', 'false', { timeout: 10_000 });
  });

  test('a tap on the floor, a wall or the bench seat changes nothing in the rail', async ({ page }) => {
    await enterRoom(page);
    await viewSettled(page);
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('The scene has no canvas.');
    const arrival = await caption(page).textContent();
    // Bare floor at the foot of the arrival frame, and the head of the frame's left edge.
    for (const [x, y] of [[0.5, 0.96], [0.3, 0.97], [0.02, 0.3]] as const) {
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    }
    await expect(caption(page)).toHaveText(arrival ?? '');
    await expect(atrium(page)).toHaveAttribute('data-object', 'drawing');

    await atrium(page).getByTestId('ga-station-bench').click();
    await expect(atrium(page)).toHaveAttribute('data-station', 'bench');
    await viewSettled(page);
    const atBench = await caption(page).textContent();
    // The seat's slats in front of the note, the panelling behind the bench, and the floor beside it.
    for (const [x, y] of [[0.54, 0.8], [0.67, 0.41], [0.91, 0.88]] as const) {
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    }
    await expect(caption(page)).toHaveText(atBench ?? '');
    await expect(atrium(page)).toHaveAttribute('data-object', 'bench-note');
  });

  test('a drag turns the view to the edge of a half-circle and a tap still taps', async ({ page }) => {
    await enterRoom(page);
    await viewSettled(page);
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('The scene has no canvas.');
    const limit = Number(await scene(page).getAttribute('data-yaw-limit'));
    const vertical = rig.cameras.inspectionTable.desktop.fieldOfViewDegrees;
    const horizontal = 2 * Math.atan(Math.tan((vertical * Math.PI) / 360) * (box.width / box.height));
    expect(limit).toBeCloseTo(Math.PI / 2 - horizontal / 2, 2);

    const yaw = async () => Number((await scene(page).getAttribute('data-gaze'))?.split(',')[0]);
    const sweep = async (direction: 1 | -1) => {
      for (let pass = 0; pass < 4; pass += 1) {
        const from = box.x + box.width * (direction > 0 ? 0.1 : 0.9);
        await page.mouse.move(from, box.y + box.height * 0.2);
        await page.mouse.down();
        await page.mouse.move(from + direction * box.width * 0.8, box.y + box.height * 0.2, { steps: 24 });
        await page.mouse.up();
      }
    };
    await sweep(1);
    const left = await yaw();
    await sweep(-1);
    const right = await yaw();
    // The picture's edges reach a quarter turn either side: 180 degrees seen in all, and never more.
    const seen = (left - right + horizontal) * 180 / Math.PI;
    expect(seen).toBeGreaterThanOrEqual(178);
    expect(seen).toBeLessThanOrEqual(180.01);
    // The drags tapped nothing: the room is as it was on arrival.
    await expect(atrium(page)).toHaveAttribute('data-object', 'drawing');
    await expect(atrium(page)).toHaveAttribute('data-phase', 'parked');
  });

  test('the arrow keys turn the view', async ({ page }) => {
    await enterRoom(page);
    await viewSettled(page);
    await page.keyboard.down('ArrowLeft');
    await expect.poll(async () => Number((await scene(page).getAttribute('data-gaze'))?.split(',')[0])).toBeGreaterThan(0.2);
    await page.keyboard.up('ArrowLeft');
  });

  test('a turned view keeps a drawn-line control in reach of the keyboard, and levels when it takes focus', async ({ page }) => {
    await enterRoom(page);
    await viewSettled(page);
    await action(page, 'trace-return').click();
    await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
    await correctLeg(page, 0);
    const line = atrium(page).getByTestId('ga-line-1');
    await expect(line).toHaveCount(1);
    await expect(scene(page)).toHaveAttribute('data-motion', 'false', { timeout: 10_000 });
    await page.keyboard.down('ArrowLeft');
    await expect.poll(async () => Number((await scene(page).getAttribute('data-gaze'))?.split(',')[0])).toBeGreaterThan(0.2);
    await page.keyboard.up('ArrowLeft');
    await expect(scene(page)).toHaveAttribute('data-level', 'false');
    // The control lies over the level picture. Turned away from it, the keyboard still reaches it.
    const focused = await line.evaluate((element: HTMLElement) => {
      element.focus();
      return document.activeElement === element;
    });
    expect(focused, 'the line control takes keyboard focus while the view is turned').toBe(true);
    // Focus levels the view, so the control stands on its stroke again.
    await expect(scene(page)).toHaveAttribute('data-level', 'true');
    await expect(scene(page)).toHaveAttribute('data-gaze', '0.000,0.000');
  });

  test('a roof square under the pointer takes an outline, as the other fittings do', async ({ page }) => {
    await enterRoom(page);
    await viewSettled(page);
    // The hung roof stands above the level frame: look up to it.
    await page.keyboard.down('ArrowUp');
    await expect.poll(async () => Number((await scene(page).getAttribute('data-gaze'))?.split(',')[1])).toBeGreaterThan(0.28);
    await page.keyboard.up('ArrowUp');
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('The scene has no canvas.');
    const head = { x: box.x, y: box.y, width: box.width, height: box.height * 0.2 };
    /** Pixels in the head of the frame that carry the outline's warm brass, far above the dark roof. */
    const outlined = async (): Promise<number> => {
      const raster = decodePng(await page.screenshot({ clip: head }));
      let count = 0;
      for (let y = 0; y < raster.height; y += 1) {
        for (let x = 0; x < raster.width; x += 1) {
          const [red, green, blue] = raster.at(x, y);
          if (red > 170 && green > 130 && red - blue > 50) count += 1;
        }
      }
      return count;
    };
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.7);
    await page.waitForTimeout(300);
    const before = await outlined();
    // A plate shows between the roof rails somewhere in the head of the frame: find one.
    let found = false;
    for (let row = 0.02; row <= 0.19 && !found; row += 0.015) {
      for (let column = 0.08; column <= 0.92 && !found; column += 0.04) {
        await page.mouse.move(box.x + box.width * column, box.y + box.height * row);
        found = await scene(page).getAttribute('data-hotspot') === 'square';
      }
    }
    expect(found, 'a roof square answers the pointer').toBe(true);
    await page.waitForTimeout(300);
    const after = await outlined();
    expect(after - before, 'the square under the pointer is outlined').toBeGreaterThan(30);
  });
});

/**
 * The hall is pitch black but for the pendant's pool on the table and the few small practicals.
 * Floor and walls fall to black, and the lit table keeps its detail. `picture` is the part of the
 * canvas no control covers and `floor` a patch of bare floor in the arrival frame, both as shares
 * of the canvas.
 */
const ARRIVALS = [
  { name: 'desktop', width: 1440, height: 900, picture: [0, 0, 1, 1], floor: [0.3, 0.93, 0.7, 0.995] },
  // On a phone the caption and the compact tray lie over the canvas's foot: the picture is what shows above them.
  { name: 'phone', width: 390, height: 844, picture: [0, 0, 1, 0.76], floor: [0.15, 0.62, 0.85, 0.74] },
] as const;

test('a phone keeps at least three fifths of its height for the scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The phone size is measured in one project.');
  await page.setViewportSize({ width: 390, height: 844 });
  await enterRoom(page);
  await viewSettled(page);
  const band = await page.locator('.ga-scene-band').boundingBox();
  const caption = await page.locator('.ga-feedback').boundingBox();
  const verbs = await page.locator('.ga-actions').boundingBox();
  if (!band || !caption || !verbs) throw new Error('The phone layout is missing a region.');
  // The scene shows from the head of its band down to the tray laid over its foot.
  const open = Math.min(caption.y, verbs.y) - band.y;
  expect(open / 844).toBeGreaterThanOrEqual(0.6);
  // One "Drawing" names the selected fitting; the result band does not repeat it.
  await expect(atrium(page).getByTestId('ga-observation')).toHaveCount(0);
});

for (const { name, width, height, picture, floor } of ARRIVALS) {
  test(`${name} arrival is black outside the lamp's pool`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Both sizes are measured in one project.');
    await page.setViewportSize({ width, height });
    await enterRoom(page);
    await viewSettled(page);
    await page.waitForTimeout(1500);
    const whole = await tonesOf(page, '.ga-canvas canvas', picture);
    const ground = await tonesOf(page, '.ga-canvas canvas', floor);
    console.log(`${name} luma: 60th percentile ${whole.percentile(0.6)}, median ${whole.percentile(0.5)}, 99th ${whole.percentile(0.99)}, floor median ${ground.percentile(0.5)}, lit saturation ${(whole.litSaturation() * 100).toFixed(1)}%`);
    // At least 60% of the picture is at or below luma 8, and its median is far below a low key.
    expect(whole.percentile(0.6)).toBeLessThanOrEqual(8);
    expect(whole.percentile(0.5)).toBeLessThanOrEqual(15);
    expect(ground.percentile(0.5)).toBeLessThanOrEqual(5);
    // The pool is not crushed with the dark: the table's highlights stay bright and short of clipping.
    expect(whole.percentile(0.99)).toBeGreaterThanOrEqual(150);
    expect(whole.percentile(0.99)).toBeLessThanOrEqual(200);
    // Lit surfaces are greyed, not saturated: the lamp is a warm white on worn materials.
    expect(whole.litSaturation()).toBeLessThanOrEqual(0.46);
  });
}
