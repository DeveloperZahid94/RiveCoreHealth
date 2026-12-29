import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { heading, joinAs, newClinic, openClinicFor, openFromMenu, openPage, openTab, saved, sound, visitToBill } from './helpers';

test.use({ actionTimeout: 15_000 });
const issue = async (page: Page) => {
  await page.getByRole('button', { name: 'Issue', exact: true }).click();
  await page.getByRole('dialog', { name: 'Issue this invoice?' }).getByRole('button', { name: 'Issue invoice' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Invoice INV-/ })).toBeVisible();
};
const add = async (page: Page, text: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name: 'Add a service or other item' }).fill(text);
  await page.getByRole('listbox').getByRole('option', { name: option }).first().click();
};

// Journey 6 and the exit of Phase 6: the invoice of a visit, a part payment, then the rest.
test('from the visit to the last payment', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  const { services: [exam, second] } = await visitToBill(run, 'Maria Lopez');
  const rosa = await joinAs(browser, page, links.receptionist);
  await openTab(rosa, 'Money');
  await expect(rosa.getByRole('link', { name: /Waiting for an invoice/ })).toContainText('1');
  await expect(rosa.getByText('Collected today')).toHaveCount(0); // the totals are not for reception
  await sound(rosa);
  await openFromMenu(rosa, 'Billing');
  await heading(rosa, 'To do');
  await sound(rosa);
  await rosa.getByRole('button', { name: /Make invoice for Maria Lopez/ }).click();

  // ---- The booked service and what was done, with totals while typing.
  await heading(rosa, 'Draft invoice');
  await expect(rosa.getByRole('group', { name: exam })).toBeVisible();
  await expect(rosa.getByRole('group', { name: second }).getByLabel('Quantity')).toHaveValue('2');
  const total = rosa.locator('dd.total');
  await expect(total).toHaveText('$115.00'); // 50 + 10% tax + 2 x 30
  await rosa.getByRole('group', { name: second }).getByLabel('Discount').fill('5%');
  await expect(total).toHaveText('$112.00');
  await add(rosa, 'Toothbrush', /Add “Toothbrush”/);
  await rosa.getByRole('group', { name: 'Toothbrush' }).getByLabel('Price').fill('4.505');
  await rosa.getByRole('button', { name: 'Save draft' }).click();
  await expect(rosa.getByText('Please check this entry.').or(rosa.getByRole('group', { name: 'Toothbrush' }).locator('.error')).first()).toBeVisible();
  await rosa.getByRole('group', { name: 'Toothbrush' }).getByLabel('Price').fill('4.50');
  await expect(total).toHaveText('$116.50');
  await sound(rosa);

  // ---- More than the limit is not for reception, also not as a lower price.
  await rosa.getByRole('group', { name: exam }).getByLabel('Price').fill('25');
  await rosa.getByRole('button', { name: 'Save draft' }).click();
  await expect(rosa.getByText('A discount of more than 10 percent needs a manager')).toBeVisible();
  await rosa.getByRole('group', { name: exam }).getByLabel('Price').fill('50');
  await rosa.getByRole('button', { name: 'Issue', exact: true }).click();
  await expect(rosa.getByRole('dialog', { name: 'Issue this invoice?' })).toContainText('$116.50 for Maria Lopez');
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Issue invoice' }).click();
  await heading(rosa, 'Invoice INV-00001');
  await expect(rosa.getByRole('combobox', { name: 'Add a service or other item' })).toHaveCount(0);

  // ---- A part of it in cash, with change.
  await rosa.getByRole('button', { name: 'Take payment' }).click();
  const pay = rosa.getByRole('dialog', { name: 'Payment' });
  await expect(pay.getByLabel('Amount')).toHaveValue('116.50');
  await pay.getByLabel('Amount').fill('116.51');
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await expect(pay.locator('.error')).toBeVisible();
  await pay.getByLabel('Amount').fill('80');
  await pay.getByLabel('Cash received').fill('100');
  await expect(pay.getByRole('status')).toContainText('$20.00');
  await sound(rosa);
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await saved(rosa);
  await expect(rosa.getByText('Partly paid')).toBeVisible();
  await expect(rosa.getByRole('region', { name: 'Payment', exact: true })).toContainText('$36.50');
  await sound(rosa);
  await rosa.getByRole('link', { name: 'Print' }).click();
  await expect(rosa.getByRole('button', { name: 'Print' })).toBeVisible();
  await heading(rosa, 'Invoice INV-00001');
  await sound(rosa);

  // ---- A second invoice without a visit; the rest of both in one payment, from the patient's page.
  await rosa.goto('/billing/new');
  await rosa.getByLabel('Name, phone, patient number or identity number').fill('Maria');
  await rosa.getByRole('button', { name: /Maria Lopez/ }).click();
  await heading(rosa, 'Draft invoice');
  await rosa.getByRole('button', { name: 'Issue', exact: true }).click();
  await rosa.getByRole('dialog', { name: 'Issue this invoice?' }).getByRole('button', { name: 'Issue invoice' }).click();
  await expect(rosa.getByText('Add at least one line')).toBeVisible();
  await add(rosa, exam.slice(0, 6), exam);
  await issue(rosa);
  await rosa.getByRole('link', { name: 'Maria Lopez' }).click();
  await expect(rosa.getByRole('link', { name: 'To pay: $91.50' })).toBeVisible(); // on the banner
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Take payment' }).click();
  await pay.getByLabel('Amount').fill('50');
  await expect(pay.getByText('INV-00001: $36.50')).toBeVisible();
  await expect(pay.getByText('INV-00002: $13.50')).toBeVisible();
  await pay.getByLabel('Amount').fill('91.50');
  await pay.getByLabel('Paid by').selectOption('Card');
  await pay.getByLabel('Reference').fill('Slip 77');
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await heading(rosa, 'Receipt RCT-00002');
  await sound(rosa);
  await rosa.getByLabel('Receipt printer (80 mm)').check();
  await sound(rosa);
  await rosa.getByRole('link', { name: 'Back' }).click();
  await expect(rosa.getByText('To pay: $0.00').first()).toBeVisible();
  await expect(rosa.getByRole('link', { name: /^To pay: \$\d/ })).toHaveCount(0);
  await expect(rosa.getByRole('region', { name: 'Invoices' }).getByText('Paid', { exact: true })).toHaveCount(2);

  // ---- Reception counts its own drawer.
  await rosa.goto('/billing/collections');
  await expect(rosa.getByText('Only what you took yourself.')).toBeVisible();
  await expect(rosa.getByRole('table')).toContainText('$91.50');
  await sound(rosa);
  await rosa.goto('/billing/invoices');
  await expect(rosa.getByText('Everything is paid.')).toBeVisible();
  await rosa.getByRole('button', { name: 'All', exact: true }).click();
  await rosa.getByLabel('Invoice number, patient name or patient number').fill('00002');
  await expect(rosa.getByRole('row')).toHaveCount(2);
  await expect(rosa.getByRole('link', { name: 'INV-00002' })).toBeVisible();
  await sound(rosa);
});

test('the owner corrects, records expenses and reads the reports', async ({ page }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  const { patientId } = await visitToBill(run, 'Bo Noble');
  await page.goto('/settings/billing');
  await page.getByLabel('Text at the bottom of invoices').fill('Thank you for your visit');
  await page.locator('rc-billing-rules').getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await sound(page);

  await page.goto(`/patients/${patientId}/billing`);
  await page.getByRole('button', { name: /Make invoice for/ }).click();
  await issue(page);
  await page.getByRole('button', { name: 'Take payment' }).click();
  await page.getByRole('dialog', { name: 'Payment' }).getByRole('button', { name: 'Record payment' }).click();
  await saved(page);
  await expect(page.getByText('This invoice is settled.')).toBeVisible();

  // ---- One of the two was not done: a credit note, then the money back.
  await page.getByRole('button', { name: 'Credit note' }).click();
  const credit = page.getByRole('dialog', { name: 'Credit note' });
  await credit.getByRole('textbox').nth(1).fill('30');
  await credit.getByLabel('Reason').fill('Done only once');
  await sound(page);
  await credit.getByRole('button', { name: 'Issue credit note' }).click();
  await expect(page.getByRole('region', { name: 'Payment', exact: true })).toContainText('To give back: $30.00');
  await page.getByRole('button', { name: 'Give money back' }).click();
  const refund = page.getByRole('dialog', { name: 'Give money back' });
  await expect(refund.getByLabel('Amount')).toHaveValue('30.00');
  await refund.getByLabel('Reason').fill('Done only once');
  await sound(page);
  await refund.getByRole('button', { name: 'Record refund' }).click();
  await expect(page.getByText('This invoice is settled.')).toBeVisible();
  await expect(page.getByText(/^CN-00001/)).toBeVisible();
  await sound(page);

  // ---- A payment entered by mistake: open again.
  await page.getByRole('button', { name: /Undo payment: RCT-/ }).click();
  await page.getByRole('dialog', { name: 'Undo payment' }).getByLabel('Reason').fill('Wrong patient');
  await page.getByRole('dialog', { name: 'Undo payment' }).getByRole('button', { name: 'Undo payment' }).click();
  await expect(page.getByRole('region', { name: 'Payment', exact: true })).toContainText('To pay: $85.00');

  // ---- Expenses: reversed, not edited.
  await page.goto('/billing/expenses');
  for (const amount of ['999', '20.50']) {
    await page.getByRole('button', { name: 'Add expense' }).click();
    await page.getByRole('dialog', { name: 'Add expense' }).getByLabel('Amount').fill(amount);
    await page.getByRole('dialog', { name: 'Add expense' }).getByRole('button', { name: 'Save' }).click();
    await saved(page);
  }
  await page.getByRole('button', { name: 'Reverse: Rent, $999.00' }).click();
  await page.getByRole('dialog', { name: 'Reverse' }).getByRole('button', { name: 'Reverse' }).click();
  await expect(page.getByText('Reversed')).toBeVisible();
  await expect(page.getByText('Total $20.50')).toBeVisible();
  await sound(page);

  // ---- Reports: 110 invoiced without tax, less 30.
  await openFromMenu(page, 'Reports');
  await heading(page, 'Revenue');
  await expect(page.locator('dl').getByText('$80.00')).toBeVisible();
  await sound(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as CSV' }).click()]);
  expect(await readFile(await file.path(), 'utf8')).toContain('Revenue,,80.00');
  await openPage(page, 'Reports', 'Outstanding');
  await expect(page.getByRole('row', { name: /Bo Noble/ })).toContainText('$85.00');
  await sound(page);
  await openPage(page, 'Reports', 'Estimated profit');
  await expect(page.getByRole('row', { name: /^Total/ })).toContainText('$59.50');
  await sound(page);
  await page.goto('/');
  await openTab(page, 'Money');
  await expect(page.getByRole('link', { name: /Revenue today/ })).toContainText('$80.00');
  await expect(page.getByRole('link', { name: /Still to be paid/ })).toContainText('$85.00');
  await sound(page);
});
