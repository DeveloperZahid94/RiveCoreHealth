import { expect, type Page, test } from '@playwright/test';
import { heading, joinAs, newClinic, openClinicFor, openFromMenu, prescriptionToDispense, saved, sound } from './helpers';

test.use({ actionTimeout: 15_000 });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** Chooses an item from the list, as somebody who types does. */
const find = async (page: Page, text: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name: 'Add an item' }).first().fill(text);
  await page.getByRole('listbox').getByRole('option', { name: option }).first().click();
};

// Journey 5: the pharmacist dispenses, stock falls, the invoice line appears. Then the counter.
test('from the prescription to the paid medicine', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page), links = await openClinicFor(run);
  await prescriptionToDispense(run, 'Maria Lopez');
  const phil = await joinAs(browser, page, links.pharmacist);
  await expect(phil.getByRole('link', { name: /Prescriptions to hand out/ })).toContainText('1');
  await sound(phil);
  await openFromMenu(phil, 'Pharmacy');
  await heading(phil, 'To hand out');
  await sound(phil);
  await phil.getByRole('link', { name: /Prepare: Maria Lopez/ }).click();

  // ---- What was prescribed is chosen, from the batch that expires first.
  await heading(phil, 'Maria Lopez');
  const line = phil.getByRole('region', { name: /Amoxil/ });
  await expect(line.getByText('1 capsule, by mouth, 3 times a day, for 7 days')).toBeVisible();
  await expect(line.getByLabel('Give', { exact: true })).toHaveValue(/.+/);
  await expect(line.getByLabel('Batch')).toHaveValue('');
  await expect(line.getByLabel('Quantity')).toHaveValue('21');
  await expect(phil.getByText('$10.50')).toBeVisible();
  await line.getByLabel('Quantity').fill('99');
  await phil.getByRole('button', { name: 'Hand out and make invoice' }).click();
  await expect(line.getByText('There is not that much')).toBeVisible();
  await sound(phil);
  await line.getByLabel('Quantity').fill('15');
  await expect(line.getByLabel('Nothing more will be given')).toBeVisible();
  await phil.getByRole('button', { name: 'Hand out and make invoice' }).click();

  // ---- Two batches, a label for each, and the invoice.
  await heading(phil, 'Handed out');
  await expect(phil.getByRole('row', { name: /A1/ })).toContainText('10 capsules');
  await expect(phil.getByRole('row', { name: /A2/ })).toContainText('5 capsules');
  await sound(phil);
  await phil.getByRole('link', { name: 'Labels' }).click();
  await expect(phil.getByRole('article').first()).toContainText('After a meal');
  await sound(phil);
  await phil.getByRole('link', { name: 'Back' }).click();
  await phil.getByRole('link', { name: /^Invoice INV-00001/ }).click();
  await heading(phil, 'Invoice INV-00001');
  await expect(phil.getByRole('region', { name: 'Payment', exact: true })).toContainText('$7.50');
  await sound(phil);

  // ---- The rest stays on the list.
  await openFromMenu(phil, 'Pharmacy');
  await expect(phil.getByText('Partly handed out')).toBeVisible();
  await phil.getByRole('link', { name: /Prepare: Maria Lopez/ }).click();
  await expect(phil.getByText('6 of 21 still to give')).toBeVisible();
  await phil.getByLabel('Give', { exact: true }).selectOption('Not now');
  await phil.getByText('Give something else').click();
  await find(phil, 'parac', /Paracet/);
  await expect(phil.getByText('This is not what was prescribed.')).toBeVisible();
  await phil.getByRole('button', { name: 'Hand out and make invoice' }).click();
  await expect(phil.getByText('Please fill in this field.').or(phil.locator('.error')).first()).toBeVisible();
  await sound(phil);

  // ---- Stock fell.
  phil.once('dialog', (d) => void d.accept()); // the chosen substitute is not saved
  await openFromMenu(phil, 'Stock');
  await heading(phil, 'Stock');
  await expect(phil.getByRole('row', { name: /Amoxil/ })).toContainText('45 capsules');
  await sound(phil);
  await phil.getByRole('link', { name: /Amoxil/ }).click();
  await expect(phil.getByRole('row', { name: /Handed out/ })).toHaveCount(2);
  await sound(phil);

  // ---- At the counter: two scans, cash, change.
  await phil.goto('/pharmacy/sale');
  const scan = phil.getByRole('combobox', { name: 'Add an item' });
  for (const n of ['1', '2']) {
    await scan.fill('4006381333931');
    await scan.press('Enter');
    await expect(phil.getByRole('group', { name: /Paracet/ }).getByLabel('Quantity')).toHaveValue(n);
  }
  await phil.getByRole('group', { name: /Paracet/ }).getByLabel('Quantity').fill('20');
  await phil.getByLabel('Received').fill('5');
  await expect(phil.getByText('$3.00')).toBeVisible();
  await sound(phil);
  await find(phil, 'amox', /Amoxil/);
  await phil.getByRole('button', { name: 'Complete sale' }).click();
  await expect(phil.getByText('Only on prescription')).toBeVisible();
  await phil.getByRole('button', { name: /Remove Amoxil/ }).click();
  await phil.getByRole('button', { name: 'Complete sale' }).click();
  await heading(phil, 'Handed out');
  await expect(phil.getByText('Counter customer')).toBeVisible();

  // ---- Some of it comes back.
  await phil.getByRole('button', { name: 'Take back' }).click();
  const back = phil.getByRole('dialog', { name: 'Take back' });
  await back.getByRole('textbox').first().fill('5');
  await back.getByLabel('Reason').fill('Not needed');
  await sound(phil);
  await back.getByRole('button', { name: 'Take back' }).click();
  await saved(phil);
  await expect(phil.getByRole('row', { name: /Paracet/ })).toContainText('5');
  await phil.getByRole('link', { name: 'Receipt' }).click();
  await expect(phil.getByText('$2.00').first()).toBeVisible();
  await phil.goto('/pharmacy/given');
  await expect(phil.getByRole('row')).toHaveCount(3);
  await sound(phil);
});

// Journey 7: buying, receiving, moving, counting, and what the reports say.
test('from the order to the count', async ({ page }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  await page.goto('/inventory/suppliers');
  await page.getByRole('button', { name: 'Add a supplier' }).click();
  await page.getByRole('dialog', { name: 'Add a supplier' }).getByLabel('Name').fill('Medi Supply');
  await page.getByRole('dialog', { name: 'Add a supplier' }).getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Add a place' }).click();
  await page.getByRole('dialog', { name: 'Add a place' }).getByLabel('Name').fill('Store room');
  await page.getByRole('dialog', { name: 'Add a place' }).getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /Store room/ })).toBeVisible();
  await sound(page);

  await page.goto('/inventory/items');
  await page.getByRole('button', { name: 'Add an item' }).click();
  const item = page.getByRole('dialog', { name: 'Add an item' });
  await item.getByLabel('Kind').selectOption('Consumable');
  await item.getByLabel('Name', { exact: false }).first().fill('Nitrile gloves');
  await item.getByLabel('Counted in').fill('pairs');
  await item.getByLabel('In one pack').fill('50');
  await item.getByLabel('Price of one').fill('0.30');
  await item.getByLabel('Order again at').fill('60');
  await sound(page);
  await item.getByRole('button', { name: 'Save' }).click();
  await saved(page);

  // ---- An order, from draft to delivery.
  await page.goto('/inventory/orders/new');
  await page.getByLabel('Supplier').selectOption('Medi Supply');
  await find(page, 'nitri', /Nitrile gloves/);
  await expect(page.getByLabel('Quantity')).toBeFocused();
  await page.getByLabel('Quantity').fill('100');
  await expect(page.getByText('2 packs of 50')).toBeVisible();
  await page.getByLabel('Line cost').fill('12.50');
  await sound(page);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Approve' }).click();
  await saved(page);
  await expect(page.getByRole('heading', { level: 1, name: /^Order PO/ })).toBeVisible();
  await sound(page);
  await page.getByRole('link', { name: 'Receive a delivery' }).click();
  await expect(page.getByLabel('Quantity')).toHaveValue('100');
  await page.getByLabel('Quantity').fill('80');
  await page.getByLabel('Batch').fill('G7');
  await page.getByLabel('Expires').fill(day(400));
  await sound(page);
  await page.getByRole('button', { name: 'Put into stock' }).click();
  await heading(page, 'Delivery');
  await sound(page);
  await page.goto('/inventory/orders');
  await expect(page.getByText('Partly delivered')).toBeVisible();
  await sound(page);

  // ---- Some go to the store room, some were damaged, the rest is counted.
  await page.goto('/inventory/change');
  await page.getByLabel('To', { exact: false }).last().selectOption('Store room').catch(() => page.locator('select[formcontrolname=to]').selectOption('Store room'));
  await find(page, 'glov', /Nitrile gloves/);
  await page.getByLabel('Quantity').fill('30');
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await heading(page, 'Transfer');
  await page.goto('/inventory/change');
  await page.getByLabel('What happened?').selectOption('Stock count');
  await find(page, 'glov', /Nitrile gloves/);
  await expect(page.getByText('G7, should be 50')).toBeVisible();
  await page.getByLabel('Counted').fill('45');
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await heading(page, 'Correction: Stock count');
  await page.goto('/inventory/documents');
  await expect(page.getByRole('row')).toHaveCount(4);
  await sound(page);
  await page.goto('/inventory/stock');
  await expect(page.getByRole('row', { name: /Nitrile gloves/ })).toContainText('75 pairs');
  await page.getByRole('button', { name: /^Low/ }).click();
  await expect(page.getByText('Nothing found.')).toBeVisible();

  // ---- Reports and rules.
  await openFromMenu(page, 'Reports');
  for (const [name, text] of [['Stock value', '$11.72'], ['Expiry', 'Nothing in this time.'], ['Stock movement', '-5'], ['Purchases', 'Medi Supply'], ['Pharmacy sales', '$0.00'], ['Controlled register', 'Nothing in this time.']]) {
    await page.getByRole('link', { name, exact: true }).click();
    await heading(page, name);
    await expect(page.getByText(text).or(page.getByRole('cell', { name: text })).first()).toBeVisible();
    await sound(page);
  }
  await page.goto('/settings/stock');
  await page.getByLabel('Email in the morning').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await sound(page);
});
