import { expect, test } from '@playwright/test';
import { accessible, noSideScroll } from './helpers';

for (const [area, url, heading] of [
  ['staff', '/', 'Sign in'],
  ['portal', '/c/no-such-clinic', 'Online booking'],
  ['platform', '/platform', 'Sign in'],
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

test('when the server cannot be reached, the page says so and opens on retry', async ({ page }) => {
  await page.route('**/api/v1/auth/staff/refresh', (r) => r.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toBeVisible();
  await accessible(page);
  await page.unroute('**/api/v1/auth/staff/refresh');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a demo account fills in the sign-in form', async ({ page }) => {
  for (const [url, label, email] of [['/login', 'Receptionist', 'reception@demo.test'], ['/platform/login', 'Super Admin', 'admin@demo.test']]) {
    await page.goto(url);
    await page.getByRole('button', { name: label }).click();
    await expect(page.getByLabel('Email')).toHaveValue(email);
    await expect(page.getByLabel('Password')).not.toHaveValue('');
  }
});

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
