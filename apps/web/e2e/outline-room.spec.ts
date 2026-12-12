import { expect, test, type Locator, type Page } from '@playwright/test';
import { roomReady } from './helpers.ts';

const room = (page: Page) => page.locator('.annex-codex-room');
const caption = (page: Page) => room(page).getByRole('status').first();

async function enterRoom(page: Page, text = false): Promise<void> {
  await page.goto(text ? '/outline-room?mode=text' : '/outline-room');
  await expect(room(page)).toBeVisible();
  // The page scrolls to the room after it mounts. Under load that lands late; a click before it
  // auto-scrolls the page and leaves the room off the top of the viewport.
  if (!text) await expect.poll(async () => Math.round((await room(page).boundingBox())?.y ?? Number.NaN)).toBe(0);
}

async function solve(page: Page): Promise<void> {
  await room(page).getByRole('button', { name: 'Trace tin A', exact: true }).click();
  await room(page).getByRole('button', { name: 'Trace tin B', exact: true }).click();
  await room(page).getByRole('button', { name: 'Open lids', exact: true }).click();
  await expect(caption(page)).toHaveText('Matching outlines. Different contents.');
}

async function openRecord(page: Page, id: string): Promise<void> {
  await room(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await room(page).locator(`#annex-control-open-found-${id}`).click();
  await expect(room(page).getByRole('article')).toBeVisible();
}

async function prepareReader(page: Page, kind: 'matching' | 'trial' | 'shoe' | 'boat'): Promise<void> {
  await enterRoom(page, true);
  if (kind === 'matching') {
    await solve(page);
    await openRecord(page, 'matching-outlines');
    return;
  }
  if (kind === 'trial') {
    await room(page).getByRole('button', { name: 'Service drawer', exact: true }).click();
    await room(page).getByRole('button', { name: 'Open service drawer', exact: true }).click();
    await room(page).getByRole('button', { name: 'Read trial record', exact: true }).click();
    await expect(room(page).getByRole('article')).toBeVisible();
    return;
  }
  if (kind === 'shoe') {
    await room(page).getByRole('button', { name: 'Service drawer', exact: true }).click();
    await room(page).getByRole('button', { name: 'Open service drawer', exact: true }).click();
    await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
    await room(page).locator('#annex-object-list-guide-shoe').click();
    await room(page).getByRole('button', { name: 'Park the pencil', exact: true }).click();
    await room(page).getByRole('button', { name: 'Trace the shoe', exact: true }).click();
    await room(page).getByRole('button', { name: 'Read shoe note', exact: true }).click();
    await expect(room(page).getByRole('article')).toBeVisible();
    return;
  }
  await solve(page);
  await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
  await room(page).locator('#annex-object-list-wooden-boat').click();
  await room(page).getByRole('button', { name: 'Lift boat', exact: true }).click();
  await room(page).getByRole('button', { name: 'Inspect underside', exact: true }).click();
  await room(page).getByRole('button', { name: 'Read boat note', exact: true }).click();
  await expect(room(page).getByRole('article')).toBeVisible();
}

async function leaveThrough(page: Page, target: Locator, side: 'left' | 'right'): Promise<void> {
  const bounds = await target.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The in-room leave button is not visible.');
  await target.click({
    position: {
      x: side === 'left' ? 24 : bounds.width - 24,
      y: bounds.height / 2,
    },
  });
  await expect(room(page)).toHaveCount(0);
}

test('muted 390 by 844 solve keeps the full result and drawer cue readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterRoom(page);
  await page.getByRole('region', { name: 'The game window' }).getByRole('button', { name: 'Menu', exact: true }).click();
  const settings = page.getByRole('group', { name: 'Settings' });
  const sound = settings.getByRole('button', { name: 'Sound', exact: true });
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Close the menu' }).click();
  await expect(room(page)).toHaveAttribute('data-muted', 'true');
  // The closing menu leaves the game layer over the tray for a frame; a click retried through it
  // scrolls the page. Wait until a tap at the first verb's centre reaches it.
  const first = room(page).getByRole('button', { name: 'Trace tin A', exact: true });
  await expect.poll(() => first.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await solve(page);
  await expect(room(page).getByRole('region', { name: 'Result' })).toContainText('A holds a wooden boat. B holds a blue bowl in cotton.');
  await expect(room(page).getByLabel('Inner rail', { exact: true })).toBeVisible();
  await expect(room(page).getByText('Trial record in the service drawer.')).toBeVisible();
  for (const target of [
    room(page).getByRole('region', { name: 'Result' }),
    room(page).getByLabel('Inner rail', { exact: true }),
    room(page).getByText('Trial record in the service drawer.'),
    room(page).locator('#annex-control-leave'),
  ]) {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    if (!box) throw new Error('A solve region has no layout.');
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
  const heights = await room(page).locator('button:visible').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.every((height) => height >= 48)).toBe(true);
});

/** Whether the element's centre is on screen and the element itself is what a tap there reaches. */
async function reachable(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (hit === element || element.contains(hit));
  });
}

test('the production policy lets the room model decode its own textures', async ({ page }) => {
  // The site's policy is connect-src 'none'. A model whose embedded maps are fetched through a
  // blob: URL loses them all and renders its oak, plaster and terrazzo as bare white.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { tqwPolicyViolations: string[] }).tqwPolicyViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await enterRoom(page);
  await roomReady(page);
  await expect(room(page)).toHaveAttribute('data-mode', 'visual');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { tqwPolicyViolations: string[] }).tqwPolicyViolations)).toEqual([]);
});

for (const height of [844, 640]) {
  test(`390 by ${height} puts the scene first with one compact tray`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height });
    await enterRoom(page);
    await roomReady(page);
    await expect(room(page)).toHaveAttribute('data-mode', 'visual');

    // The scene takes most of the room, and nothing scrolls or falls off the screen.
    const scene = await room(page).getByRole('region', { name: 'Bench view' }).boundingBox();
    const bounds = await room(page).boundingBox();
    expect(scene).not.toBeNull();
    expect(bounds).not.toBeNull();
    if (!scene || !bounds) throw new Error('The room has no layout.');
    expect(scene.height).toBeGreaterThanOrEqual((height - 56) * 0.6);
    expect(scene.width).toBe(390);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
    expect(await room(page).evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);

    // Leave, the three small tools, the selected fitting's verbs and the stations are all in reach.
    for (const name of ['Leave', 'Objects', 'Hint', 'Archive', 'Trace tin A', 'Inspect rims', 'Pantograph', 'Specimen hood', 'Service drawer']) {
      expect(await reachable(room(page).getByRole('button', { name, exact: true })), name).toBe(true);
    }
    await expect(room(page).getByText('Machine-made · Codex / OpenAI.', { exact: true }).last()).toBeVisible();

    // Fittings are named once: no second selector row, and the keyboard's chips stay out of sight
    // until they hold focus.
    await expect(room(page).getByRole('navigation', { name: 'Fixed selectors' })).toHaveCount(0);
    const chip = room(page).locator('#annex-object-tin-b');
    expect(await reachable(chip)).toBe(false);
    await chip.focus();
    expect(await reachable(chip)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(room(page)).toHaveAttribute('data-selected-object', 'tin-b');
    await expect(room(page).getByRole('region', { name: 'Actions for Tin B' })).toBeVisible();

    // An open list rises over the scene and leaves the way out and the stations in reach.
    await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
    await expect(room(page).getByRole('region', { name: 'Objects' })).toBeVisible();
    expect(await reachable(room(page).locator('#annex-control-leave'))).toBe(true);
    expect(await reachable(room(page).getByRole('button', { name: 'Service drawer', exact: true }))).toBe(true);
    expect(await reachable(room(page).locator('#annex-control-objects-close'))).toBe(true);
  });
}

test('1440 by 900 gives the scene the window beside one rail', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enterRoom(page);
  await roomReady(page);
  await expect(room(page)).toHaveAttribute('data-mode', 'visual');
  const scene = await room(page).getByRole('region', { name: 'Bench view' }).boundingBox();
  if (!scene) throw new Error('The room has no layout.');
  expect(scene.width).toBeGreaterThanOrEqual(1000);
  expect(scene.height).toBeGreaterThanOrEqual(840);
  for (const name of ['Leave', 'Objects', 'Hint', 'Archive', 'Trace tin A', 'Inspect rims', 'Specimen hood']) {
    expect(await reachable(room(page).getByRole('button', { name, exact: true })), name).toBe(true);
  }
  await expect(room(page).getByRole('navigation', { name: 'Fixed selectors' })).toHaveCount(0);
  const chip = room(page).locator('#annex-object-tin-b');
  expect(await reachable(chip)).toBe(false);
  await chip.focus();
  expect(await reachable(chip)).toBe(true);
  // The machine-made credit is text at the foot of the rail, not a badge over the scene.
  const credit = await room(page).getByText('Machine-made · Codex / OpenAI.', { exact: true }).last().boundingBox();
  if (!credit) throw new Error('The credit has no layout.');
  expect(credit.x).toBeGreaterThanOrEqual(scene.x + scene.width);
});

test('390 by 844 after the solve keeps the captions to the scene foot', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterRoom(page);
  await roomReady(page);
  await expect(room(page)).toHaveAttribute('data-mode', 'visual');
  await solve(page);
  const scene = await room(page).getByRole('region', { name: 'Bench view' }).boundingBox();
  const captions = await room(page).getByRole('region', { name: 'Action and result' }).boundingBox();
  const tray = await room(page).locator('.annex-codex-actions').boundingBox();
  if (!scene || !captions || !tray) throw new Error('The room has no layout.');
  // The captions take about a quarter of the band; with the tray, the upper half stays clear for the tins.
  expect(captions.height).toBeLessThanOrEqual(scene.height * 0.27);
  expect(captions.y).toBeGreaterThanOrEqual(scene.y + scene.height * 0.5);
  // Everything the stack holds is still there to read, by scrolling it.
  await expect(room(page).getByRole('region', { name: 'Action and result' })).toContainText('A holds a wooden boat. B holds a blue bowl in cotton.');
  await expect(room(page).getByRole('region', { name: 'Action and result' })).toContainText('Trial record in the service drawer.');
  expect(await room(page).locator('.annex-codex-feedback').evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto');
});

test('390 by 844 keeps all four boat verbs in the primary strip', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterRoom(page, true);
  await solve(page);
  await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
  await room(page).locator('#annex-object-list-wooden-boat').click();
  await room(page).getByRole('button', { name: 'Lift boat', exact: true }).click();
  await room(page).getByRole('button', { name: 'Inspect underside', exact: true }).click();

  const strip = room(page).locator('.annex-codex-action-grid');
  await expect(strip.locator('[data-control-id]')).toHaveCount(4);
  for (const label of ['Replace boat', 'Inspect underside', 'Raise mast', 'Read boat note']) {
    await expect(strip.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await expect(room(page).getByRole('button', { name: 'More actions', exact: true })).toHaveCount(0);
});

test('desktop actions, phone overflow, focus return and close-up Escape work', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enterRoom(page, true);
  await solve(page);
  await room(page).getByRole('navigation', { name: 'Objects in view' }).getByRole('button', { name: /^Tin A\./ }).click();
  await expect(room(page).locator('#annex-control-desktop-inspect-rims')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await room(page).getByRole('button', { name: 'More actions', exact: true }).click();
  await expect(room(page).getByRole('region', { name: 'More actions' })).toBeVisible();
  await room(page).locator('#annex-control-overflow-close').click();
  await expect(page.locator('#annex-control-more-actions')).toBeFocused();
  await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
  await room(page).locator('#annex-object-list-wooden-boat').click();
  await expect(room(page).locator('#annex-control-back-to-station')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(room(page).locator('#annex-control-back-to-station')).toHaveCount(0);
  await room(page).getByRole('button', { name: 'Objects', exact: true }).click();
  await expect(room(page).getByRole('region', { name: 'Objects' }).getByRole('heading', { name: 'Pantograph' })).toBeVisible();
  await expect(room(page).getByRole('region', { name: 'Objects' }).getByRole('heading', { name: 'Specimen hood' })).toBeVisible();
  await expect(room(page).getByRole('region', { name: 'Objects' }).getByRole('heading', { name: 'Service drawer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#annex-control-objects')).toBeFocused();
});

test('keyboard input, reduced motion and text mode use the same chain', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterRoom(page, true);
  await expect(room(page)).toHaveAttribute('data-mode', 'text');
  await expect(room(page)).toHaveAttribute('data-reduced-motion', 'true');
  await room(page).getByRole('button', { name: 'Trace tin A', exact: true }).press('Enter');
  await room(page).getByRole('button', { name: 'Trace tin B', exact: true }).press('Enter');
  await room(page).getByRole('button', { name: 'Open lids', exact: true }).press('Enter');
  await expect(caption(page)).toHaveText('Matching outlines. Different contents.');
  await expect(room(page).getByRole('region', { name: 'Workshop catalogue' })).toBeVisible();
  await expect(room(page).getByRole('button', { name: 'Leave' })).toBeVisible();
});

for (const kind of ['matching', 'trial', 'shoe', 'boat'] as const) {
  test(`left exit region leaves the ${kind} reader`, async ({ page }) => {
    await prepareReader(page, kind);
    const leave = room(page).locator('#annex-control-leave');
    await expect(leave).toHaveCount(1);
    await leaveThrough(page, leave, 'left');
  });

  test(`right exit region leaves the ${kind} reader`, async ({ page }) => {
    await prepareReader(page, kind);
    const leave = room(page).locator('#annex-control-leave');
    await expect(leave).toHaveCount(1);
    await leaveThrough(page, leave, 'right');
  });
}
