import { createHash } from 'node:crypto';
import { expect, type Locator, type Page, type TestInfo, type ViewportSize } from '@playwright/test';
import {
  CODEX_ROOM_PRINT_SHA256,
  CODEX_ROOM_RECORD_SHA256,
  normalizeSealedLine,
} from '../../../scripts/sealed-line-hashes.mjs';
import { closeMenu, openMenu } from './helpers.ts';
import { decodePng } from './png.ts';

/** The room's authored phone frame. It applies to these specs alone; the shared phone keeps its own size. */
export const codexViewport = {
  viewport: async ({ browserName: _browserName }: { browserName: string }, provide: (size: ViewportSize | null) => Promise<void>, info: TestInfo) => {
    await provide(info.project.name === 'mobile' ? { width: 390, height: 844 } : info.project.use.viewport ?? null);
  },
} as const;

export const room = (page: Page): Locator => page.getByTestId('cr-room');
export const scene = (page: Page): Locator => room(page).getByTestId('cr-scene');
export const canvasHost = (page: Page): Locator => room(page).getByTestId('cr-canvas');
export const canvas = (page: Page): Locator => canvasHost(page).locator('canvas');
export const action = (page: Page, verb: string): Locator => room(page).getByTestId(`cr-action-${verb}`);
export const control = (page: Page, id: string): Locator => id === 'retry-3d'
  ? room(page).getByTestId('cr-retry-3d')
  : page.getByTestId(`cr-room-control-${id}`);
export const station = (page: Page, id: string): Locator => room(page).getByTestId(`cr-station-${id}`);
export const object = (page: Page, id: string): Locator => room(page).getByTestId(`cr-object-${id}`);
export const hit = (page: Page, part: string): Locator => room(page).getByTestId(`cr-hit-${part}`);
export const found = (page: Page, record: string): Locator => room(page).getByTestId(`cr-found-${record}`);

const OBJECT_STATION: Readonly<Record<string, string>> = {
  index: 'index', register: 'binder', 'leaf-1': 'binder', 'leaf-2': 'binder', 'leaf-3': 'binder',
  'cloth-guard': 'binder', duplicate: 'frame', door: 'all',
};
const VERB_OBJECT: Readonly<Record<string, string>> = {
  'read-index': 'index', 'open-register': 'register', 'close-register': 'register',
  'turn-leaf-1': 'leaf-1', 'turn-leaf-2': 'leaf-2', 'turn-leaf-3': 'leaf-3',
  'read-leaf-1': 'leaf-1', 'read-leaf-2': 'leaf-2', 'read-leaf-3': 'leaf-3',
  'overlay-1976': 'duplicate', 'read-comparison': 'duplicate', 'lift-duplicate': 'duplicate',
  'lift-cloth-guard': 'cloth-guard', 'read-repair-note': 'cloth-guard',
};

type SealedRecordHashes = {
  title: string;
  from?: string;
  label: string;
  body: readonly string[];
  fields: Readonly<Record<string, string>>;
};

const RECORD_HASHES = CODEX_ROOM_RECORD_SHA256 as Record<string, SealedRecordHashes>;
const PRINT_HASHES = CODEX_ROOM_PRINT_SHA256 as Readonly<Record<string, string>>;

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface NamedRect extends NormalizedRect {
  readonly name: string;
}

export interface ProjectedFieldBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
}

export interface CodexRoomVisualHook {
  readonly version: 1;
  readonly viewYawDegrees: number;
  readonly authorityFields: Readonly<Record<string, ProjectedFieldBounds | null>>;
  readonly masks: {
    readonly floor: NormalizedRect | null;
    readonly offPool: readonly NamedRect[];
  };
}

export interface CodexRoomCoverageSample {
  readonly station: 'index' | 'binder' | 'frame';
  readonly yawDegrees: number;
  readonly sampledPixels: number;
  readonly exposedPixels: number;
  readonly cornerRaySamples: number;
  readonly uncoveredCornerRays: number;
  readonly removedShellTriangles: number;
  readonly firstHitMeshCounts: Readonly<Record<string, number>>;
}

export interface CodexRoomLumaSummary {
  readonly width: number;
  readonly height: number;
  readonly pixels: number;
  readonly median: number;
  readonly p99: number;
  readonly floorPixels: number;
  readonly floorMedian: number | null;
  readonly offPoolPixels: number;
  readonly offPoolDarkPixels: number;
  readonly offPoolDarkFraction: number;
  readonly offPoolMasks: Readonly<Record<string, number>>;
  readonly litPixels: number;
  readonly litP99: number;
  readonly meanLitSaturation: number;
}

function hashText(value: string): string {
  return createHash('sha256').update(normalizeSealedLine(value), 'utf8').digest('hex');
}

export async function enterCodexRoom(page: Page, options: { text?: boolean; clearProgress?: boolean } = {}): Promise<void> {
  if (options.clearProgress) {
    await page.goto('/?mode=text');
    await page.evaluate(() => localStorage.removeItem('unheld.v1'));
  }
  const query = options.text ? '?mode=text' : '';
  await page.goto(`/codex-room${query}`);
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'chamber');
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'codex-room');
  await expect(room(page)).toBeVisible();
  await expect(room(page)).toHaveAttribute('data-room-ready', 'true', { timeout: 60_000 });
  if (options.text) {
    await expect(room(page)).toHaveAttribute('data-mode', 'text');
    await expect(room(page).getByTestId('cr-diagram')).toBeVisible();
  } else {
    await expect(room(page)).toHaveAttribute('data-mode', 'visual');
    await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
    await expect(canvas(page)).toHaveAttribute('data-baked', 'codex-room');
    await waitForMotion(page);
  }
  await expectLeaveVisible(page);
}

export async function muteCodexRoom(page: Page): Promise<void> {
  const menu = await openMenu(page);
  const sound = menu.getByRole('button', { name: 'Sound', exact: true });
  if (await sound.getAttribute('aria-pressed') === 'true') await sound.click();
  await closeMenu(page);
  await expect(room(page)).toHaveAttribute('data-muted', 'true');
}

export async function expectLeaveVisible(page: Page): Promise<void> {
  await expect(control(page, 'leave')).toBeVisible();
}

export async function closeSheet(page: Page): Promise<void> {
  await control(page, 'close').click();
  await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
  await expectLeaveVisible(page);
}

export async function openArchive(page: Page): Promise<void> {
  await control(page, 'archive').click();
  await expect(room(page).getByTestId('cr-archive')).toBeVisible();
  await expectLeaveVisible(page);
}

export async function selectObject(page: Page, id: string): Promise<void> {
  const targetStation = OBJECT_STATION[id];
  if (!targetStation) throw new Error(`Unknown Codex Room object ${id}.`);
  if (targetStation !== 'all' && await room(page).getAttribute('data-station') !== targetStation) {
    await station(page, targetStation).click();
    await expect(room(page)).toHaveAttribute('data-station', targetStation);
    await waitForMotion(page);
  }
  await control(page, 'objects').click();
  await expect(room(page).getByTestId('cr-objects')).toBeVisible();
  await object(page, id).click();
  await expect(room(page)).toHaveAttribute('data-object', id);
  await expect(room(page).getByTestId('cr-sheet')).toHaveCount(0);
  await expectLeaveVisible(page);
  await waitForMotion(page);
}

export async function clickAction(page: Page, verb: string): Promise<void> {
  const targetObject = VERB_OBJECT[verb];
  if (!targetObject) throw new Error(`Unknown Codex Room command ${verb}.`);
  if (await room(page).getAttribute('data-object') !== targetObject) await selectObject(page, targetObject);
  if (await room(page).getByTestId('cr-objects').count() > 0) {
    await closeSheet(page);
    await waitForMotion(page);
  }
  await expect(action(page, verb)).toBeVisible();
  const previousFrame = await room(page).getAttribute('data-frame');
  await action(page, verb).click();
  if (previousFrame !== null) {
    await expect.poll(async () =>
      (await room(page).getAttribute('data-frame')) !== previousFrame
      || (await room(page).getAttribute('data-panel')) === 'reader',
    ).toBe(true);
  }
}

export async function waitForMotion(page: Page): Promise<void> {
  await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
  await expect(room(page)).not.toHaveAttribute('data-frame', /-motion$/);
  await expect(canvasHost(page)).toHaveAttribute('data-motion', 'false', { timeout: 15_000 });
}

export async function requireVisualHook(page: Page): Promise<CodexRoomVisualHook> {
  const hook = await page.evaluate(() => {
    const value = (window as Window & { __codexRoomVisual?: unknown }).__codexRoomVisual;
    if (value === undefined || value === null) {
      throw new Error('Authored Codex Room measurements require window.__codexRoomVisual.');
    }
    return value;
  }) as CodexRoomVisualHook;
  if (hook.version !== 1 || !Number.isFinite(hook.viewYawDegrees) || !hook.masks || !Array.isArray(hook.masks.offPool)) {
    throw new Error('window.__codexRoomVisual does not satisfy version 1 of the authored measurement contract.');
  }
  const names = hook.masks.offPool.map((mask) => mask.name);
  if (names.some((name) => typeof name !== 'string' || name.trim() === '') || new Set(names).size !== names.length) {
    throw new Error('Every authored off-pool mask needs a unique architectural surface name.');
  }
  for (const mask of hook.masks.offPool) validateRect(mask, `off-pool mask ${mask.name}`);
  if (hook.masks.floor) validateRect(hook.masks.floor, 'floor mask');
  return hook;
}

function validateRect(rect: NormalizedRect, label: string): void {
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (values.some((value) => !Number.isFinite(value)) || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
    || rect.x + rect.width > 1 || rect.y + rect.height > 1) {
    throw new Error(`${label} must be a positive rectangle normalized to the rendered canvas.`);
  }
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? Number.NaN;
}

const SURFACE_GRID = { columns: 96, rows: 64 } as const;

/** Surfaces come from what the camera sees first, so a floor hidden by the bench is not measured. */
function lumaSummary(png: Buffer, surfaces: readonly string[]): CodexRoomLumaSummary {
  const image = decodePng(png);
  const all: number[] = [];
  const lit: number[] = [];
  const litSaturation: number[] = [];
  const offPoolMasks: Record<string, number> = {};
  let offPoolPixels = 0;
  let floorPixels = 0;
  const floor: number[] = [];
  let offPoolDarkPixels = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [red, green, blue] = image.at(x, y);
      const value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      all.push(value);
      if (value >= 66.3) {
        lit.push(value);
        const high = Math.max(red, green, blue);
        const low = Math.min(red, green, blue);
        litSaturation.push(high === 0 ? 0 : 100 * (high - low) / high);
      }
      const surface = surfaces[Math.floor(y * SURFACE_GRID.rows / image.height) * SURFACE_GRID.columns + Math.floor(x * SURFACE_GRID.columns / image.width)] ?? '';
      if (surface === 'CR_Floor') {
        floor.push(value);
        floorPixels += 1;
      }
      if (surface !== '' && surface !== 'CR_Floor') {
        offPoolPixels += 1;
        offPoolMasks[surface] = (offPoolMasks[surface] ?? 0) + 1;
        if (value <= 8) offPoolDarkPixels += 1;
      }
    }
  }
  return {
    width: image.width,
    height: image.height,
    pixels: all.length,
    median: percentile(all, 0.5),
    p99: percentile(all, 0.99),
    floorPixels,
    floorMedian: floorPixels === 0 ? null : percentile(floor, 0.5),
    offPoolPixels,
    offPoolDarkPixels,
    offPoolDarkFraction: offPoolPixels === 0 ? Number.NaN : offPoolDarkPixels / offPoolPixels,
    offPoolMasks,
    litPixels: lit.length,
    litP99: percentile(lit, 0.99),
    meanLitSaturation: litSaturation.reduce((sum, value) => sum + value, 0) / litSaturation.length,
  };
}

export async function captureCodexFrame(page: Page, testInfo: TestInfo, name: string): Promise<CodexRoomLumaSummary> {
  await waitForMotion(page);
  const hook = await requireVisualHook(page);
  if (hook.masks.offPool.length === 0) throw new Error('Authored luma gates require named off-pool masks.');
  // The authored measures exclude the interface: only the rendered scene is captured.
  // The production CSP refuses injected styles, so visibility is set on the elements themselves.
  const showOnlyScene = (only: boolean) => canvas(page).evaluate((scene, hide) => {
    for (const element of document.querySelectorAll<HTMLElement>('body *')) element.style.visibility = hide ? (element === scene ? 'visible' : 'hidden') : '';
  }, only);
  await showOnlyScene(true);
  const png = await canvas(page).screenshot().finally(() => showOnlyScene(false));
  const surfaces = await page.evaluate(({ columns, rows }) => {
    const view = (window as Window & { __codexRoomVisual?: { visibleSurfaces(columns: number, rows: number): readonly string[] } }).__codexRoomVisual;
    if (!view) throw new Error('Codex Room visual hook is missing');
    return view.visibleSurfaces(columns, rows);
  }, SURFACE_GRID);
  const metrics = lumaSummary(png, surfaces);
  const device = await page.evaluate(() => ({
    viewport: { width: window.innerWidth, height: window.innerHeight },
    dpr: window.devicePixelRatio,
  }));
  await testInfo.attach(name, { body: png, contentType: 'image/png' });
  await testInfo.attach(`${name}-controls`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await testInfo.attach(`${name}-measurements`, {
    body: JSON.stringify({ project: testInfo.project.name, ...device, hook, ...metrics, surfaces: { ...SURFACE_GRID, names: surfaces } }, null, 2),
    contentType: 'application/json',
  });
  return metrics;
}

export function expectDarkRoomFrame(metrics: CodexRoomLumaSummary): void {
  expect(metrics.pixels).toBeGreaterThan(0);
  expect(metrics.median, 'whole-scene median Y prime').toBeLessThanOrEqual(15);
  // The floor is gated wherever it shows; the phone arrival looks over the bench and never sees it.
  if (metrics.floorPixels > 0) expect(metrics.floorMedian ?? Number.POSITIVE_INFINITY, 'visible floor median Y prime').toBeLessThanOrEqual(5);
  expect(metrics.offPoolPixels, 'named off-pool mask pixel count').toBeGreaterThan(0);
  expect(metrics.offPoolDarkFraction, 'named off-pool pixels at or below Y prime 8').toBeGreaterThanOrEqual(0.6);
  expect(metrics.litPixels, 'lit pixel sample').toBeGreaterThan(0);
  expect(metrics.litP99, 'lit pixel p99 Y prime').toBeGreaterThanOrEqual(150);
  expect(metrics.litP99).toBeLessThanOrEqual(200);
  expect(metrics.meanLitSaturation).toBeLessThanOrEqual(46);
}

export async function captureMotionSequence(
  page: Page,
  testInfo: TestInfo,
  name: string,
  durationMs: number,
  press: () => Promise<void>,
): Promise<void> {
  const capture = async (stage: string) => {
    await testInfo.attach(`${name}-${stage}`, { body: await canvas(page).screenshot(), contentType: 'image/png' });
  };
  await capture('start');
  await press();
  for (const fraction of [0.25, 0.5, 0.75] as const) {
    await page.waitForTimeout(Math.max(25, durationMs * 0.25));
    await capture(`${Math.round(fraction * 100)}pct`);
  }
  await waitForMotion(page);
  await capture('settled');
}

export async function expectAuthenticatedReader(page: Page, recordId: string): Promise<void> {
  const reader = room(page).getByTestId(`cr-reader-${recordId}`);
  await expect(reader).toBeVisible();
  await expect(reader).toHaveAttribute('aria-busy', 'false');
  const expected = RECORD_HASHES[recordId];
  if (!expected) throw new Error(`No private record hash fixture exists for ${recordId}.`);
  const title = await reader.getByRole('heading', { level: 3 }).innerText();
  expect(hashText(title)).toBe(expected.title);
  const label = await reader.locator(':scope > p.cr-fiction-label').innerText();
  expect(hashText(label)).toBe(expected.label);
  const paragraphs = await reader.locator('p').evaluateAll((nodes) => {
    const article = nodes[0]?.closest('article');
    return nodes.filter((node) => node.parentElement === article && !node.classList.contains('cr-fiction-label')).map((node) => node.textContent ?? '');
  });
  expect(paragraphs.map(hashText)).toEqual(expected.body);
}

export async function expectPrintedField(page: Page, physicalKey: string): Promise<void> {
  const expected = PRINT_HASHES[physicalKey];
  if (!expected) throw new Error(`No private print hash fixture exists for ${physicalKey}.`);
  const printed = await room(page).getByTestId(`cr-print-${physicalKey}`).innerText();
  expect(hashText(printed)).toBe(expected);
}

export async function tapHit(page: Page, part: string): Promise<void> {
  const target = hit(page, part);
  await expect(target).toBeVisible();
  await target.click();
}

export async function dragToYaw(page: Page, direction: 'left' | 'right'): Promise<number> {
  const bounds = await canvas(page).boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The Codex Room canvas has no visible bounds for gaze input.');
  const startX = direction === 'left' ? bounds.x + bounds.width - 2 : bounds.x + 2;
  const edgeX = direction === 'left' ? bounds.x + 2 : bounds.x + bounds.width - 2;
  const centerY = bounds.y + bounds.height / 2;
  await page.mouse.move(startX, centerY);
  await page.mouse.down();
  await page.mouse.move(edgeX, centerY, { steps: 24 });
  await page.mouse.up();
  await waitForMotion(page);
  return (await requireVisualHook(page)).viewYawDegrees;
}

export async function turnWithArrow(page: Page, key: 'ArrowLeft' | 'ArrowRight'): Promise<number> {
  const before = (await requireVisualHook(page)).viewYawDegrees;
  await canvas(page).click();
  await page.keyboard.press(key);
  await waitForMotion(page);
  return (await requireVisualHook(page)).viewYawDegrees - before;
}

export async function setDiagnosticCoverageMode(page: Page, mode: 'magenta' | 'missing-edge-return' | 'off'): Promise<void> {
  await page.evaluate((nextMode) => {
    const hook = (window as Window & {
      __codexRoomVisual?: { setDiagnosticCoverageMode?: (mode: string) => void };
    }).__codexRoomVisual;
    if (!hook || typeof hook.setDiagnosticCoverageMode !== 'function') {
      throw new Error('Authored Codex Room coverage checks require the development diagnostic hook.');
    }
    hook.setDiagnosticCoverageMode(nextMode);
  }, mode);
}

export async function clearDiagnosticCoverageMode(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hook = (window as Window & {
      __codexRoomVisual?: { setDiagnosticCoverageMode?: (mode: string) => void };
    }).__codexRoomVisual;
    hook?.setDiagnosticCoverageMode?.('off');
  });
}

export async function setDiagnosticYaw(page: Page, yawDegrees: number): Promise<void> {
  if (!Number.isFinite(yawDegrees) || yawDegrees < -90 || yawDegrees > 90) throw new Error('Diagnostic yaw must remain inside the authored station range.');
  await page.evaluate((targetYaw) => {
    const hook = (window as Window & {
      __codexRoomVisual?: { setDiagnosticYaw?: (yaw: number) => void };
    }).__codexRoomVisual;
    if (!hook || typeof hook.setDiagnosticYaw !== 'function') {
      const keys = hook ? Object.keys(hook).sort().join(',') : '(missing)';
      throw new Error(`Authored Codex Room yaw coverage requires the development diagnostic hook; available keys: ${keys}.`);
    }
    hook.setDiagnosticYaw(targetYaw);
  }, yawDegrees);
}

export async function readDiagnosticCoverage(page: Page): Promise<CodexRoomCoverageSample> {
  const sample = await page.evaluate(() => {
    const hook = (window as Window & {
      __codexRoomVisual?: { coverage?: CodexRoomCoverageSample };
    }).__codexRoomVisual;
    if (!hook?.coverage) throw new Error('Authored Codex Room coverage sample is missing.');
    return hook.coverage;
  });
  const counts = [sample.sampledPixels, sample.exposedPixels, sample.cornerRaySamples, sample.uncoveredCornerRays];
  if (!['index', 'binder', 'frame'].includes(sample.station)
    || !Number.isFinite(sample.yawDegrees)
    || counts.some((count) => !Number.isSafeInteger(count) || count < 0)) {
    throw new Error('The Codex Room coverage sample has invalid pixel counts or gaze.');
  }
  return sample;
}
