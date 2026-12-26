import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
};
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

for (const [area, url, heading] of [
  ['staff', '/', 'Today'],
  ['portal', '/c/demo', 'Online booking'],
  ['platform', '/platform', 'Overview'],
]) {
  test(`the ${area} area loads on its own, is accessible and fits the screen`, async ({ page }) => {
    const scripts: string[] = [];
    page.on('request', (r) => scripts.push(new URL(r.url()).pathname));
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // Bundles are named after their routes file in development.
    const loaded = ['staff', 'portal', 'platform'].filter((a) => scripts.some((s) => s.includes(`${a}-routes`) || s.includes(`${a}.routes`)));
    expect(loaded).toEqual([area]);
    await accessible(page);
    await noSideScroll(page);
  });
}

test('an unknown address says so', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('every component passes contrast and accessibility in all themes and modes', async ({ page }) => {
  await page.goto('/gallery');
  await page.getByRole('button', { name: 'Error message' }).click();
  await noSideScroll(page);
  for (const mode of ['light', 'dark']) {
    for (const theme of ['teal', 'indigo', 'forest']) {
      await page.getByRole('button', { name: theme }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
      await accessible(page);
    }
    await page.getByRole('button', { name: 'Dark mode' }).click();
  }
});

test('the dialog keeps focus, closes with Escape and returns focus', async ({ page }) => {
  await page.goto('/gallery');
  const opener = page.getByRole('button', { name: 'Open dialog' });
  await opener.press('Enter'); // by keyboard: Safari does not focus a button that is clicked
  await expect(page.getByRole('dialog', { name: 'Sign this visit?' })).toBeVisible();
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Dialog result: dismissed')).toBeVisible();
  await expect(opener).toBeFocused();
});
