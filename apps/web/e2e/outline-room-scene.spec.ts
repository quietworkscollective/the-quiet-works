import { expect, test, type Page } from '@playwright/test';
import { roomReady } from './helpers.ts';
import { decodePng } from './png.ts';

/**
 * The Outline Room answers in the room itself: a tap on a fitting moves it, a drag or the arrow
 * keys turn the view across the built half-circle, and the arrival frame is as dark as the
 * Exchange's. Each guard reads the production build.
 */
const room = (page: Page) => page.locator('.annex-codex-room');
const scene = (page: Page) => page.locator('.annex-codex-scene');
const canvas = (page: Page) => page.locator('.annex-codex-scene canvas');
const caption = (page: Page) => room(page).getByRole('status').first();

async function enterRoom(page: Page): Promise<void> {
  await page.goto('/outline-room');
  await expect(room(page)).toBeVisible();
  await expect.poll(async () => Math.round((await room(page).boundingBox())?.y ?? Number.NaN)).toBe(0);
  await roomReady(page);
  await expect(room(page)).toHaveAttribute('data-mode', 'visual');
}

/** Where Tin A sits in the arrival frame, as shares of the canvas, when the scene names nothing under the pointer. */
const TIN_A_ARRIVAL = { x: 0.423, y: 0.455 } as const;

/** A point on the canvas where a fitting answers the pointer, found by hovering across the frame. */
async function pointOn(page: Page, hotspot: string, fallback: { x: number; y: number }): Promise<{ x: number; y: number }> {
  const box = await canvas(page).boundingBox();
  if (!box) throw new Error('The scene has no canvas.');
  for (let row = 0.3; row <= 0.7; row += 0.02) {
    for (let column = 0.2; column <= 0.8; column += 0.02) {
      const x = box.x + box.width * column;
      const y = box.y + box.height * row;
      await page.mouse.move(x, y);
      if (await scene(page).getAttribute('data-hotspot') === hotspot) return { x, y };
    }
  }
  return { x: box.x + box.width * fallback.x, y: box.y + box.height * fallback.y };
}

interface Luma {
  /** The luma, 0 to 255, at or below which this share of the region's pixels fall. */
  percentile(share: number): number;
}

/** Rec. 709 luma of the displayed pixels of part of an element: `within` is [left, top, right, bottom] as shares of it. */
async function lumaOf(page: Page, selector: string, within: readonly [number, number, number, number] = [0, 0, 1, 1]): Promise<Luma> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Nothing to measure at ${selector}.`);
  const clip = {
    x: box.x + box.width * within[0], y: box.y + box.height * within[1],
    width: box.width * (within[2] - within[0]), height: box.height * (within[3] - within[1]),
  };
  const raster = decodePng(await page.screenshot({ clip }));
  const histogram = new Array<number>(256).fill(0);
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      const [red, green, blue] = raster.at(x, y);
      histogram[Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)]! += 1;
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
  };
}

test.describe('desktop scene', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'One desktop run covers the pointer and the keyboard.');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('a tap on Tin A in the scene traces it: the pantograph moves and the line is drawn', async ({ page }) => {
    await enterRoom(page);
    const tin = await pointOn(page, 'tin-a', TIN_A_ARRIVAL);
    await page.mouse.click(tin.x, tin.y);
    // The room carries out the verb; the rail reports it. A tap that only selects leaves "Tin A" here.
    await expect(caption(page)).toHaveText('Tin A traced on the left.');
    await expect(scene(page)).toHaveAttribute('data-motion', 'true');
    await expect(scene(page)).toHaveAttribute('data-motion', 'false', { timeout: 10_000 });
  });

  test('a tap on the bench or a wall changes nothing in the rail', async ({ page }) => {
    await enterRoom(page);
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('The scene has no canvas.');
    const before = await caption(page).textContent();
    // The bench's front rail, low in the frame, and bare wall high at the left.
    for (const [x, y] of [[0.5, 0.86], [0.12, 0.12]] as const) {
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    }
    await expect(caption(page)).toHaveText(before ?? '');
    await expect(room(page)).toHaveAttribute('data-selected-object', 'tin-a');
  });

  test('a drag turns the view to the edge of a half-circle and a tap still taps', async ({ page }) => {
    await enterRoom(page);
    const box = await canvas(page).boundingBox();
    if (!box) throw new Error('The scene has no canvas.');
    const limit = Number(await scene(page).getAttribute('data-yaw-limit'));
    // 1040 by 844 at 48 degrees vertical shows 57.5 degrees across: the view turns 61.2 either side.
    const horizontal = 2 * Math.atan(Math.tan((48 * Math.PI) / 360) * (box.width / box.height));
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
    // The drags began over fittings and tapped none of them.
    await expect(room(page)).toHaveAttribute('data-selected-object', 'tin-a');
    await expect(caption(page)).toHaveText('Can the drawings tell these tins apart?');
  });

  test('the arrow keys turn the view', async ({ page }) => {
    await enterRoom(page);
    await page.keyboard.down('ArrowLeft');
    await expect.poll(async () => Number((await scene(page).getAttribute('data-gaze'))?.split(',')[0])).toBeGreaterThan(0.2);
    await page.keyboard.up('ArrowLeft');
  });
});

/**
 * The room is pitch black but for one pool: the lamp on the bench and the instrument, and the hood's
 * practical. Floor, walls, cabinets and the bench's underside fall to black, and the lit instrument
 * keeps its detail. `picture` is the part of the canvas no control covers and `floor` a patch of bare floor in the
 * arrival frame, both as shares of the canvas.
 */
const ARRIVALS = [
  { name: 'desktop', width: 1440, height: 900, picture: [0, 0, 1, 1], floor: [0.34, 0.95, 0.66, 0.995] },
  // On a phone the captions and the tray lie over the canvas's foot: the picture is what shows above them.
  { name: 'phone', width: 390, height: 844, picture: [0, 0, 1, 0.7], floor: [0.2, 0.63, 0.8, 0.69] },
] as const;

for (const { name, width, height, picture, floor } of ARRIVALS) {
  test(`${name} arrival is black outside the lamp's pool`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Both sizes are measured in one project.');
    await page.setViewportSize({ width, height });
    await enterRoom(page);
    await page.waitForTimeout(1500);
    const scene = await lumaOf(page, '.annex-codex-scene canvas', picture);
    const ground = await lumaOf(page, '.annex-codex-scene canvas', floor);
    console.log(`${name} luma: 60th percentile ${scene.percentile(0.6)}, median ${scene.percentile(0.5)}, 99th ${scene.percentile(0.99)}, floor median ${ground.percentile(0.5)}`);
    // At least 60% of the scene is at or below luma 8, and the scene's median is far below the old low key.
    expect(scene.percentile(0.6)).toBeLessThanOrEqual(8);
    expect(scene.percentile(0.5)).toBeLessThanOrEqual(15);
    expect(ground.percentile(0.5)).toBeLessThanOrEqual(5);
    // The pool is not crushed with the dark: the instrument's highlights stay bright and short of clipping.
    expect(scene.percentile(0.99)).toBeGreaterThanOrEqual(150);
    expect(scene.percentile(0.99)).toBeLessThanOrEqual(200);
  });
}
