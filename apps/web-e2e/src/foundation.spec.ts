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

test('the sign-in page remembers the look of the clinic, until somebody says it is another one', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText('Your whole clinic, in one place.')).toBeVisible();
  // What the staff area keeps after a sign-in: nothing about a person.
  await page.evaluate(() => localStorage.setItem('rc-known-clinic', JSON.stringify({ name: 'Bright Teeth', theme: 'indigo', teeth: true })));
  await page.reload();
  await expect(page.getByText('Bright Teeth')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'indigo');
  await expect(page.locator('img[src$="scan.webp"]')).toBeVisible();
  await accessible(page);
  await noSideScroll(page);
  await page.goto('/platform/login'); // not a clinic's page
  await expect(page.getByText('Super Admin').first()).toBeVisible();
  await expect(page.getByText('Bright Teeth')).toHaveCount(0);
  await page.goto('/login');
  await page.getByRole('button', { name: 'Not your clinic?' }).click();
  await expect(page.getByText('Bright Teeth')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'indigo');
});

test('a password can be looked at while typing', async ({ page }) => {
  await page.goto('/login');
  const password = page.getByLabel('Password');
  await password.fill('four words');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
});

test('an unknown address says so', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('every component passes contrast and accessibility in all themes and modes', async ({ page }) => {
  test.slow();
  await page.goto('/gallery');
  await page.getByRole('button', { name: 'Error message' }).click();
  await noSideScroll(page);
  for (const mode of ['light', 'dark']) {
    for (const theme of ['teal', 'indigo', 'forest']) {
      await page.getByRole('button', { name: theme }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('html')).toHaveCSS('color-scheme', mode);
      await accessible(page);
    }
    await page.getByRole('button', { name: mode === 'light' ? 'Dark colours' : 'Light colours' }).first().click();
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
