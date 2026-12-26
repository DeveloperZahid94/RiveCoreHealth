import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import { expect, type Page, test } from '@playwright/test';
import { addTestClinic } from '../../../tools/db/test-data.mjs';
import { linkMailedTo, openFromMenu, PASSWORD, sound } from './helpers';

const env = join(workspaceRoot, '.env');
if (existsSync(env)) process.loadEnvFile(env);

const newClinic = async (page: Page) => {
  const run = randomUUID().slice(0, 8);
  const token = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run });
  await page.goto(`/set-password#${token}`);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: `Set up Test ${run}` })).toBeVisible();
  return run;
};
const heading = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const saved = async (page: Page) => {
  await expect(page.getByText('Saved', { exact: true }).last()).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).last().click();
};
const step = (page: Page, name: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name }) });

// The exit of Phase 2: from invitation to a working clinic, following only what the screen says.
test('a new owner sets up the clinic with the checklist', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);
  await expect(page.getByText('0 of 6 done.')).toBeVisible();
  await sound(page);

  // ---- Contact details. A form with changes is not left by accident.
  await page.getByRole('link', { name: 'Add your contact details' }).click();
  await heading(page, 'Clinic');
  await page.getByLabel('Phone').fill('+1 555 0100');
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('link', { name: 'Branches' }).click();
  await heading(page, 'Clinic');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await saved(page);
  await sound(page);

  // ---- Opening hours: a lunch break on Monday, then the same until Friday; a room.
  await openFromMenu(page, 'Today');
  await expect(step(page, 'Add your contact details')).toContainText('Done');
  await page.getByRole('link', { name: 'Set the opening hours' }).click();
  await page.getByRole('link', { name: 'Open Main' }).click();
  await page.getByRole('button', { name: 'Add hours on Monday' }).click();
  await page.getByLabel('Monday, to').fill('08:00');
  await page.getByLabel('Monday, to').blur();
  await page.getByRole('button', { name: 'Save hours and holidays' }).click();
  await expect(page.getByText('The end must be after the start.')).toBeVisible();
  await page.getByLabel('Monday, to').fill('13:00');
  await page.getByLabel('Monday, to').blur();
  await page.getByRole('button', { name: 'Add hours on Monday' }).click();
  for (const [day, before] of [['Tuesday', 'Monday'], ['Wednesday', 'Tuesday'], ['Thursday', 'Wednesday'], ['Friday', 'Thursday']]) {
    await page.getByRole('button', { name: `${day}: same as ${before}` }).click();
  }
  await page.getByRole('button', { name: 'Add holiday' }).click();
  await page.getByLabel('Date').fill('2027-12-25');
  await page.getByLabel('Name of the holiday').fill('Christmas Day');
  await page.getByRole('button', { name: 'Save hours and holidays' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Add room or chair' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Chair 1');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /Chair 1/ })).toContainText('Dental chair');
  await sound(page);

  // ---- The owner treats patients too.
  await openFromMenu(page, 'Today');
  await page.getByRole('link', { name: 'Choose who sees patients' }).click();
  await sound(page);
  await page.getByRole('link', { name: 'Open Olive Owner' }).click();
  await page.getByLabel('Doctor / Dentist').check();
  await page.getByRole('button', { name: 'Save access' }).click();
  await saved(page);
  await page.getByLabel('This person sees patients').check();
  await page.getByLabel('Title').fill('Dr');
  await page.getByLabel('General dentistry').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(page);
  await page.getByLabel('Own price for Crown').fill('950');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(page);
  await sound(page);

  // ---- Working hours from the opening hours, and a holiday.
  await page.getByRole('link', { name: 'Set working hours' }).click();
  await heading(page, 'Working hours');
  await page.getByRole('button', { name: 'Use the opening hours' }).click();
  await page.getByRole('combobox', { name: 'Monday, room' }).first().selectOption('Chair 1');
  await page.getByRole('button', { name: 'Save week' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Add leave or extra session' }).click();
  await dialog.getByLabel('First day').fill('2030-07-01');
  await dialog.getByLabel('Last day').fill('2030-06-01');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('The last day is before the first')).toBeVisible();
  await sound(page);
  await dialog.getByLabel('Last day').fill('2030-07-14');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /1 Jul 2030 – 14 Jul 2030/ })).toContainText('Every branch');
  await page.reload();
  await expect(page.getByLabel('Friday, to').last()).toHaveValue('18:00');
  await sound(page);

  // ---- Prices.
  await openFromMenu(page, 'Today');
  await page.getByRole('link', { name: 'Enter your prices' }).click();
  await page.getByRole('button', { name: 'Enter prices' }).click();
  await page.getByLabel('Price of Filling').fill('eighty');
  await page.getByRole('button', { name: 'Save prices' }).click();
  await expect(page.getByText('Enter amounts like 25 or 25.50.')).toBeVisible();
  await page.getByLabel('Price of Filling').fill('80.5');
  await page.getByLabel('Price of Crown').fill('900');
  await sound(page);
  await page.getByRole('button', { name: 'Save prices' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /^Filling/ })).toContainText('$80.50');
  await page.getByRole('button', { name: 'Add service' }).click();
  await dialog.getByLabel('Service').fill('Whitening');
  await dialog.getByLabel('Group').fill('Cosmetic');
  await sound(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /^Whitening/ })).toBeVisible();

  // ---- Taxes and numbers.
  await page.getByRole('link', { name: 'Billing and numbers' }).click();
  await page.getByRole('button', { name: 'Add tax' }).click();
  await dialog.getByLabel('Name').fill('VAT');
  await dialog.getByLabel('Rate (%)').fill('5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Edit Invoices' }).click();
  await dialog.getByLabel('Next number').fill('1200');
  await expect(dialog.getByText('INV-01200')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await sound(page);

  // ---- A colleague gets in, and sees no settings.
  await openFromMenu(page, 'Today');
  await page.getByRole('link', { name: 'Invite your team' }).click();
  await page.getByLabel('Full name').fill('Rosa Reception');
  await page.getByLabel('Email').fill(`rosa-${run}@example.test`);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText('Choose at least one role.')).toBeVisible();
  await sound(page);
  await page.getByLabel('Receptionist').check();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to rosa-${run}@example.test`)).toBeVisible();
  await heading(page, 'Rosa Reception');
  const device = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const rosa = await device.newPage();
  await rosa.goto(await linkMailedTo(`rosa-${run}@example.test`, 'You are invited'));
  await rosa.getByLabel('New password').fill(PASSWORD);
  await rosa.getByRole('button', { name: 'Save and sign in' }).click();
  await heading(rosa, 'Today');
  await rosa.goto('/settings/staff');
  await heading(rosa, 'Today');
  await expect(rosa.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await device.close();

  // ---- Done.
  await openFromMenu(page, 'Today');
  await expect(page.getByText('6 of 6 done.')).toBeVisible();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByRole('heading', { name: 'No appointments yet' })).toBeVisible();
  await sound(page);
});

test('an unattended computer asks, and then signs out', async ({ page }) => {
  await page.clock.install();
  await newClinic(page);
  await page.clock.fastForward('29:20');
  const question = page.getByRole('dialog', { name: 'Are you still there?' });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(question).toBeHidden();
  await page.clock.fastForward('28:30');
  await expect(question).toBeHidden();
  await page.clock.fastForward('02:00');
  await expect(page.getByText('Your session has ended.')).toBeVisible();
  // The browser was only left alone: the session itself is gone as well.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
