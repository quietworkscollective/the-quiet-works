import { expect, test } from '@playwright/test';
import { codexFloorPasses } from '../src/chambers/codex-room/scene/lighting.ts';
import {
  codexViewport,
  canvas,
  captureCodexFrame,
  captureMotionSequence,
  clickAction,
  clearDiagnosticCoverageMode,
  closeSheet,
  enterCodexRoom,
  expectDarkRoomFrame,
  expectPrintedField,
  expectLeaveVisible,
  muteCodexRoom,
  requireVisualHook,
  room,
  readDiagnosticCoverage,
  selectObject,
  setDiagnosticCoverageMode,
  setDiagnosticYaw,
  station,
  waitForMotion,
} from './codex-room-helpers.ts';

function expectEvidenceMedian(value: number, range: readonly [number, number], label: string): void {
  expect(value, `${label} median Y prime`).toBeGreaterThanOrEqual(range[0]);
  expect(value, `${label} median Y prime`).toBeLessThanOrEqual(range[1]);
}

function expectFloorDarkness(metrics: Awaited<ReturnType<typeof captureCodexFrame>>): void {
  expect(metrics.floorPixels, 'visible floor mask pixel count').toBeGreaterThan(0);
  expect(metrics.floorMedian, 'floor median sample').not.toBeNull();
  expect(codexFloorPasses(metrics), 'floor median must be at or below five').toBe(true);
}

/** Paper-dominant closes: the floor is gated only where it shows, and the surroundings are recorded, not gated. */
function expectEvidenceLighting(metrics: Awaited<ReturnType<typeof captureCodexFrame>>): void {
  if (metrics.floorPixels > 0) expectFloorDarkness(metrics);
  expect(metrics.litPixels).toBeGreaterThan(0);
  expect(metrics.litP99).toBeGreaterThanOrEqual(150);
  expect(metrics.litP99).toBeLessThanOrEqual(200);
  expect(metrics.meanLitSaturation).toBeLessThanOrEqual(46);
}

function expectTurnLimitLighting(metrics: Awaited<ReturnType<typeof captureCodexFrame>>): void {
  expectEvidenceMedian(metrics.median, [2, 10], 'turn limit');
  expectFloorDarkness(metrics);
  expect(metrics.offPoolPixels).toBeGreaterThan(0);
  expect(metrics.offPoolDarkFraction).toBeGreaterThanOrEqual(0.6);
  if (metrics.litPixels > 0) {
    expect(metrics.litP99).toBeLessThanOrEqual(200);
    expect(metrics.meanLitSaturation).toBeLessThanOrEqual(46);
  }
}

test.use(codexViewport);

test.describe('Codex Room frames and evidence', () => {
  test.setTimeout(180_000);

  test('arrival and all three wide stations meet the authored darkness gates', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);
    expectDarkRoomFrame(await captureCodexFrame(page, testInfo, 'codex-arrival-index'));

    for (const id of ['binder', 'frame', 'index'] as const) {
      await station(page, id).click();
      await expect(room(page)).toHaveAttribute('data-station', id);
      expectDarkRoomFrame(await captureCodexFrame(page, testInfo, `codex-wide-${id}`));
      await expectLeaveVisible(page);
    }
  });

  test('muted arrival remains measured through eleven seconds of idle motion', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);
    await requireVisualHook(page);
    const samples: Array<{ second: number; bytes: number }> = [];
    for (let second = 0; second <= 11; second += 1) {
      const frame = await canvas(page).screenshot();
      samples.push({ second, bytes: frame.byteLength });
      await testInfo.attach(`codex-muted-idle-${String(second).padStart(2, '0')}s`, { body: frame, contentType: 'image/png' });
      if (second < 11) await page.waitForTimeout(1_000);
    }
    await testInfo.attach('codex-muted-idle-timing', {
      body: JSON.stringify({ viewport: page.viewportSize(), project: testInfo.project.name, samples }, null, 2),
      contentType: 'application/json',
    });
    expect(samples).toHaveLength(12);
    await expectLeaveVisible(page);
  });

  test('index, comparison and repair close compositions keep their separate luminance gates', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);

    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeSheet(page);
    const index = await captureCodexFrame(page, testInfo, 'codex-index-close');
    expectEvidenceMedian(index.median, [35, 105], 'index close');
    expectEvidenceLighting(index);

    await clickAction(page, 'open-register');
    await waitForMotion(page);
    await closeIfOpen(page);
    const opened = await captureCodexFrame(page, testInfo, 'codex-register-open-handling');
    expectEvidenceMedian(opened.median, [10, 28], 'open and handling');
    expectEvidenceLighting(opened);
    expect(opened.offPoolPixels).toBeGreaterThan(0);
    expect(opened.offPoolDarkFraction, 'open and handling off-pool pixels at or below Y prime 8').toBeGreaterThanOrEqual(0.6);
    await clickAction(page, 'read-leaf-1');
    await waitForMotion(page);
    await closeIfOpen(page);
    const leaf = await captureCodexFrame(page, testInfo, 'codex-leaf-close');
    expectEvidenceMedian(leaf.median, [35, 105], 'leaf close');
    expectEvidenceLighting(leaf);
    await clickAction(page, 'turn-leaf-3');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'overlay-1976');
    await waitForMotion(page);
    await closeIfOpen(page);
    const comparison = await captureCodexFrame(page, testInfo, 'codex-comparison-close');
    expectEvidenceMedian(comparison.median, [45, 115], 'comparison close');
    expectEvidenceLighting(comparison);

    await clickAction(page, 'lift-cloth-guard');
    await waitForMotion(page);
    await closeIfOpen(page);
    const repair = await captureCodexFrame(page, testInfo, 'codex-repair-close');
    expectEvidenceMedian(repair.median, [25, 85], 'repair close');
    expectEvidenceLighting(repair);
  });

  test('motion evidence includes start, intermediate and settled poses', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);
    await selectObject(page, 'register');
    await waitForMotion(page);
    await captureMotionSequence(page, testInfo, 'codex-cover-open', 360, async () => clickAction(page, 'open-register'));
    await closeIfOpen(page);
    await selectObject(page, 'leaf-2');
    await waitForMotion(page);
    await captureMotionSequence(page, testInfo, 'codex-leaf-turn', 640, async () => clickAction(page, 'turn-leaf-2'));
    await closeIfOpen(page);
    await clickAction(page, 'turn-leaf-3');
    await waitForMotion(page);
    await closeIfOpen(page);
    await selectObject(page, 'duplicate');
    await waitForMotion(page);
    await captureMotionSequence(page, testInfo, 'codex-duplicate-overlay', 280, async () => clickAction(page, 'overlay-1976'));
    await closeIfOpen(page);
    await selectObject(page, 'cloth-guard');
    await waitForMotion(page);
    await captureMotionSequence(page, testInfo, 'codex-guard-lift', 260, async () => clickAction(page, 'lift-cloth-guard'));
  });

  test('the phone projections keep all three authority fields visible at least 120 by 20 CSS pixels', { tag: '@codex-room-authored' }, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterCodexRoom(page, { clearProgress: true });
    const measure = async (physicalKey: string) => {
      const readBounds = async () => (await requireVisualHook(page)).authorityFields[physicalKey] ?? null;
      await expect.poll(async () => (await readBounds())?.visible ?? false).toBe(true);
      const bounds = await readBounds();
      expect(bounds, `${physicalKey} has a visible physical projection`).not.toBeNull();
      if (!bounds?.visible) throw new Error(`The ${physicalKey} field has no visible phone projection.`);
      expect(bounds.width, `${physicalKey} projected width`).toBeGreaterThanOrEqual(120);
      expect(bounds.height, `${physicalKey} projected height`).toBeGreaterThanOrEqual(20);
    };

    await clickAction(page, 'read-index');
    await waitForMotion(page);
    await closeSheet(page);
    await measure('indexBoard');

    await clickAction(page, 'open-register');
    await waitForMotion(page);
    await closeIfOpen(page);
    await clickAction(page, 'turn-leaf-3');
    await waitForMotion(page);
    await closeIfOpen(page);
    await measure('leaf3');
    await clickAction(page, 'overlay-1976');
    await waitForMotion(page);
    await closeIfOpen(page);
    await measure('duplicate');
    await expectLeaveVisible(page);
  });

  test('normal and reduced motion settle at the same committed endpoint', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    await clickAction(page, 'open-register');
    await waitForMotion(page);
    const normal = await room(page).evaluate((root) => ({
      register: root.getAttribute('data-register'),
      leaf: root.getAttribute('data-leaf'),
      panel: root.getAttribute('data-panel'),
      frame: root.querySelector('[data-testid="cr-canvas"]')?.getAttribute('data-frame'),
    }));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterCodexRoom(page, { clearProgress: true });
    await expect(room(page)).toHaveAttribute('data-reduced-motion', 'true');
    await clickAction(page, 'open-register');
    await waitForMotion(page);
    const reduced = await room(page).evaluate((root) => ({
      register: root.getAttribute('data-register'),
      leaf: root.getAttribute('data-leaf'),
      panel: root.getAttribute('data-panel'),
      frame: root.querySelector('[data-testid="cr-canvas"]')?.getAttribute('data-frame'),
    }));
    expect(reduced).toEqual(normal);
    await expectLeaveVisible(page);
  });

  test('printed DOM equivalents match the allowlisted physical ink hashes', async ({ page }) => {
    await enterCodexRoom(page, { clearProgress: true });
    const perform = async (verb: string) => {
      await clickAction(page, verb);
      await waitForMotion(page);
      await closeIfOpen(page);
    };

    await perform('read-index');
    await expectPrintedField(page, 'indexBoard');
    await perform('open-register');
    await expectPrintedField(page, 'registerCover');
    await expectPrintedField(page, 'insideCoverSchedule');
    await perform('read-leaf-1');
    await expectPrintedField(page, 'leaf1');
    await perform('turn-leaf-2');
    await expectPrintedField(page, 'leaf2');
    await perform('turn-leaf-3');
    await expectPrintedField(page, 'leaf3');
    await perform('overlay-1976');
    await expectPrintedField(page, 'duplicate');
    await perform('lift-cloth-guard');
    await expectPrintedField(page, 'guardNote');
    await expectLeaveVisible(page);
  });

  test('the scene and measurement masks cover the full authored phone frame', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterCodexRoom(page, { clearProgress: true });
    const hook = await requireVisualHook(page);
    expect(hook.masks.offPool.length).toBeGreaterThan(0);
    await captureCodexFrame(page, testInfo, 'codex-native-phone-arrival');
  });

  test('all station yaw sweeps cover their corner rays and detect the missing-edge negative control', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);
    await requireVisualHook(page);
    const sweep = [];
    const yaws = Array.from({ length: 13 }, (_, index) => -90 + index * 15);

    try {
      await setDiagnosticCoverageMode(page, 'magenta');
      for (const stationId of ['index', 'binder', 'frame'] as const) {
        await station(page, stationId).click();
        await expect(room(page)).toHaveAttribute('data-station', stationId);
        for (const yaw of yaws) {
          await setDiagnosticYaw(page, yaw);
          await waitForMotion(page);
          const sample = await readDiagnosticCoverage(page);
          expect(sample.station).toBe(stationId);
          expect(sample.yawDegrees).toBeCloseTo(yaw, 1);
          expect(sample.sampledPixels).toBeGreaterThan(0);
          expect(sample.exposedPixels, `${stationId} at ${yaw} degrees`).toBe(0);
          expect(sample.cornerRaySamples).toBeGreaterThan(0);
          expect(sample.uncoveredCornerRays, `${stationId} at ${yaw} degrees`).toBe(0);
          sweep.push(sample);
        }
      }

      // The same sweep must notice a missing edge return from at least one of its views.
      await setDiagnosticCoverageMode(page, 'missing-edge-return');
      let negativeControl = await readDiagnosticCoverage(page);
      findHole: for (const stationId of ['index', 'binder', 'frame'] as const) {
        await station(page, stationId).click();
        await expect(room(page)).toHaveAttribute('data-station', stationId);
        for (const yaw of [...yaws].reverse()) {
          await setDiagnosticYaw(page, yaw);
          await waitForMotion(page);
          negativeControl = await readDiagnosticCoverage(page);
          expect(negativeControl.station).toBe(stationId);
          expect(negativeControl.yawDegrees).toBeCloseTo(yaw, 1);
          if (negativeControl.exposedPixels > 0) break findHole;
        }
      }
      await testInfo.attach('codex-edge-return-negative-control', {
        body: JSON.stringify(negativeControl, null, 2),
        contentType: 'application/json',
      });
      await testInfo.attach('codex-edge-return-negative-control-frame', {
        body: await canvas(page).screenshot(),
        contentType: 'image/png',
      });
      expect(negativeControl.removedShellTriangles, 'the negative control must remove shell geometry').toBeGreaterThan(0);
      expect(negativeControl.exposedPixels, `removing an edge return must expose diagnostic background; first hits: ${JSON.stringify(negativeControl.firstHitMeshCounts)}`).toBeGreaterThan(0);
      await testInfo.attach('codex-diagnostic-yaw-sweep', {
        body: JSON.stringify({ viewport: page.viewportSize(), project: testInfo.project.name, sweep, negativeControl }, null, 2),
        contentType: 'application/json',
      });
    } finally {
      await clearDiagnosticCoverageMode(page);
    }
  });

  test('station turn-limit views meet the authored lighting envelope', { tag: '@codex-room-authored' }, async ({ page }, testInfo) => {
    await enterCodexRoom(page, { clearProgress: true });
    await muteCodexRoom(page);
    await requireVisualHook(page);

    try {
      await setDiagnosticCoverageMode(page, 'off');
      for (const stationId of ['index', 'binder', 'frame'] as const) {
        await station(page, stationId).click();
        for (const yaw of [-90, 90] as const) {
          await setDiagnosticYaw(page, yaw);
          await waitForMotion(page);
          const hook = await requireVisualHook(page);
          expect(hook.viewYawDegrees).toBeCloseTo(yaw, 1);
          expectTurnLimitLighting(await captureCodexFrame(page, testInfo, `codex-${stationId}-yaw-${yaw}`));
        }
      }
    } finally {
      await clearDiagnosticCoverageMode(page);
    }
  });
});

async function closeIfOpen(page: Parameters<typeof enterCodexRoom>[0]): Promise<void> {
  if (await room(page).getByTestId('cr-sheet').count() > 0) await closeSheet(page);
}
