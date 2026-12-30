import { expect, test } from '@playwright/test';
import { heading, joinAs, linkMailedTo, newClinic, openClinicFor, saved, sound } from './helpers';

test('the owner chooses which modules a person sees, and the server holds to it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const run = await newClinic(page);
  const links = await openClinicFor(run);

  // ---- A new person: the role ticks its modules; one is taken away and one is added.
  await page.goto('/settings/staff/new');
  await heading(page, 'Add person');
  const group = page.getByRole('group', { name: 'What this person can see and use' }), module = (name: string) => group.getByRole('checkbox', { name: new RegExp(`^${name}`) });
  await expect(group).toHaveCount(0);
  await page.getByLabel('Full name').fill('Rosa Second');
  await page.getByRole('textbox', { name: 'Email' }).fill(`rosa-${run}@example.test`);
  await page.getByRole('checkbox', { name: 'Receptionist' }).check();
  await expect(module('Billing')).toBeChecked();
  await expect(module('Prepare patients')).toBeChecked();
  await expect(module('Stock')).not.toBeChecked();
  await module('Billing').uncheck();
  await module('Stock').check();
  await expect(group.getByText('Taken away')).toBeVisible();
  // Appointments cannot work without patients: they go and come together.
  await module('Patients').uncheck();
  await expect(module('Appointments')).not.toBeChecked();
  await module('Appointments').check();
  await expect(module('Patients')).toBeChecked();
  await sound(page);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await heading(page, 'Rosa Second');
  await expect(module('Billing')).not.toBeChecked();
  await expect(module('Stock')).toBeChecked();
  await page.goto('/settings/staff');
  await expect(page.getByRole('row', { name: /Rosa Second/ })).toContainText('Without Billing');
  await expect(page.getByRole('row', { name: /Rosa Second/ })).toContainText('With Stock');
  await sound(page);

  // ---- The menu of the new person, and an address typed by hand.
  const token = (await linkMailedTo(`rosa-${run}@example.test`, 'You are invited')).split('#')[1];
  const rosa = await joinAs(browser, page, token);
  await rosa.goto('/inventory/stock');
  await heading(rosa, 'Stock');
  await rosa.goto('/billing');
  await heading(rosa, 'Today');
  await expect(rosa.locator('a[href="/billing"]')).toHaveCount(0);
  await expect(rosa.locator('a[href="/inventory"]').first()).toBeAttached();

  // ---- The other receptionist works while billing is taken away: the server refuses at once.
  const desk = await joinAs(browser, page, links.receptionist);
  await desk.goto('/billing/invoices');
  await heading(desk, 'Invoices');
  await page.getByRole('row', { name: new RegExp(`receptionist-${run}`) }).getByRole('link', { name: /^Open/ }).click();
  await module('Billing').uncheck();
  await page.getByRole('button', { name: 'Save access' }).click();
  await saved(page);
  const refused = desk.waitForResponse((r) => /\/invoices/.test(r.url()) && r.status() === 403);
  await desk.getByLabel('Invoice number, patient name or patient number').fill('INV');
  await refused;
  await group.getByRole('button', { name: 'As the roles say' }).click();
  await expect(module('Billing')).toBeChecked();
});
