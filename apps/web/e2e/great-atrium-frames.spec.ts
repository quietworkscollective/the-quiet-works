import { readFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { AtriumRig, Vec3 } from '../src/chambers/great-atrium/scene/rig-types.ts';
import { frameProjector } from '../src/chambers/great-atrium/scene/scene-model.ts';
import type { AtriumView } from '../src/chambers/great-atrium/model.ts';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import { action, atrium, enterAtrium, selectObject, solveCircuit } from './great-atrium-helpers.ts';
import { activateDoor } from './helpers.ts';
import { decodePng } from './png.ts';

const rig = JSON.parse(readFileSync(new URL('../src/chambers/great-atrium/rig.json', import.meta.url), 'utf8')) as AtriumRig;
// The arrival frame: the table station with the drawing selected and every fitting at rest. Only the
// fields the frame reads are given. The room's reducer is not loaded here: it imports the sealed
// records as JSON, which the test runner's loader refuses without an import attribute.
const initialView = {
  phase: 'parked',
  scene: { frame: { station: 'inspection-table', object: 'drawing' }, poses: { leather: 'folded', spare: 'sewn' } },
} as unknown as Pick<AtriumView, 'phase' | 'scene'>;
const canvas = (page: Page) => page.locator('.ga-canvas canvas');

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const image = await canvas(page).screenshot();
  await testInfo.attach(name, { body: image, contentType: 'image/png' });
}

async function project(page: Page, point: Vec3): Promise<{ x: number; y: number }> {
  const bounds = await canvas(page).boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The rendered Atrium canvas has no bounds.');
  // The room's own projector: fabrication-space rig points through the frame the scene shows,
  // including the lift that clears the phone tray. The DOM lettering is placed by the same function.
  const spot = frameProjector(rig, initialView, bounds.width, bounds.height)(point);
  if (!spot) throw new Error('The rig point is behind the table camera.');
  return { x: bounds.x + spot.left * bounds.width / 100, y: bounds.y + spot.top * bounds.height / 100 };
}

async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function pressScenePoint(page: Page, testInfo: TestInfo, point: Vec3, name: string, phase: string): Promise<void> {
  const target = await project(page, point);
  await page.mouse.move(target.x, target.y);
  await page.mouse.down();
  await expect(atrium(page).getByTestId('ga-contact')).toHaveAttribute('data-contact', 'pressed');
  await capture(page, testInfo, `${name}-contact`);
  await page.mouse.up();
  await expect(atrium(page)).toHaveAttribute('data-phase', phase);
  await capture(page, testInfo, `${name}-released`);
}

test('the production policy lets the room load its own model and rig', async ({ page }) => {
  // The site's policy is connect-src 'none'. A room that fetches its model or its rig, even from
  // its own origin, is refused in production only and falls back to the text rendering.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { tqwPolicyViolations: string[] }).tqwPolicyViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await enterAtrium(page, false);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { tqwPolicyViolations: string[] }).tqwPolicyViolations)).toEqual([]);
  await expect(atrium(page)).toHaveAttribute('data-mode', 'visual');
  await expect(canvas(page)).toHaveCount(1);
});

test('station and fitting frames stay bound to their room controls', async ({ page }, testInfo) => {
  await enterAtrium(page, false);
  await expect(canvas(page)).toHaveCount(1);
  await capture(page, testInfo, 'arrival-frame');

  const stations = [
    ['inspection-table', 'drawing'],
    ['low-arm', 'low-arm'],
    ['repair-anchor', 'repair-tag'],
    ['bench', 'bench-note'],
  ] as const;
  for (const [station, object] of stations) {
    await atrium(page).getByTestId(`ga-station-${station}`).click();
    await expect(atrium(page)).toHaveAttribute('data-station', station);
    await expect(atrium(page)).toHaveAttribute('data-object', object);
    const bounds = await canvas(page).boundingBox();
    expect(bounds?.width).toBeGreaterThan(0);
    expect(bounds?.height).toBeGreaterThan(0);
    await capture(page, testInfo, `station-${station}`);
  }

  for (const fitting of ['office-inspection', 'tomorrow-dispatch', 'desk-plate', 'exchange-connection-card', 'hinged-cover', 'bracket', 'low-arm', 'repair-tag', 'bench-note'] as const) {
    await selectObject(page, fitting);
    await expect(atrium(page)).toHaveAttribute('data-object', fitting);
    await expect(atrium(page).getByTestId('ga-exit')).toBeVisible();
    await capture(page, testInfo, `fitting-${fitting}`);
  }

  await selectObject(page, 'square');
  await expect(atrium(page)).toHaveAttribute('data-square', `${rig.instances.representativeSquare.batch}:${rig.instances.representativeSquare.instanceId}`);
  await capture(page, testInfo, 'representative-square-support');

  const bounds = await canvas(page).boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The rendered Atrium canvas has no bounds.');
  const representative = `${rig.instances.representativeSquare.batch}:${rig.instances.representativeSquare.instanceId}`;
  let offCenter: string | null = null;
  // The arrival frame stands at eye level under the hung roof: the view tilts up to bring the roof
  // across its head. Points below the roof belong to the walls and the windows.
  await atrium(page).getByTestId('ga-station-inspection-table').click();
  await expect(atrium(page)).toHaveAttribute('data-object', 'drawing');
  await page.keyboard.down('ArrowUp');
  await expect.poll(async () => Number((await page.locator('.ga-canvas').getAttribute('data-gaze'))?.split(',')[1])).toBeGreaterThan(0.29);
  await page.keyboard.up('ArrowUp');
  for (const y of [0.015, 0.03, 0.045, 0.06, 0.075]) {
    for (const x of [0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.92]) {
      await page.mouse.click(bounds.x + bounds.width * x, bounds.y + bounds.height * y);
      const square = await atrium(page).getAttribute('data-square');
      if (square && square !== representative) {
        offCenter = square;
        break;
      }
    }
    if (offCenter) break;
  }
  expect(offCenter, 'a direct mesh hit should bind a different square instance').not.toBeNull();
  await capture(page, testInfo, 'off-center-square-support');
});

test('projected destination keys and the drawn strokes accept real canvas input', async ({ page }, testInfo) => {
  await enterAtrium(page, false);
  await capture(page, testInfo, 'unpressed-arrival');
  await action(page, 'trace-return').click();

  for (const [anchor, phase] of [
    ['A_Exchange', 'exchange'],
    ['A_Tomorrow', 'tomorrow'],
    ['A_OfficeReturn', 'returned'],
  ] as const) {
    await pressScenePoint(page, testInfo, rig.anchors[anchor]!.position, `key-${anchor}`, phase);
  }

  for (const leg of [1, 2, 3] as const) {
    const hit = atrium(page).getByTestId(`ga-line-${leg}`);
    const bounds = await hit.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await hit.click();
    await expect(atrium(page).getByTestId('ga-source-used')).toHaveText(
      leg === 1 ? COPY.source['memo-onward'] : leg === 2 ? COPY.source['ticket-inbound'] : COPY.source['ticket-return'],
    );
  }

  const proofDrawn = await atrium(page).getByTestId('ga-proof-drawn').boundingBox();
  const proofReal = await atrium(page).getByTestId('ga-proof-real').boundingBox();
  expect(proofDrawn).not.toBeNull();
  expect(proofReal).not.toBeNull();
  if (!proofDrawn || !proofReal) throw new Error('Both proof labels must be visible after the return.');
  const proofOverlaps = proofDrawn.x < proofReal.x + proofReal.width
    && proofDrawn.x + proofDrawn.width > proofReal.x
    && proofDrawn.y < proofReal.y + proofReal.height
    && proofDrawn.y + proofDrawn.height > proofReal.y;
  expect(proofOverlaps).toBe(false);
  await capture(page, testInfo, 'returned-proof-leaders');

  // Strokes, keys, camera travel and the gaze all ease over up to about a second and a half. The
  // room reports each separately: wait until fittings have stopped (data-motion), the camera has
  // arrived (data-travelling) and the gaze has stopped easing before checking that it holds still.
  const host = page.locator('.ga-canvas');
  await expect(host).toHaveAttribute('data-motion', 'false', { timeout: 10_000 });
  await expect(host).toHaveAttribute('data-travelling', 'false', { timeout: 10_000 });
  let lastGaze = '';
  await expect.poll(async () => {
    const gaze = (await host.getAttribute('data-gaze')) ?? '';
    const still = gaze === lastGaze;
    lastGaze = gaze;
    return still;
  }, { timeout: 10_000, intervals: [250] }).toBe(true);
  await settleFrames(page);
  const before = decodePng(await canvas(page).screenshot());
  await settleFrames(page);
  const after = decodePng(await canvas(page).screenshot());
  expect(after.width).toBe(before.width);
  expect(after.height).toBe(before.height);
  let changed = 0;
  for (let y = 0; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      if (before.at(x, y).some((channel, index) => Math.abs(channel - after.at(x, y)[index]!) > 2)) changed += 1;
    }
  }
  expect(changed / (before.width * before.height), 'the idle room should stop changing beyond software-rendering noise').toBeLessThanOrEqual(0.001);
});

test('repeated entry and exit removes the room canvas and remounts one scene', async ({ page }) => {
  for (let visit = 0; visit < 3; visit += 1) {
    if (visit === 0) await enterAtrium(page, false);
    else await activateDoor(page, 'The Great Atrium', 'open');
    await expect(atrium(page)).toBeVisible();
    await expect(canvas(page)).toHaveCount(1);
    await atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' }).click();
    await expect(atrium(page)).toHaveCount(0);
    await expect(canvas(page)).toHaveCount(0);
  }
});

test('native stroke controls remain separate and reachable in the text rendering', async ({ page }) => {
  await enterAtrium(page);
  await solveCircuit(page);
  for (const leg of [1, 2, 3] as const) {
    const hit = atrium(page).getByTestId(`ga-line-${leg}`);
    const bounds = await hit.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await hit.focus();
    await expect(hit).toBeFocused();
  }
});
