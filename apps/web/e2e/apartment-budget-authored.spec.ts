import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { action, apartment, control, enterApartment, scene, selectObject, waitForMotion } from './apartment-helpers.ts';
import { activateDoor, engageGameWindow, expectSpine } from './helpers.ts';

interface RendererCounts {
  drawCalls: number;
  triangles: number;
  peakDrawCalls: number;
  peakTriangles: number;
}

interface HandoffSample {
  apartment: { drawCalls: number; triangles: number } | null;
  corridor: { drawCalls: number; triangles: number } | null;
}

interface HandoffWindow extends Window {
  __tqwA1?: { finish(): { calls: number; triangles: number } };
  __apartmentHandoffSamples?: HandoffSample[];
  __apartmentHandoffTimer?: number;
}

async function rendererCounts(page: Page, testInfo: TestInfo, name: string): Promise<RendererCounts> {
  const output = page.getByTestId('ap-test-measurements');
  await expect(output).toHaveAttribute('data-peak-draw-calls', /^\d+$/);
  const counts = await output.evaluate((node) => ({
    drawCalls: Number(node.getAttribute('data-draw-calls')),
    triangles: Number(node.getAttribute('data-triangles')),
    peakDrawCalls: Number(node.getAttribute('data-peak-draw-calls')),
    peakTriangles: Number(node.getAttribute('data-peak-triangles')),
  }));
  await testInfo.attach(`${name}-renderer`, { body: JSON.stringify(counts, null, 2), contentType: 'application/json' });
  return counts;
}

function expectRendererBudget(counts: RendererCounts, state: string): void {
  expect(counts.drawCalls, `${state} draw calls`).toBeGreaterThan(0);
  expect(counts.triangles, `${state} triangles`).toBeGreaterThan(0);
  expect(counts.drawCalls, `${state} draw calls`).toBeLessThanOrEqual(150);
  expect(counts.triangles, `${state} triangles`).toBeLessThanOrEqual(250_000);
  expect(counts.peakDrawCalls, `${state} peak draw calls`).toBeLessThanOrEqual(150);
  expect(counts.peakTriangles, `${state} peak triangles`).toBeLessThanOrEqual(250_000);
}

async function startHandoffSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as HandoffWindow;
    const samples: HandoffSample[] = [];
    scope.__apartmentHandoffSamples = samples;
    scope.__apartmentHandoffTimer = window.setInterval(() => {
      const output = document.querySelector<HTMLOutputElement>('[data-testid="ap-test-measurements"]');
      const apartmentCounts = output ? {
        drawCalls: Number(output.dataset['drawCalls']),
        triangles: Number(output.dataset['triangles']),
      } : null;
      const finished = scope.__tqwA1?.finish();
      const corridorCounts = finished ? { drawCalls: finished.calls, triangles: finished.triangles } : null;
      if (apartmentCounts || corridorCounts) samples.push({ apartment: apartmentCounts, corridor: corridorCounts });
    }, 50);
  });
}

async function stopHandoffSampler(page: Page): Promise<HandoffSample[]> {
  return page.evaluate(() => {
    const scope = window as HandoffWindow;
    if (scope.__apartmentHandoffTimer !== undefined) window.clearInterval(scope.__apartmentHandoffTimer);
    return scope.__apartmentHandoffSamples ?? [];
  });
}

test.describe('Apartment authored renderer budget', () => {
  test.setTimeout(240_000);

  test('arrival, reveal, optional objects and corridor handoff stay within budget', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterApartment(page, { clearProgress: true });
    await waitForMotion(page);
    expectRendererBudget(await rendererCounts(page, testInfo, 'arrival'), 'arrival');

    await action(page, 'open-service-flap').click();
    await action(page, 'test').click();
    await expect(scene(page)).toHaveAttribute('data-frame', 'transmitter-reveal');
    await waitForMotion(page);
    expectRendererBudget(await rendererCounts(page, testInfo, 'reveal'), 'reveal');

    const openOptional = async (objectId: string, verb: string) => {
      await selectObject(page, objectId);
      await action(page, verb).click();
      await waitForMotion(page);
    };
    await openOptional('service-papers', 'read-service-papers');
    await openOptional('repair-cover', 'lift-repair-cover');
    await openOptional('phone', 'lift-phone');
    await openOptional('bill', 'read-bill');
    await openOptional('cup-saucer', 'lift-cup');
    await selectObject(page, 'cup-saucer');
    await action(page, 'turn-saucer').click();
    await waitForMotion(page);
    await openOptional('shopping-list', 'turn-magnet');
    await openOptional('cushion', 'lift-cushion');
    await openOptional('table-plate', 'read-plate');
    await openOptional('service-tag', 'read-service-tag');
    await openOptional('bent-key', 'examine-key');
    expectRendererBudget(await rendererCounts(page, testInfo, 'optional-objects-open'), 'all optional objects open');

    await startHandoffSampler(page);
    try {
      await control(page, 'leave').click();
      await expect(apartment(page)).toHaveCount(0);
      await expectSpine(page, 'corridor');
      await engageGameWindow(page);
      const corridorCanvas = page.locator('.tqw-corridor-canvas');
      await expect(corridorCanvas.locator('canvas')).toHaveAttribute('data-world', 'ready', { timeout: 90_000 });
      await expect.poll(() => page.evaluate(() => typeof (window as HandoffWindow).__tqwA1?.finish === 'function')).toBe(true);
      await activateDoor(page, 'The Apartment', 'open');
      await expectSpine(page, 'chamber');
      await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true');
      await waitForMotion(page);
    } finally {
      const samples = await stopHandoffSampler(page);
      const corridorOnly = samples.filter((sample) => sample.corridor && !sample.apartment);
      const overlap = samples.filter((sample) => sample.corridor && sample.apartment);
      expect(corridorOnly.length, 'the handoff includes the live corridor renderer').toBeGreaterThan(0);
      expect(overlap.length, 'the handoff samples the corridor and Apartment while both render').toBeGreaterThan(0);
      for (const sample of samples) {
        for (const [state, counts] of [['Apartment', sample.apartment], ['corridor', sample.corridor]] as const) {
          if (!counts) continue;
          expect(counts.drawCalls, `${state} handoff draw calls`).toBeLessThanOrEqual(150);
          expect(counts.triangles, `${state} handoff triangles`).toBeLessThanOrEqual(250_000);
        }
      }
      const peak = samples.reduce((current, sample) => {
        const drawCalls = (sample.apartment?.drawCalls ?? 0) + (sample.corridor?.drawCalls ?? 0);
        const triangles = (sample.apartment?.triangles ?? 0) + (sample.corridor?.triangles ?? 0);
        return { drawCalls: Math.max(current.drawCalls, drawCalls), triangles: Math.max(current.triangles, triangles) };
      }, { drawCalls: 0, triangles: 0 });
      await testInfo.attach('corridor-handoff-renderer-peak', {
        body: JSON.stringify({ ...peak, samples: samples.length, overlapSamples: overlap.length }, null, 2),
        contentType: 'application/json',
      });
      expect(peak.drawCalls, 'combined peak draw calls across the corridor handoff').toBeLessThanOrEqual(300);
      expect(peak.triangles, 'combined peak triangles across the corridor handoff').toBeLessThanOrEqual(500_000);
    }
  });
});
