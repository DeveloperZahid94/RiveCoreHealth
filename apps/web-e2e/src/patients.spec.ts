import { expect, type Page, test } from '@playwright/test';
import { heading, linkMailedTo, newClinic, openFromMenu, openPage, openTab, PASSWORD, saved, sound } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const field = (page: Page, name: string) => page.getByLabel(name, { exact: false });
const register = async (page: Page, name: string, phone: string) => {
  await openFromMenu(page, 'Patients');
  await page.getByRole('main').getByRole('link', { name: 'New patient' }).click();
  await field(page, 'Full name').fill(name);
  await field(page, 'Sex').selectOption('Female');
  await field(page, 'Date of birth').fill('1990-05-01');
  await field(page, 'Phone').fill(phone);
  await page.getByRole('button', { name: 'Register patient' }).click();
};

test('a patient from registration to merging, and what reception does not see', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);

  // ---- The owner also treats patients; a receptionist joins.
  await openFromMenu(page, 'Settings');
  await openPage(page, 'Settings', 'Staff');
  await page.getByRole('link', { name: 'Open Olive Owner' }).click();
  await page.getByLabel('Doctor / Dentist').check();
  await page.getByRole('button', { name: 'Save access' }).click();
  await saved(page);
  await page.getByRole('link', { name: 'Staff' }).first().click();
  await page.getByRole('link', { name: 'Add person' }).click();
  await field(page, 'Full name').fill('Rosa Reception');
  await page.getByRole('textbox', { name: 'Email' }).fill(`desk-${run}@example.test`);
  await page.getByLabel('Receptionist').check();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await heading(page, 'Rosa Reception');

  // ---- Reception registers: mistakes are explained, an age is enough.
  const device = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize() });
  const rosa = await device.newPage();
  await rosa.goto(await linkMailedTo(`desk-${run}@example.test`, 'You are invited'));
  await rosa.getByLabel('New password').fill(PASSWORD);
  await rosa.getByRole('button', { name: 'Save and sign in' }).click();
  await heading(rosa, 'Today');
  await openFromMenu(rosa, 'Patients');
  await expect(rosa.getByText('No patients yet.')).toBeVisible();
  await sound(rosa);
  await rosa.getByRole('main').getByRole('link', { name: 'New patient' }).click();
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await expect(rosa.getByText('Please fill this in.').first()).toBeVisible();
  await sound(rosa);
  await field(rosa, 'Full name').fill('Maria Lopez');
  await field(rosa, 'Sex').selectOption('Female');
  await rosa.getByLabel('Only the age is known').check();
  await field(rosa, 'Age in years').fill('36');
  await field(rosa, 'Phone').fill('+1 555 010 2030');
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await heading(rosa, 'Maria Lopez');
  await expect(rosa.getByText('Female, about 36 years')).toBeVisible();
  await expect(rosa.getByText('Allergies not asked yet')).toBeVisible();
  await expect(rosa.getByRole('heading', { name: 'Conditions' })).toHaveCount(0);
  await sound(rosa);

  // ---- The same phone again: a warning first.
  await register(rosa, 'Maria L.', '555 010 2030');
  await expect(rosa.getByRole('heading', { name: 'This patient may already be registered' })).toBeVisible();
  await expect(rosa.getByRole('main').getByRole('link', { name: 'Maria Lopez' })).toBeVisible();
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Register as a new patient' }).click();
  await heading(rosa, 'Maria L.');

  // ---- Reception scans a lab result in, and no longer sees it; a signed form stays visible.
  const box = rosa.getByRole('dialog');
  await rosa.getByRole('link', { name: 'Documents' }).click();
  const add = async (category: string, name: string) => {
    await rosa.getByRole('button', { name: 'Add document' }).click();
    await box.getByLabel('File').setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: PNG });
    await box.getByLabel('Category').selectOption(category);
    await expect(box.getByLabel('Document name')).toHaveValue(name);
  };
  await add('Lab result', 'HbA1c');
  await expect(box.getByText('only staff who read clinical records can open it')).toBeVisible();
  await sound(rosa);
  await box.getByRole('button', { name: 'Save' }).click();
  await saved(rosa);
  await expect(rosa.getByText('No documents yet.')).toBeVisible();
  await add('Signed consent', 'Treatment form');
  await box.getByRole('button', { name: 'Save' }).click();
  await saved(rosa);
  await rosa.getByRole('button', { name: 'Open Treatment form' }).click();
  await expect(box.getByRole('img', { name: 'Treatment form' })).toBeVisible();
  await sound(rosa);
  await box.getByRole('button', { name: 'Close' }).click();
  await rosa.getByRole('button', { name: 'Record consent' }).click();
  await box.getByLabel('Signed form').selectOption('Treatment form');
  await box.getByRole('button', { name: 'Save' }).click();
  await saved(rosa);
  await rosa.getByRole('button', { name: 'Withdraw consent: Treatment' }).click();
  await box.getByRole('button', { name: 'Withdraw' }).click();
  await saved(rosa);
  await expect(rosa.getByText(/^Withdrawn \d/)).toBeVisible();
  await sound(rosa);

  // ---- The doctor finds the patient from any page with the keyboard, and records an allergy.
  await page.keyboard.press('Control+k');
  const finder = page.getByRole('dialog', { name: 'Find a patient' });
  await expect(finder.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('mar l');
  await expect(finder.getByText('Patients found: 2')).toBeVisible();
  await sound(page);
  await finder.getByRole('link', { name: /Maria L\./ }).click();
  await heading(page, 'Maria L.');
  await expect(page.getByText('Document added: HbA1c')).toBeVisible();
  const dialog = page.getByRole('dialog');
  await page.getByLabel('Asked: no known allergies').check();
  await saved(page);
  await expect(page.getByRole('group', { name: 'Maria L.' }).getByText('No known allergies')).toBeVisible();
  await page.getByRole('button', { name: 'Add to Allergies' }).click();
  await dialog.getByLabel('Allergic to').fill('Penicillin');
  await dialog.getByLabel('Reaction').fill('Rash');
  await dialog.getByLabel('Severity').selectOption('Severe');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByText('Allergy: Penicillin')).toBeVisible();
  await page.getByRole('button', { name: 'Add to Conditions' }).click();
  await dialog.getByLabel('What').fill('Diabetes');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Edit Diabetes' }).click();
  await dialog.getByLabel('No longer applies').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByText('Ended', { exact: true })).toBeVisible();
  await sound(page);

  // ---- Details: a contact, an identity number, a photo.
  await page.getByRole('link', { name: 'Details' }).click();
  await page.getByLabel('Passport').fill('X-778');
  await page.getByRole('button', { name: 'Add contact' }).click();
  const contact = page.getByRole('group', { name: 'Contact 1' });
  await contact.getByLabel('Name').fill('Ana Lopez');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(contact.getByText('Please fill this in.')).toBeVisible();
  await contact.getByLabel('Relation').fill('Mother');
  await page.getByRole('button', { name: 'Save details' }).click();
  await saved(page);
  await page.getByLabel('Choose or take a photo').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await saved(page);
  await expect(page.locator('rc-patient-banner img')).toBeVisible();

  // ---- Restricted: reception sees a name and a number.
  await page.getByLabel('Restrict this record').check();
  await sound(page);
  await page.getByRole('button', { name: 'Save access to this record' }).click();
  await saved(page);
  await rosa.reload();
  await expect(rosa.getByText('This record is restricted.')).toBeVisible();
  await openFromMenu(rosa, 'Patients');
  await expect(rosa.getByRole('link', { name: /Maria L\..*Restricted/ })).not.toContainText('555');
  await sound(rosa);
  await device.close();
  await page.getByLabel('Restrict this record').uncheck();
  await page.getByRole('button', { name: 'Save access to this record' }).click();
  await saved(page);

  // ---- The two were one person: merge, find by the old number, undo.
  await page.getByRole('button', { name: 'Merge this record' }).click();
  await dialog.getByRole('searchbox').fill('maria lopez');
  await dialog.getByRole('button', { name: /Maria Lopez/ }).click();
  await expect(dialog.getByText(/Everything in Maria L\. .* moves to Maria Lopez/)).toBeVisible();
  await sound(page);
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await heading(page, 'Maria Lopez');
  await expect(page.getByText('Allergy: Penicillin')).toBeVisible();
  await openFromMenu(page, 'Patients');
  await page.getByRole('searchbox').fill('X-778');
  await expect(page.getByRole('link', { name: /Maria Lopez/ })).toBeVisible();
  await expect(page.getByText('Patients found: 1')).toBeVisible();
});

test('the clinic has a logo', async ({ page }) => {
  await newClinic(page);
  await openFromMenu(page, 'Settings');
  await openTab(page, 'Logo');
  await page.getByLabel('Choose a picture').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await saved(page);
  await expect(page.getByRole('img', { name: 'Current logo' })).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Remove logo' }).click();
  await saved(page);
  await expect(page.getByRole('img', { name: 'Current logo' })).toHaveCount(0);
});
