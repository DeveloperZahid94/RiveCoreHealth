import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { heading, newAdmin, newClinic, openClinicFor, openFromMenu, openPage, openTab, pageIsMarked, PASSWORD, saved, sound, visitToBill } from './helpers';

test.use({ actionTimeout: 15_000 });
// Phase 10: who may look in, what a clinic can take along, what the console does.
test('an owner lets support look in, sees it in the log, and ends it', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  await visitToBill(run, 'Ada Stone');
  const { admin } = await newAdmin(browser, page, run);

  // ---- The console: the clinic, a payment, a request.
  await openFromMenu(admin, 'Clinics');
  await admin.getByLabel('Search by name').fill(`Test ${run}`);
  await admin.getByRole('link', { name: `Test ${run}` }).click();
  await heading(admin, `Test ${run}`);
  await openTab(admin, 'Plan and payments');
  await admin.getByRole('button', { name: 'Record a payment' }).click();
  const pay = admin.getByRole('dialog', { name: 'Record a payment' });
  await pay.getByLabel('Amount').fill('49.00');
  await sound(admin);
  await pay.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText(/^Paid until \d/)).toBeVisible();
  await expect(admin.getByRole('cell', { name: '49.00 USD' })).toBeVisible();
  await sound(admin);
  await openTab(admin, 'Support access');
  await admin.getByRole('button', { name: 'Ask to look in' }).click();
  const ask = admin.getByRole('dialog', { name: 'Ask to look in' });
  await ask.getByLabel('Reason').fill('To find why the reminder was not sent');
  await ask.getByLabel('What').selectOption({ label: 'Also patients and their records' });
  await ask.getByRole('button', { name: 'Send the request' }).click();
  await expect(admin.getByText('Waits for an answer')).toBeVisible();
  await sound(admin);

  // ---- The owner answers.
  await page.goto('/');
  await expect(page.getByText('Rita Root from RiveCoreHealth asks to look into your clinic.')).toBeVisible();
  await page.getByRole('link', { name: 'Answer' }).click();
  await heading(page, 'Support access');
  await expect(page.getByText('To find why the reminder was not sent')).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText('Can look in now')).toBeVisible();

  // ---- The guest looks, and can change nothing.
  await admin.reload();
  const [guest] = await Promise.all([admin.waitForEvent('popup'), admin.getByRole('button', { name: 'Look in', exact: true }).click()]);
  await heading(guest, 'Today');
  await expect(guest.getByText(`You are looking at Test ${run} as a guest`)).toBeVisible();
  expect(guest.url()).not.toContain('#');
  await sound(guest);
  await guest.goto('/patients');
  await guest.getByLabel('Name, phone, patient number').fill('Ada');
  await guest.getByRole('link', { name: /Ada Stone/ }).click();
  await heading(guest, 'Ada Stone');

  // ---- The owner ends it, and reads what happened.
  await page.getByRole('button', { name: 'End it now' }).click();
  await expect(page.getByText('Over', { exact: true })).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/settings/activity');
  await heading(page, 'Activity');
  await pageIsMarked(page, 'Settings', 'Activity');
  await page.getByLabel('About').selectOption({ label: 'Account, support and copies' });
  for (const what of ['Support asked to look in', 'Support access given', 'Support looked in', 'Support access ended', 'Subscription payment recorded']) await expect(page.getByRole('cell', { name: what })).toBeVisible();
  await sound(page);
  await page.getByLabel('Show', { exact: true }).selectOption('records');
  await expect(page.getByRole('row', { name: /Rita Root \(RiveCoreHealth\).*Ada Stone/ }).first()).toBeVisible();
  await sound(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as CSV' }).click()]);
  expect(await readFile(await file.path(), 'utf8')).toContain('Ada Stone');
});

test('an owner takes a copy, reads the new reports and the news', async ({ page }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page, 'multi_branch');
  await openClinicFor(run);
  await visitToBill(run, 'Ada Stone');

  await page.goto('/settings/copies');
  await heading(page, 'Copy of your data');
  await page.getByRole('button', { name: 'Make a copy of everything' }).click();
  const make = page.getByRole('dialog', { name: 'Make the copy' });
  await make.getByLabel('Your password').fill('not my password');
  await make.getByRole('button', { name: 'Make the copy' }).click();
  await expect(make.getByRole('alert').first()).toBeVisible();
  await sound(page);
  await make.getByLabel('Your password').fill(PASSWORD);
  await make.getByRole('button', { name: 'Make the copy' }).click();
  await saved(page);
  // The worker takes one copy at a time, every 15 seconds.
  await expect(page.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  await sound(page);
  await page.getByRole('button', { name: 'Download' }).click();
  const take = page.getByRole('dialog', { name: 'Download' });
  await take.getByLabel('Your password').fill(PASSWORD);
  const [zip] = await Promise.all([page.waitForEvent('download'), take.getByRole('button', { name: 'Download' }).click()]);
  expect(zip.suggestedFilename()).toMatch(new RegExp(`^test-${run}-.*\\.zip$`));
  expect((await readFile(await zip.path())).subarray(0, 2).toString()).toBe('PK');

  // ---- Reports.
  await openFromMenu(page, 'Reports');
  for (const [link, title] of [['Appointments', 'Appointments'], ['Patients', 'Patients'], ['Trends', 'Trends'], ['Branches', 'Branches']]) {
    await openPage(page, 'Reports', link);
    await heading(page, title);
    await expect(page.getByRole('table').first()).toBeVisible();
    await sound(page);
  }
  await expect(page.getByRole('row', { name: /^Main/ })).toBeVisible();

  // ---- News: shown on every page until dismissed. Given to this browser only; real news would reach every clinic here.
  await page.route('**/api/v1/staff/news', (r) => r.fulfill({ json: [{ id: randomUUID(), title: 'Maintenance on Sunday', body: 'From 02:00 to 03:00.', important: true, version: 1 }] }));
  await page.goto('/patients');
  await expect(page.getByText('Maintenance on Sunday')).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Dismiss: Maintenance on Sunday' }).click();
  await expect(page.getByText('Maintenance on Sunday')).toBeHidden();
});

test('the console looks after the platform, and a clinic is deleted only with a checked backup', async ({ page, browser }) => {
  test.setTimeout(200_000);
  const run = await newClinic(page);
  const { admin, nextCode } = await newAdmin(browser, page, run);

  // ---- Pages about all clinics.
  await openFromMenu(admin, 'Clinics');
  await admin.getByRole('link', { name: 'Usage' }).click();
  await heading(admin, 'Usage');
  await expect(admin.getByRole('row', { name: new RegExp(`Test ${run}`) })).toBeVisible();
  await sound(admin);
  await openFromMenu(admin, 'Catalogue');
  await heading(admin, 'Kinds of clinic');
  await admin.getByRole('button', { name: 'Edit Dental' }).click();
  await expect(admin.getByLabel('Services')).toHaveValue(/;.*; \d+/);
  await sound(admin);
  await admin.getByRole('button', { name: 'Cancel' }).click();
  await admin.getByRole('link', { name: 'Medicines' }).click();
  await heading(admin, 'Medicines');
  await admin.getByLabel('Search by name').fill('amoxi');
  await expect(admin.getByRole('row', { name: /amoxicillin/i }).first()).toBeVisible();
  await sound(admin);
  await openFromMenu(admin, 'News');
  await heading(admin, 'News');
  await admin.getByRole('button', { name: 'New message' }).click();
  const news = admin.getByRole('dialog', { name: 'New message' });
  await news.getByLabel('Heading').fill(`test-${run}`);
  await news.getByLabel('Text').fill('Nobody sees this one.');
  await news.getByLabel('Shown from').fill('2090-01-01T08:00');
  await news.getByLabel('Until').fill('2090-01-02T08:00');
  await news.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByRole('heading', { name: `test-${run}` })).toBeVisible();
  await sound(admin);
  await openFromMenu(admin, 'Operations');
  await heading(admin, 'Operations');
  await openTab(admin, 'Database versions');
  await expect(admin.getByRole('row', { name: /V012/ }).or(admin.getByRole('row', { name: /^0*12 / }))).toBeVisible();
  await sound(admin);

  // ---- A demo clinic comes filled and goes at once.
  await admin.goto('/platform/clinics/new');
  await admin.getByLabel('Clinic name').fill(`Demo ${run}`);
  await admin.getByLabel('Web address').fill(`test-demo-${run}`);
  await admin.getByLabel('Dental').check();
  await admin.getByLabel('Demo clinic').check();
  await admin.getByRole('combobox', { name: 'Plan' }).selectOption('clinic');
  await admin.getByLabel('Currency').selectOption('USD');
  await admin.getByLabel('Full name').fill('Demi Demo');
  await admin.getByRole('textbox', { name: 'Email' }).fill(`demo-${run}@example.test`);
  await admin.getByRole('button', { name: 'Add clinic and invite owner' }).click();
  await expect(admin.getByText('A demo clinic with invented patients.')).toBeVisible({ timeout: 30_000 });
  await sound(admin);
  await openTab(admin, 'Backups');
  await admin.getByRole('button', { name: 'Delete demo clinic' }).click();
  await admin.getByRole('dialog', { name: 'Delete demo clinic' }).getByRole('button', { name: 'Delete demo clinic' }).click();
  await heading(admin, 'Clinics');

  // ---- A real one: Excel, then deleted by itself after a checked backup, and back again from that backup.
  await admin.getByLabel('Search by name').fill(`Test ${run}`);
  await admin.getByRole('link', { name: `Test ${run}` }).click();
  await openTab(admin, 'Backups');
  await admin.getByRole('button', { name: 'Make an Excel file' }).click();
  await expect(admin.getByText('Ready', { exact: true })).toBeVisible({ timeout: 60_000 });
  await sound(admin);
  await admin.getByRole('button', { name: 'Download', exact: true }).click();
  const proof = admin.getByRole('dialog', { name: 'Download' }), code = await nextCode();
  await proof.getByLabel('Your password').fill(PASSWORD);
  if (code) await proof.getByLabel('Code from').fill(code);
  const [sheet] = await Promise.all([admin.waitForEvent('download'), proof.getByRole('button', { name: 'Download' }).click()]);
  expect(sheet.suggestedFilename()).toMatch(/\.xlsx$/);
  await admin.getByRole('button', { name: 'Delete the clinic' }).click();
  const last = admin.getByRole('dialog', { name: `Delete Test ${run}?` });
  await last.getByLabel('to confirm').fill(`test-${run}`);
  await last.getByLabel('Reason').fill('They left');
  await last.getByLabel('Your password').fill('not my password');
  await last.getByRole('button', { name: 'Delete the clinic' }).click();
  await expect(last.getByRole('alert').first()).toBeVisible();
  await sound(admin);
  await last.getByLabel('Your password').fill(PASSWORD);
  const second = await nextCode();
  if (second) await last.getByLabel('Code from').fill(second);
  await last.getByRole('button', { name: 'Delete the clinic' }).click();
  await expect(last).toBeHidden();
  await expect(async () => {
    await admin.goto('/platform/operations');
    await openTab(admin, 'Deleted clinics');
    await expect(admin.getByRole('row', { name: new RegExp(`Test ${run}.*They left`) })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 90_000 });
  await sound(admin);
  await admin.getByRole('row', { name: new RegExp(`Test ${run}`) }).getByRole('button', { name: 'Restore' }).click();
  const back = admin.getByRole('dialog', { name: /^Restore/ });
  await expect(back.getByText(/records, \d+ documents/)).toBeVisible();
  await sound(admin);
  await back.getByLabel('to confirm').fill(`test-${run}`);
  await back.getByLabel('Your password').fill(PASSWORD);
  const third = await nextCode();
  if (third) await back.getByLabel('Code from').fill(third);
  await back.getByRole('button', { name: 'Restore' }).click();
  await expect(back).toBeHidden({ timeout: 30_000 });
  await openFromMenu(admin, 'Clinics');
  await admin.getByLabel('Search by name').fill(`Test ${run}`);
  await expect(admin.getByRole('link', { name: `Test ${run}` })).toBeVisible();
});
