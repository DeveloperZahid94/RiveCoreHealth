import { type Browser, expect, type Page, test } from '@playwright/test';
import { heading, newClinic, openClinicFor, PASSWORD, saved, sound } from './helpers';

test.use({ actionTimeout: 15_000 });
const device = async (browser: Browser, page: Page) => (await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), reducedMotion: 'reduce' })).newPage();
const join = async (page: Page, token: string) => {
  await page.goto(`/set-password#${token}`);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await heading(page, 'Today');
};
const pick = async (page: Page, label: string, text: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name: label }).fill(text);
  await page.getByRole('listbox', { name: label }).getByRole('option', { name: option }).first().click();
};

// Journey 3 and the exit of Phase 5: measured, written, lost connection, crash, prescribed, signed.
test('a visit from the queue to the signature', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  const nadia = await device(browser, page);
  let dana = await device(browser, page);
  await join(nadia, links.nurse);
  await join(dana, links.doctor);
  await expect(dana.getByText('Nobody is waiting.')).toBeVisible();

  // ---- The nurse registers, notes the allergy and measures.
  await nadia.goto('/appointments/walk-in');
  await nadia.getByRole('link', { name: 'Register a new patient' }).click();
  await nadia.getByLabel('Full name').fill('Maria Lopez');
  await nadia.getByLabel('Sex').selectOption('Female');
  await nadia.getByLabel('Date of birth').fill('1990-05-01');
  await nadia.getByLabel('Phone').first().fill('+1 555 010 2030');
  await nadia.getByRole('button', { name: 'Register patient' }).click();
  await heading(nadia, 'Walk-in');
  await nadia.getByRole('button', { name: 'Give a token' }).click();
  await expect(nadia.getByText('Token 1 for Maria Lopez')).toBeVisible();
  await nadia.getByRole('button', { name: 'Dismiss' }).last().click();
  await nadia.goto('/patients');
  await nadia.getByRole('link', { name: /Maria Lopez/ }).click();
  await nadia.getByRole('button', { name: 'Add to Allergies' }).click();
  await nadia.getByRole('dialog').getByLabel('Allergic to').fill('Penicillin');
  await nadia.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await saved(nadia);
  await nadia.goto('/appointments/queue');
  await nadia.getByRole('button', { name: 'Add vitals: Maria Lopez' }).click();
  const measure = nadia.getByRole('dialog', { name: 'Vitals: Maria Lopez' });
  await measure.getByRole('button', { name: 'Save' }).click();
  await expect(measure.getByText('Enter at least one value.')).toBeVisible();
  for (const [name, value] of [['Blood pressure, upper', '128'], ['Blood pressure, lower', '82'], ['Temperature', '37.4'], ['Weight', '64.5'], ['Height', '168']]) await measure.getByLabel(name).fill(value);
  await expect(measure.getByText('Body mass index: 22.9')).toBeVisible();
  await sound(nadia);
  await measure.getByRole('button', { name: 'Save' }).click();
  await saved(nadia);
  await expect(nadia.getByText('Vitals taken')).toBeVisible();
  await sound(nadia);

  // ---- The doctor sees it without reloading and starts.
  await expect(dana.getByText('(vitals taken)')).toBeVisible();
  await sound(dana);
  await dana.getByRole('button', { name: 'Start visit: Maria Lopez' }).click();
  await expect(dana.getByRole('heading', { name: "Today's visit" })).toBeVisible();
  await expect(dana.getByText('128/82 mmHg')).toBeVisible();
  await expect(dana.getByText('Allergy: Penicillin')).toBeVisible();
  await expect(nadia.getByRole('region', { name: 'With the practitioner' }).getByText('Maria Lopez')).toBeVisible();
  await sound(dana);
  await dana.getByLabel('Main complaint').fill('Toothache, lower left, for three days');
  await expect(dana.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();

  // ---- Without a connection the text stays and goes out by itself afterwards.
  await dana.context().setOffline(true);
  await dana.getByLabel('Teeth', { exact: true }).fill('36 tender to percussion');
  await expect(dana.getByText('Not saved.')).toBeVisible();
  await dana.context().setOffline(false);
  await expect(dana.getByText(/^Saved \d\d:\d\d$/)).toBeVisible({ timeout: 15_000 });

  // ---- The browser is gone. On another computer everything saved is there.
  await dana.context().close();
  dana = await device(browser, page);
  await dana.goto('/');
  await dana.getByLabel('Email').fill(`doctor-${run}@example.test`);
  await dana.getByLabel('Password').fill(PASSWORD);
  await dana.getByRole('button', { name: 'Sign in' }).click();
  await dana.getByRole('region', { name: 'Visits to sign' }).getByRole('link', { name: 'Maria Lopez' }).click();
  await expect(dana.getByLabel('Main complaint')).toHaveValue('Toothache, lower left, for three days');
  await expect(dana.getByLabel('Teeth', { exact: true })).toHaveValue('36 tender to percussion');

  // ---- What was found and done.
  await dana.getByRole('group', { name: 'Oral hygiene' }).getByRole('button', { name: 'Fair' }).click();
  await pick(dana, 'Add a diagnosis', 'caries', /caries/i);
  await pick(dana, 'Add a procedure', 'exam', /examination/i);
  await expect(dana.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();

  // ---- A medicine that touches the allergy needs a reason.
  await pick(dana, 'Add a medicine', 'amoxicillin 500', 'Amoxicillin 500 mg capsule');
  const line = dana.getByRole('dialog', { name: 'Amoxicillin 500 mg capsule' });
  await expect(line.getByText('Recorded allergy: Penicillin')).toBeVisible();
  await line.getByLabel('Dose').fill('1 capsule');
  await line.getByLabel('How often').selectOption('3 times a day');
  await line.getByLabel('Number of days').fill('7');
  await expect(line.getByLabel('Quantity')).toHaveValue('21');
  await line.getByRole('button', { name: 'Save' }).click();
  await expect(line.getByText('Please fill this in.')).toBeVisible();
  await sound(dana);
  await line.getByLabel('Why it is given all the same').fill('Rash as a child, tolerated since');
  await line.getByRole('button', { name: 'Save' }).click();
  await expect(line).toBeHidden();
  await dana.keyboard.press('Control+Enter');
  const sign = dana.getByRole('dialog', { name: 'Sign this visit?' });
  await sign.getByRole('button', { name: 'Sign and lock' }).click();
  await expect(sign.getByText('The prescription is not issued yet.')).toBeVisible();
  await sound(dana);
  await sign.getByRole('button', { name: 'Keep writing' }).click();
  await dana.getByRole('button', { name: 'Issue prescription' }).click();
  await expect(dana.getByText('RX-', { exact: false }).first()).toBeVisible();
  await sound(dana);

  // ---- Signed: nothing to type into any more, only additions.
  await dana.getByRole('button', { name: 'Sign', exact: true }).click();
  await sign.getByRole('button', { name: 'Sign and lock' }).click();
  await expect(dana.getByText('Visit signed')).toBeVisible();
  await expect(dana.getByLabel('Main complaint')).toHaveCount(0);
  await expect(nadia.getByRole('region', { name: 'Finished' }).getByText('Maria Lopez')).toBeVisible();
  await dana.getByRole('button', { name: 'Add an addendum' }).click();
  await dana.getByRole('dialog').getByRole('textbox', { name: 'Addendum' }).fill('X-ray seen: no abscess.');
  await dana.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(dana.getByText('X-ray seen: no abscess.')).toBeVisible();
  await dana.getByRole('button', { name: 'Certificate or referral' }).click();
  await sound(dana);
  await dana.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await dana.getByRole('link', { name: /Medical certificate/ }).click();
  await heading(dana, 'Medical certificate');
  await sound(dana);
  await dana.getByRole('link', { name: 'Back to the visit' }).click();
  await dana.getByRole('link', { name: 'Print visit summary' }).click();
  await heading(dana, 'Visit summary');
  await sound(dana);

  // ---- The next visit starts from the last one.
  await dana.goto('/patients');
  await dana.getByRole('link', { name: /Maria Lopez/ }).click();
  await dana.getByRole('main').getByRole('link', { name: 'Visits' }).click();
  await expect(dana.getByRole('region', { name: 'Vitals' }).getByText('Body mass index 22.9')).toBeVisible();
  await sound(dana);
  await dana.getByRole('button', { name: 'Start visit' }).click();
  await dana.getByRole('button', { name: /^Prescribe again/ }).click();
  await expect(dana.getByRole('button', { name: 'Give a reason' }).or(dana.getByRole('button', { name: /^Edit Amoxicillin/ })).first()).toBeVisible();
  await dana.getByRole('region', { name: 'History' }).getByRole('button', { name: /caries/i }).click();
  await expect(dana.getByText('Toothache, lower left, for three days')).toBeVisible();
  await sound(dana);
  await dana.goto('/reports');
  await expect(dana.getByRole('row', { name: /Amoxicillin 500 mg capsule/ })).toContainText('21');
  await sound(dana);
  await dana.context().close();
  await nadia.context().close();
});

test('the same visit in two windows, forms, rules and the medicine list', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  const dana = await device(browser, page);
  await join(dana, links.doctor);
  await dana.goto('/patients/new');
  await dana.getByLabel('Full name').fill('Omar Hassan');
  await dana.getByLabel('Sex').selectOption('Male');
  await dana.getByLabel('Date of birth').fill('1958-11-23');
  await dana.getByLabel('Phone').first().fill('+1 555 010 4040');
  await dana.getByRole('button', { name: 'Register patient' }).click();
  await dana.getByRole('main').getByRole('link', { name: 'Visits' }).click();
  await dana.getByRole('button', { name: 'Start visit' }).click();
  await dana.getByLabel('Main complaint').fill('First window');
  await expect(dana.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();

  // ---- Written in one window, then in the other: nobody's text disappears unasked.
  const second = await dana.context().newPage();
  await second.goto(new URL(dana.url()).pathname);
  await expect(second.getByLabel('Main complaint')).toHaveValue('First window');
  await second.getByLabel('Main complaint').fill('Second window');
  await expect(second.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  await dana.getByLabel('Main complaint').fill('First window, longer');
  await expect(dana.getByRole('cell', { name: 'Second window' })).toBeVisible();
  await sound(dana);
  await dana.getByRole('button', { name: 'Keep what is on this screen' }).click();
  await expect(dana.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  await second.reload();
  await expect(second.getByLabel('Main complaint')).toHaveValue('First window, longer');
  await second.close();
  await dana.goto('/visits/signature');
  await heading(dana, 'My signature');
  await sound(dana);
  await dana.context().close();

  // ---- The owner reads, and decides what is asked.
  await page.goto('/settings/templates');
  await heading(page, 'Visit forms');
  await expect(page.getByRole('row', { name: /Dental examination/ })).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Add a form' }).click();
  await page.getByLabel('Name of the form').fill('Check-up');
  await page.getByRole('textbox', { name: 'Section' }).fill('Findings');
  await page.getByRole('button', { name: 'Add a question' }).click();
  await page.getByRole('textbox', { name: 'Question' }).fill('Gums');
  await page.getByLabel('Answer', { exact: true }).selectOption('One of several');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('A question with a choice needs at least two answers.')).toBeVisible();
  await page.getByLabel('Possible answers').fill('Healthy, Bleeding');
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /Check-up/ })).toBeVisible();
  await page.goto('/settings/clinical');
  await page.getByLabel('A prescription is valid for (days)').fill('14');
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.goto('/inventory/items');
  await page.getByRole('button', { name: 'Add an item' }).click();
  await pick(page, 'Find it in the medicine list', 'ibuprofen 400', /Ibuprofen 400 mg/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Strength')).toHaveValue('400 mg');
  await dialog.getByLabel('Name', { exact: false }).first().fill('Ibumed');
  await sound(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /Ibumed 400 mg tablet/ })).toBeVisible();
  await sound(page);
});
