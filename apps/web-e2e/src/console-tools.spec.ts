import { expect, test } from '@playwright/test';
import { heading, newAdmin, newClinic, openClinicFor, openFromMenu, openTab, PASSWORD, saved, sound, visitToBill } from './helpers';

// A mistake shows at once, not after the whole time of the test.
test.use({ actionTimeout: 15_000 });

test('a clinic asks for help, our team answers, and looks as that person', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  await visitToBill(run, 'Ada Stone');

  // ---- The clinic writes.
  await openFromMenu(page, 'Support requests');
  await heading(page, 'Support requests');
  await sound(page);
  await page.getByRole('button', { name: 'New request' }).click();
  const ask = page.getByRole('dialog', { name: 'New request' });
  await ask.getByRole('button', { name: 'Send' }).click();
  await expect(ask.getByText('Please fill this in.').first()).toBeVisible();
  await ask.getByLabel('Subject').fill('Labels print twice');
  await ask.getByLabel('What happened?').fill('Since this morning each label comes twice.');
  await ask.getByLabel('Urgent').check();
  await sound(page);
  await ask.getByRole('button', { name: 'Send' }).click();
  await heading(page, 'Labels print twice');
  await sound(page);

  // ---- Our team takes it, notes something, and answers.
  const { admin, nextCode } = await newAdmin(browser, page, run);
  await expect(admin.getByText(/Requests waiting for an answer: \d/)).toBeVisible();
  await openFromMenu(admin, 'Requests');
  await admin.getByLabel('Find by number').fill(run);
  await expect(admin.getByRole('row', { name: new RegExp(`Labels print twice.*Test ${run}`) })).toBeVisible();
  await sound(admin);
  await admin.getByRole('link', { name: 'Labels print twice' }).click();
  await heading(admin, 'Labels print twice');
  await admin.getByLabel('Who does it').selectOption({ label: 'Rita Root' });
  await admin.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(admin);
  await admin.getByLabel('Only a note for our team').check();
  await admin.getByRole('textbox', { name: 'Note for our team' }).fill('The old driver again.');
  await admin.getByRole('button', { name: 'Save note' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: 'The old driver again.' })).toBeVisible();
  await admin.getByLabel('Answer to the clinic').fill('Please choose one copy in the print window.');
  await sound(admin);
  await admin.getByRole('button', { name: 'Send answer' }).click();
  await expect(admin.getByRole('listitem').filter({ hasText: 'Please choose one copy' })).toBeVisible();
  await sound(admin);

  // ---- The answer is there by itself, without the note.
  await expect(page.getByText('Please choose one copy in the print window.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('The old driver again.')).toHaveCount(0);
  await expect(page.getByText('Waiting for you')).toBeVisible();
  await page.getByRole('button', { name: 'It is solved' }).click();
  await expect(page.getByText('Solved', { exact: true })).toBeVisible();
  await sound(page);

  // ---- The people of the clinic: look as one of them, and give a new password.
  await openFromMenu(admin, 'Clinics');
  await admin.getByLabel('Search by name').fill(`Test ${run}`);
  await admin.getByRole('link', { name: `Test ${run}` }).click();
  await openTab(admin, 'People');
  await sound(admin);
  await admin.getByRole('button', { name: /^Open as Olive Owner/ }).first().click();
  const view = admin.getByRole('dialog'), code = await nextCode();
  await view.getByLabel('Reason').fill('To see the print window');
  await view.getByLabel('Your password').fill(PASSWORD);
  if (code) await view.getByLabel('Code from').fill(code);
  await sound(admin);
  const [guest] = await Promise.all([admin.waitForEvent('popup'), view.getByRole('button', { name: 'Open as' }).click()]);
  await heading(guest, 'Today');
  await sound(guest);
  await guest.close();
  await admin.bringToFront();
  await expect(view).toBeHidden();
  await admin.getByRole('button', { name: /^New password for Rosa/ }).click();
  const give = admin.getByRole('dialog', { name: /^New password for Rosa/ }), second = await nextCode();
  await give.getByLabel('Your password').fill(PASSWORD);
  if (second) await give.getByLabel('Code from').fill(second);
  await give.getByRole('button', { name: 'New password' }).click();
  await expect(give).toBeHidden();
  await sound(admin);
});

test('a Super Admin reads the health of the database and asks it something', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page);
  const { admin } = await newAdmin(browser, page, run);
  await openFromMenu(admin, 'Database');
  await heading(admin, 'Database');
  await expect(admin.getByText('Connections', { exact: true })).toBeVisible();
  await sound(admin);
  await openTab(admin, 'Query');
  const sql = admin.getByLabel('SQL'), go = admin.getByRole('button', { name: 'Run' });
  await sql.fill('drop table rooms');
  await go.click();
  await expect(admin.getByText('DROP is never allowed here.')).toBeVisible();
  await sql.fill(`select slug, name from tenants where slug = 'test-${run}'`);
  await go.click();
  await expect(admin.getByRole('cell', { name: `test-${run}`, exact: true })).toBeVisible();
  await sound(admin);
  await openTab(admin, 'Changes made');
  await sound(admin);
  // Only looked at: closing the software here would close it for the other tests.
  await openFromMenu(admin, 'Maintenance');
  await heading(admin, 'Maintenance');
  await expect(admin.getByRole('button', { name: 'Close the software' })).toBeVisible();
  await sound(admin);
});

test('a second sign-in ends the first one, and says so', async ({ page, browser }) => {
  const run = await newClinic(page);
  const other = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
  await other.goto('/login');
  await other.getByRole('textbox', { name: 'Email' }).fill(`owner-${run}@example.test`);
  await other.getByRole('textbox', { name: 'Password' }).fill(PASSWORD);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(/another device/)).toBeVisible();
  await sound(page);
});
