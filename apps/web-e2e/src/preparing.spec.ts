import { expect, test } from '@playwright/test';
import { heading, joinAs, newClinic, openClinicFor, saved, sound } from './helpers';

test.use({ actionTimeout: 15_000 });

// EM-12: the desk asks and measures, the doctor finds it. Nobody gets more than their work needs.
test('reception prepares a patient for the doctor', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const links = await openClinicFor(await newClinic(page));
  const rosa = await joinAs(browser, page, links.receptionist), dana = await joinAs(browser, page, links.doctor);
  await expect(dana.getByText('Nobody is waiting.')).toBeVisible();

  // ---- The patient is still at the desk when the token is given: it asks at once.
  await rosa.goto('/appointments/walk-in');
  await rosa.getByRole('link', { name: 'Register a new patient' }).click();
  await rosa.getByLabel('Full name').fill('Maria Lopez');
  await rosa.getByLabel('Sex').selectOption('Female');
  await rosa.getByLabel('Date of birth').fill('1990-05-01');
  await rosa.getByLabel('Phone').first().fill('+1 555 010 2030');
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await heading(rosa, 'Walk-in');
  await rosa.getByRole('button', { name: 'Give a token' }).click();
  const prepare = rosa.getByRole('dialog', { name: 'Prepare: Maria Lopez' });
  await prepare.getByLabel('Reason for coming').fill('Toothache since Monday');
  await expect(prepare.getByLabel('Asked: no known allergies')).toBeVisible();
  await prepare.getByLabel('New allergies').fill('Penicillin, Latex');
  await expect(prepare.getByLabel('Asked: no known allergies')).toHaveCount(0);
  await prepare.getByLabel('Blood pressure, upper').fill('999');
  await prepare.getByRole('button', { name: 'Save' }).click();
  await expect(prepare.locator('[aria-invalid="true"]')).toHaveCount(1);
  await prepare.getByLabel('Blood pressure, upper').fill('128');
  await prepare.getByLabel('Blood pressure, lower').fill('82');
  await sound(rosa);
  await prepare.getByRole('button', { name: 'Save' }).click();
  await saved(rosa);
  await expect(rosa.getByText('Vitals taken')).toBeVisible();

  // ---- What was measured by mistake can be taken back by the same person.
  await rosa.getByRole('button', { name: 'Prepare: Maria Lopez' }).click();
  await expect(prepare.getByLabel('Reason for coming')).toHaveValue('Toothache since Monday');
  await expect(prepare.getByText('Penicillin')).toBeVisible();
  await expect(prepare.getByText('128/82 mmHg')).toBeVisible();
  await prepare.getByRole('button', { name: /^Remove Vitals/ }).click();
  await expect(prepare.getByText('128/82 mmHg')).toHaveCount(0);
  await prepare.getByLabel('Pulse').fill('72');
  await prepare.getByRole('button', { name: 'Save' }).click();
  await expect(prepare).toHaveCount(0);

  // ---- The doctor sees it without reloading, on Today and in the visit.
  await expect(dana.getByText('Reason: Toothache since Monday')).toBeVisible();
  await sound(dana);
  await dana.getByRole('button', { name: 'Start visit: Maria Lopez' }).click();
  await expect(dana.getByRole('heading', { name: "Today's visit" })).toBeVisible();
  await expect(dana.getByText('Toothache since Monday')).toBeVisible();
  await expect(dana.getByText('Allergy: Penicillin')).toBeVisible();
  await expect(dana.getByText('128/82 mmHg')).toHaveCount(0);
  await sound(dana);

  // ---- The visit itself stays closed to the desk.
  const visit = new URL(dana.url()).pathname;
  await rosa.goto(visit);
  await expect(rosa.getByRole('heading', { name: "Today's visit" })).toHaveCount(0);
  await expect(rosa.locator('a[href="/inventory"], a[href="/pharmacy"]')).toHaveCount(0);

  // ---- The pharmacy works without the patients and the bills of the clinic.
  const phil = await joinAs(browser, page, links.pharmacist);
  await expect(phil.locator('a[href="/pharmacy"]').first()).toBeAttached();
  await expect(phil.locator('a[href="/patients"], a[href="/billing"], a[href="/appointments"]')).toHaveCount(0);
  await phil.goto('/patients');
  await heading(phil, 'Today');
  await phil.goto('/billing/invoices');
  await heading(phil, 'Today');
  await phil.goto('/pharmacy/takings');
  await expect(phil.getByRole('link', { name: 'My takings' }).or(phil.getByRole('tab', { name: 'My takings' })).first()).toBeVisible();
  await sound(phil);
});
