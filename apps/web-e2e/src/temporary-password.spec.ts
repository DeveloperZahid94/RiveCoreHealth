import { expect, test } from '@playwright/test';
import { heading, newAdmin, newClinic, openPage, openFromMenu, openTab, PASSWORD, sound } from './helpers';

// Somebody without email at hand: the clinic hands over a password, and the person has to choose their own.
test('a person is added with a temporary password and chooses their own', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const run = await newClinic(page, 'starter'); // five people
  const email = `tom-${run}@example.test`;
  await openFromMenu(page, 'Settings');
  await openPage(page, 'Settings', 'Staff');
  await expect(page.getByText(/^1 of 5 places in your plan/)).toBeVisible();
  await page.getByRole('link', { name: 'Add person' }).click();
  await page.getByLabel('Full name').fill('Tom Temporary');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByLabel('Receptionist').check();
  await page.getByRole('radio', { name: 'Give a temporary password' }).check();
  await sound(page);
  await page.getByRole('button', { name: 'Add person' }).click();
  const dialog = page.getByRole('dialog', { name: 'Temporary password' });
  await expect(dialog.getByText(email).first()).toBeVisible();
  await sound(page);
  const password = await dialog.locator('code').innerText();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await heading(page, 'Tom Temporary');
  await expect(page.getByText(/^Works until/)).toBeVisible();
  await expect(page.getByText(password)).toHaveCount(0);

  const device = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize() });
  const tom = await device.newPage();
  const signIn = async (secret: string) => {
    await tom.getByLabel('Email').fill(email);
    await tom.getByRole('textbox', { name: 'Password' }).fill(secret);
    await tom.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await tom.goto('/login');
  await signIn(password);
  await heading(tom, 'Choose your own password');
  await sound(tom);
  // Leaving the page does not open the clinic.
  await tom.goto('/');
  await heading(tom, 'Sign in');
  await signIn(password);
  await tom.getByLabel('New password').fill(password);
  await tom.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(tom.getByText('Choose another one than the temporary password').first()).toBeVisible();
  await tom.getByLabel('New password').fill(PASSWORD);
  await tom.getByRole('button', { name: 'Save and sign in' }).click();
  await heading(tom, 'Today');

  // ---- Forgotten: a new one, which ends what is open.
  await page.reload();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Give a temporary password' }).click();
  await dialog.getByRole('button', { name: 'Make the password' }).click();
  await expect(dialog.locator('code')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(/^Works until/)).toBeVisible();
  await tom.reload();
  await heading(tom, 'Sign in');
  await device.close();

  // ---- The plan includes five people.
  for (const name of ['Ann', 'Ben', 'Cat']) {
    await openPage(page, 'Settings', 'Staff');
    await page.getByRole('link', { name: 'Add person' }).click();
    await page.getByLabel('Full name').fill(name);
    await page.getByRole('textbox', { name: 'Email' }).fill(`${name}-${run}@example.test`);
    await page.getByLabel('Receptionist').check();
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await heading(page, name);
  }
  await openPage(page, 'Settings', 'Staff');
  await expect(page.getByText('Your plan includes 5 people, and no place is free.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add person' })).toHaveCount(0);
  await sound(page);
  await page.goto('/settings/staff/new');
  await expect(page.getByRole('button', { name: 'Send invitation' })).toBeDisabled();

  // ---- Inactive for a while, or deleted for good: both free the place.
  await openPage(page, 'Settings', 'Staff');
  await page.getByRole('button', { name: 'Make Ann inactive?' }).click();
  await sound(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Make inactive' }).click();
  await expect(page.getByText(/^4 of 5 places in your plan/)).toBeVisible();
  await expect(page.getByText('Inactive', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Make Ann active?' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Make active' }).click();
  await expect(page.getByText(/^5 of 5 places in your plan/)).toBeVisible();
  await page.getByRole('link', { name: 'Open Ben' }).click();
  await heading(page, 'Ben');
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog', { name: 'Delete Ben?' }).getByRole('button', { name: 'Delete' }).click();
  await heading(page, 'Staff');
  await expect(page.getByText(/^4 of 5 places in your plan/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Ben' })).toHaveCount(0);
  await sound(page);

  // ---- Another currency.
  await openPage(page, 'Settings', 'Clinic');
  await openTab(page, 'Currency');
  await page.getByRole('combobox', { name: 'Currency' }).selectOption('INR');
  await expect(page.getByText('₹1,250.50')).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Change currency' }).click();
  await expect(page.getByRole('button', { name: 'Change currency' })).toBeDisabled();
  await openPage(page, 'Settings', 'Services');
  await page.getByRole('button', { name: 'Add service' }).click();
  await expect(page.getByLabel('Price (INR)')).toBeVisible();
  await sound(page);
});

// A new clinic whose owner gets the password by hand, not by email.
test('the Super Admin adds a clinic and hands its owner a temporary password', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page), { admin } = await newAdmin(browser, page, run), email = `hanna-${run}@example.test`;
  await admin.goto('/platform/clinics/new');
  await admin.getByLabel('Clinic name').fill(`Hand ${run}`);
  await admin.getByLabel('Web address').fill(`test-hand-${run}`);
  await admin.getByLabel('Dental').check();
  await admin.getByRole('combobox', { name: 'Plan' }).selectOption('clinic');
  await admin.getByLabel('Currency').selectOption('USD');
  await admin.getByLabel('Full name').fill('Hanna Hand');
  await admin.getByRole('textbox', { name: 'Email' }).fill(email);
  await admin.getByRole('radio', { name: 'Give a temporary password' }).check();
  await sound(admin);
  await admin.getByRole('button', { name: 'Add clinic', exact: true }).click();
  const dialog = admin.getByRole('dialog', { name: 'Temporary password' });
  await expect(dialog.getByText(email).first()).toBeVisible();
  await sound(admin);
  const lost = await dialog.locator('code').innerText();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await heading(admin, `Hand ${run}`);
  await expect(admin.getByText(/Works until/)).toBeVisible();
  await sound(admin);
  // ---- Lost: another one.
  await admin.getByRole('button', { name: 'Give a temporary password' }).click();
  await dialog.getByRole('button', { name: 'Make the password' }).click();
  await expect(dialog.locator('code')).toBeVisible();
  await expect(dialog.locator('code')).not.toHaveText(lost);
  const password = await dialog.locator('code').innerText();
  await dialog.getByRole('button', { name: 'Done' }).click();

  const hanna = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize() })).newPage();
  await hanna.goto('/login');
  await hanna.getByLabel('Email').fill(email);
  await hanna.getByRole('textbox', { name: 'Password' }).fill(password);
  await hanna.getByRole('button', { name: 'Sign in', exact: true }).click();
  await heading(hanna, 'Choose your own password');
  await hanna.getByLabel('New password').fill(PASSWORD);
  await hanna.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(hanna.getByRole('heading', { name: `Set up Hand ${run}` })).toBeVisible();
  // ---- The account is the owner's now: the console offers no password any more.
  await admin.reload();
  await expect(admin.getByText(email).first()).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Give a temporary password' })).toHaveCount(0);
});
