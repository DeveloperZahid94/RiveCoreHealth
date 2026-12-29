import { expect, test } from '@playwright/test';
import { heading, manyPatients, modules, newClinic, noSideScroll, openClinicFor, sound } from './helpers';

test('a long list comes in pages, and Back returns to the page that was open', async ({ page }) => {
  test.setTimeout(90_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  await manyPatients(run, 60);
  const answers: number[] = [];
  page.on('response', async (r) => { if (r.url().endsWith('/patients/search')) answers.push((await r.json()).rows.length); });
  await page.goto('/patients');
  const pager = page.getByRole('group', { name: 'Pages' }), patient = (n: string) => page.getByRole('link', { name: new RegExp(`Listed ${n}`) });
  await expect(pager.getByRole('status')).toHaveText('1 to 25 of 60');
  await expect(patient('060')).toBeVisible();
  await expect(patient('035')).toHaveCount(0);
  await sound(page);

  // ---- The next page starts at its first row, below the header.
  await pager.getByRole('button', { name: 'Next' }).click();
  await expect(pager.getByRole('status')).toHaveText('26 to 50 of 60');
  const top = async () => ((await patient('035').boundingBox())?.y ?? 0) - ((await page.getByRole('banner').boundingBox())?.height ?? 0);
  await expect.poll(top).toBeGreaterThanOrEqual(0);
  await expect(patient('035')).toBeInViewport();
  await pager.getByRole('button', { name: 'Next' }).click();
  await expect(pager.getByRole('status')).toHaveText('51 to 60 of 60');
  await expect(pager.getByRole('button', { name: 'Next' })).toHaveAttribute('aria-disabled', 'true');

  await patient('005').click();
  await heading(page, 'Listed 005');
  await page.goBack();
  await expect(pager.getByRole('status')).toHaveText('51 to 60 of 60');

  // ---- A search looks through all pages, and starts at its own first one.
  await page.getByLabel('Name, phone, patient number or identity number').fill('Listed 04');
  await expect(patient('044')).toBeVisible();
  await expect(pager.getByRole('status')).toHaveCount(0);
  expect(Math.max(...answers)).toBe(25);
});

test('the menu closes to its icons, stays closed, and gives its room to the page', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium', 'The window is given each size here.');
  test.setTimeout(60_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  await modules(run, 'expenses', 'attendance', 'payroll');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const main = page.getByRole('main'), width = async () => (await main.boundingBox())?.width ?? 0, before = await width();
  await page.getByRole('button', { name: 'Close menu' }).focus();
  await page.keyboard.press('Enter');
  const button = page.getByRole('button', { name: 'Open menu' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  expect(await width()).toBeGreaterThan(before + 100);
  await sound(page);
  await page.reload();
  await expect(button).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Patients' }).click();
  await heading(page, 'Patients');

  // ---- On a tablet the whole menu opens over the page.
  await page.setViewportSize({ width: 820, height: 1100 });
  await button.click();
  await expect(page.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
  await sound(page);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();

  // ---- The page fills every window.
  for (const path of ['/patients', '/settings/clinic', '/inventory/items']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    for (const [width, height] of [[390, 844], [820, 1100], [1366, 768], [2560, 1300]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => { const box = await main.boundingBox(); return Math.round((box?.x ?? 0) + (box?.width ?? 0)); }, `${path} at ${width}`).toBe(width);
      await noSideScroll(page);
    }
  }
});
