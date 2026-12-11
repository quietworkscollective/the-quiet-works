import { expect, test, type Locator, type Page } from '@playwright/test';

const room = (page: Page) => page.locator('.annex-codex-room');
const caption = (page: Page) => room(page).getByRole('status').first();

async function enterRoom(page: Page, text = false): Promise<void> {
  await page.goto(text ? '/outline-room?mode=text' : '/outline-room');
  await expect(room(page)).toBeVisible();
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
  await solve(page);
  await expect(room(page).getByRole('region', { name: 'Result' })).toContainText('A holds a wooden boat. B holds a blue bowl in cotton.');
  await expect(room(page).getByLabel('Inner rail', { exact: true })).toBeVisible();
  await expect(room(page).getByText('Trial record in the service drawer.')).toBeVisible();
  const heights = await room(page).locator('button:visible').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.every((height) => height >= 48)).toBe(true);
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
  await room(page).getByRole('button', { name: 'Tin A', exact: true }).click();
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
