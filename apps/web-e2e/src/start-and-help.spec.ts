import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { heading, newClinic, openFromMenu, sound } from './helpers';

test('an owner brings patients in from a spreadsheet, corrects two rows and takes the file back', async ({ page }) => {
  test.setTimeout(90_000);
  await newClinic(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Bring data in' }).click();
  await heading(page, 'Bring data in');
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Bring data in' })).toBeInViewport({ ratio: 1 });
  await sound(page);
  const [template] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download a template' }).click()]);
  expect(await readFile(await template.path(), 'utf8')).toContain('Patient number,Full name,Sex');

  const file = page.getByLabel(/^Your file/);
  await file.setInputFiles({ name: 'book.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004') });
  await expect(page.getByText('This is an Excel workbook.')).toBeVisible();

  // As a clinic would have it: its own headings, semicolons, dates that can mean two days, an old encoding.
  const text = 'File No;Client;Gender;Born;Mobile\r\nOLD-1;Ada Stone;F;03/04/1990;+1 555 010 1000\r\nOLD-2;José Peña;M;05/06/1985;+1 555 010 1001\r\nOLD-3;No Phone;F;01/02/1970;\r\nOLD-4;ada stone;F;03/04/1990;+1 555 010 1000\r\n';
  await file.setInputFiles({ name: 'clients.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'latin1') });
  await expect(page.getByLabel('Patient number')).toHaveValue('0');
  await expect(page.getByText('Choose the column for: Full name.')).toBeVisible();
  const check = page.getByRole('button', { name: 'Check the file' });
  await expect(check).toBeDisabled();
  await page.getByLabel('Full name').selectOption('Client');
  await page.getByLabel('Date of birth').selectOption('Born');
  await expect(check).toBeDisabled();
  await page.getByLabel('How are dates written?').selectOption('Day, month, year');
  await expect(page.getByText('First: 1990-04-03')).toBeVisible();
  await sound(page);
  await check.click();
  await expect(page.getByText('2 rows are ready.')).toBeVisible();
  await expect(page.getByRole('row', { name: '4 No Phone Phone Missing, or not written in a way we understand' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^5 ada stone.*Looks as if it is there already/ })).toBeVisible();
  await sound(page);
  const [left] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save these rows to correct' }).click()]);
  expect(await readFile(await left.path(), 'utf8')).toContain('OLD-3,No Phone,F,01/02/1970,,"Phone: Missing');
  await page.getByLabel('Also bring in the rows').check();
  await expect(page.getByText('3 rows are ready.')).toBeVisible();
  await page.getByLabel('Also bring in the rows').uncheck();
  await page.getByRole('button', { name: 'Bring in 2 rows' }).click();
  await expect(page.getByText('2 rows were brought in.')).toBeVisible();
  await sound(page);

  // ---- One was opened since: it stays.
  await openFromMenu(page, 'Patients');
  await page.getByRole('link', { name: /José Peña/ }).click();
  await heading(page, 'José Peña');
  await expect(page.getByText('OLD-2').first()).toBeVisible();
  await page.goto('/settings/import');
  await page.getByRole('button', { name: 'Undo clients.csv' }).click();
  const dialog = page.getByRole('dialog', { name: 'Undo clients.csv' });
  await sound(page);
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByText('1 taken back')).toBeVisible();
  await expect(dialog.getByText('1 were used since and stay.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await openFromMenu(page, 'Patients');
  await expect(page.getByRole('link', { name: /José Peña/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Ada Stone/ })).toBeHidden();
});

test('keys open pages, never while typing, and can be switched off', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard');
  await newClinic(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('n');
  await page.keyboard.press('p');
  await heading(page, 'New patient');
  await page.getByLabel('Full name').fill('');
  await page.keyboard.type('gt?');
  await expect(page.getByLabel('Full name')).toHaveValue('gt?');
  await page.getByLabel('Full name').fill('');
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog.getByText('Walk-in')).toBeVisible();
  await sound(page);
  page.once('dialog', (d) => d.accept()); // leave the form that was begun
  await dialog.getByRole('link', { name: 'Open the guide' }).click();
  await heading(page, 'Help');
  await expect(page.getByText('Record allergies, or that there are none.')).toBeVisible(); // the part about the page they came from
  await sound(page);
  await page.getByRole('checkbox', { name: 'Letter shortcuts on this device' }).uncheck();
  await page.getByRole('heading', { level: 1 }).click();
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await page.keyboard.press('?');
  await page.waitForTimeout(300);
  await heading(page, 'Help');
  await expect(dialog).toBeHidden();
});
