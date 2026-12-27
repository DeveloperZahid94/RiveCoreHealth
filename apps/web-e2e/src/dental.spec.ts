import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { heading, joinAs, newClinic, openClinicFor, saved, sound, visitToBill } from './helpers';

test.use({ actionTimeout: 15_000 });
const tooth = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`^${n}, `) });
const pick = async (page: Page, label: string, text: string) => {
  await page.getByRole('combobox', { name: label }).fill(text);
  await page.getByRole('listbox', { name: label }).getByRole('option').first().click();
};
/** The smallest PNG there is. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Journey 4 and the exit of Phase 8: charted, planned, accepted, one item done.
test('from the first mark on the chart to a treatment that is done', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  const dana = await joinAs(browser, page, links.doctor), { patientId } = await visitToBill(run, 'Maria Lopez');
  await dana.goto(`/patients/${patientId}`);
  await dana.getByRole('link', { name: 'Dental', exact: true }).click();
  await expect(dana.getByRole('heading', { name: 'Tooth chart' })).toBeVisible();
  await expect(tooth(dana, 16)).toHaveAccessibleName('16, upper right first molar');

  // ---- Two teeth at once, then the keyboard alone.
  await tooth(dana, 16).click();
  await tooth(dana, 26).click();
  await expect(dana.getByText('Chosen: 16, 26')).toBeVisible();
  await expect(dana.getByRole('button', { name: 'Caries' })).toBeDisabled(); // needs a surface
  await dana.getByRole('button', { name: 'Mesial (M)' }).click();
  await dana.getByRole('button', { name: 'Occlusal (O)' }).click();
  await sound(dana);
  await dana.getByRole('button', { name: 'Caries' }).click();
  await expect(tooth(dana, 16)).toHaveAccessibleName(/; Caries MO$/);
  await expect(tooth(dana, 26)).toHaveAccessibleName(/; Caries MO$/);
  // A tap straight after "Clear", before the screen is drawn again, must not bring the earlier teeth back.
  await dana.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear')?.click();
    document.querySelector<HTMLElement>('[data-tooth="15"]')?.click();
  });
  await expect(dana.getByText('Chosen: 15', { exact: true })).toBeVisible();
  await tooth(dana, 15).click();
  await tooth(dana, 18).focus();
  await dana.keyboard.press('ArrowRight');
  await dana.keyboard.press('ArrowDown');
  await expect(tooth(dana, 47)).toBeFocused();
  await dana.keyboard.press('Space');
  await expect(tooth(dana, 47)).toHaveAttribute('aria-pressed', 'true');
  await dana.getByRole('button', { name: 'Missing' }).focus();
  await dana.keyboard.press('Enter');
  await expect(tooth(dana, 47)).toHaveAccessibleName(/; Missing$/);

  // ---- Recorded on the wrong tooth: taken off, with a reason.
  await dana.getByRole('button', { name: 'Take off: Missing' }).click();
  await dana.getByRole('dialog').getByRole('button', { name: 'Take off' }).click();
  await expect(dana.getByRole('dialog').getByText('Please fill in this field.').or(dana.getByRole('dialog').locator('.error')).first()).toBeVisible();
  await dana.getByRole('dialog').getByLabel('Reason').fill('Wrong tooth');
  await dana.getByRole('dialog').getByRole('button', { name: 'Take off' }).click();
  await saved(dana);
  await expect(tooth(dana, 47)).toHaveAccessibleName('47, lower right second molar');
  await expect(dana.getByText(/Taken off .*: Wrong tooth/)).toBeVisible();
  await dana.getByRole('button', { name: 'Clear' }).click();
  await tooth(dana, 16).click();
  await dana.getByRole('button', { name: 'Add image' }).click();
  await dana.getByLabel('X-ray or photo').setInputFiles({ name: `${randomUUID()}.png`, mimeType: 'image/png', buffer: PNG });
  await dana.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await saved(dana);
  await expect(dana.getByRole('button', { name: 'Open: Tooth 16' }).or(dana.getByRole('button', { name: /Open.*Tooth 16/ })).first()).toBeVisible();
  await sound(dana);

  // ---- The plan: both teeth in one go, a second phase, a lower price.
  await dana.getByRole('link', { name: 'New treatment plan' }).click();
  await dana.getByLabel('Name of the plan').fill('Two fillings and a crown');
  await tooth(dana, 16).click();
  await tooth(dana, 26).click();
  await dana.getByRole('button', { name: 'Mesial (M)' }).click();
  await dana.getByRole('button', { name: 'Occlusal (O)' }).click();
  await pick(dana, 'Treatment for the chosen teeth', 'Filling');
  await expect(tooth(dana, 16)).toHaveAccessibleName(/Filling MO, planned$/);
  await dana.getByLabel('Add to').selectOption('Phase 2');
  await tooth(dana, 26).click();
  await pick(dana, 'Treatment for the chosen teeth', 'Crown');
  for (const [name, price] of [['Filling, 16 MO', '80'], ['Filling, 26 MO', '80.50'], ['Crown, 26', '45x']]) await dana.getByRole('group', { name, exact: true }).getByLabel('Price').fill(price);
  await dana.getByRole('button', { name: 'Save plan' }).click();
  await expect(dana.getByText('Enter prices like 25 or 25.50.')).toBeVisible();
  await dana.getByRole('group', { name: 'Crown, 26' }).getByLabel('Price').fill('450');
  await expect(dana.getByText('$610.50')).toBeVisible();
  await sound(dana);
  await dana.getByRole('button', { name: 'Save plan' }).click();
  await saved(dana);

  // ---- Shown, printed, accepted.
  const plan = dana.getByRole('group', { name: 'Two fillings and a crown' });
  await plan.getByRole('button', { name: 'Show to patient' }).click();
  await saved(dana);
  await plan.getByRole('link', { name: 'Print estimate' }).click();
  await heading(dana, 'Treatment plan and estimate');
  await expect(dana.getByText('Signature of the patient or guardian')).toBeVisible();
  await sound(dana);
  await dana.getByRole('link', { name: 'Back' }).click();
  await plan.getByRole('button', { name: 'Accept' }).click();
  await expect(dana.getByLabel('Agreed by')).toHaveValue('Maria Lopez');
  await sound(dana);
  await dana.getByRole('dialog').getByRole('button', { name: 'Accept' }).click();
  await saved(dana);
  await expect(plan.getByText('Accepted', { exact: true })).toBeVisible();

  // ---- The visit: one item of the plan, and something that was not planned.
  await dana.getByRole('link', { name: 'Visits', exact: true }).click();
  await dana.getByRole('button', { name: 'Start visit' }).click();
  await expect(dana.getByRole('heading', { name: "Today's visit" })).toBeVisible();
  await dana.getByRole('button', { name: 'Done today: Filling 16 MO' }).click();
  await expect(tooth(dana, 16)).toHaveAccessibleName(/Filling MO, done today$/);
  await tooth(dana, 36).click();
  await dana.getByRole('button', { name: 'Occlusal (O)' }).click();
  await pick(dana, 'Treatment done today', 'Fissure');
  await expect(tooth(dana, 36)).toHaveAccessibleName(/Fissure sealant O, done today$/);
  await dana.getByLabel('Main complaint').fill('Filling');
  await sound(dana);
  await dana.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(dana.getByRole('dialog', { name: 'Sign this visit?' })).toContainText('Filling, 16 MO');
  await dana.getByRole('button', { name: 'Sign and lock' }).click();
  await expect(dana.getByText('Signed', { exact: true }).first()).toBeVisible();
  await expect(tooth(dana, 16)).toHaveAccessibleName('16, upper right first molar; Filling MO');

  // ---- Done on the plan and on the chart; the rest is still planned.
  await dana.goto(`/patients/${patientId}/dental`);
  await expect(plan.getByText('In progress', { exact: true })).toBeVisible();
  await expect(plan.getByRole('row', { name: /Filling 16 MO/ }).locator('.rc-badge-success')).toBeVisible();
  await expect(tooth(dana, 26)).toHaveAccessibleName(/Caries MO; Filling MO, planned; Crown, planned$/);
  await sound(dana);
});

test('the numbers of teeth follow the setting of the clinic', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  await page.goto('/settings/dental');
  await page.getByLabel('Tooth numbers').selectOption('universal');
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await sound(page);
  const dana = await joinAs(browser, page, links.doctor), { patientId } = await visitToBill(run, 'Omar Hassan');
  await dana.goto(`/patients/${patientId}/dental`);
  await expect(dana.getByRole('button', { name: '3, upper right first molar' })).toBeVisible();
  await dana.getByRole('button', { name: 'Both' }).click();
  await expect(dana.getByRole('button', { name: 'A, upper right primary second molar' })).toBeVisible();
  await sound(dana);
});
