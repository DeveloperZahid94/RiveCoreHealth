import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { heading, joinAs, modules, newClinic, openClinicFor, openFromMenu, openPage, openTab, saved, sound } from './helpers';

// Chromium brings a camera that shows a test picture. WebKit has none here: then a word why.
test.use({ actionTimeout: 15_000, launchOptions: ({ browserName }, use) => use(browserName === 'chromium' ? { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } : {}) });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = async (context: BrowserContext, latitude: number) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude, longitude: -74.006, accuracy: 10 });
};
/** From the page in front to one of the pages about the team. */
const teamPage = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Team' }).getByRole('link', { name }).click();
  await heading(page, name);
};
const checkIn = async (page: Page, hasCamera: boolean) => {
  const dialog = page.getByRole('dialog', { name: 'Check in for today' });
  await expect(dialog).toContainText('deleted after 90 days');
  await sound(page);
  await dialog.getByRole('button', { name: 'Check in' }).click();
  await expect(dialog.getByText('Take a picture and allow the location, or write why not')).toBeVisible();
  await dialog.getByLabel('I understand and agree').check();
  await expect(dialog.getByText('Location found, exact to 10 m')).toBeVisible();
  if (hasCamera) {
    await dialog.getByRole('button', { name: 'Take picture' }).click();
    await expect(dialog.getByRole('img', { name: 'The picture you took' })).toBeVisible();
  } else await dialog.getByLabel('Why without a picture or location?').fill('No camera here');
  await sound(page);
  await dialog.getByRole('button', { name: 'Check in' }).click();
  await expect(page.getByRole('banner').getByRole('button', { name: /^Check out/ })).toBeVisible();
};
const start = async (page: Page, browser: Browser) => {
  const run = await newClinic(page, 'multi_branch'), links = await openClinicFor(run);
  await modules(run, 'expenses', 'attendance', 'payroll');
  await page.goto('/team');
  await heading(page, 'Who is here');
  return { run, rosa: () => joinAs(browser, page, links.receptionist) };
};

test('what the clinic spends: paid, paid in part, reversed, every month', async ({ page }) => {
  test.setTimeout(120_000);
  await newClinic(page, 'multi_branch');
  await page.goto('/billing/expenses'); // the address of before
  await heading(page, 'Expenses');
  const dialog = page.getByRole('dialog', { name: 'Add expense' });
  for (const [amount, category] of [['999', 'Rent'], ['20.50', 'Supplies']]) {
    await page.getByRole('button', { name: 'Add expense' }).click();
    await dialog.getByLabel('Amount').fill(amount);
    await dialog.getByLabel('Category').selectOption({ label: category });
    await sound(page);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('button', { name: 'Add expense' }).click();
  await dialog.getByLabel('Amount').fill('300');
  await dialog.getByRole('button', { name: 'Paid in part' }).click();
  await dialog.getByLabel('Paid now').fill('100');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('$1,319.50')).toBeVisible();
  await expect(page.getByRole('cell', { name: /\$200\.00 to pay/ })).toBeVisible();
  await sound(page);

  // ---- A mistake is reversed, never edited.
  await page.getByRole('button', { name: 'Open Rent, $999.00' }).click();
  await sound(page);
  await page.getByRole('dialog').getByText('Entered by mistake?').click();
  await page.getByLabel('Reason').fill('Entered twice');
  await sound(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Reverse this expense' }).click();
  await expect(page.getByRole('dialog').getByText('Reversed').first()).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('$320.50')).toBeVisible();
  for (const name of ['Repeating', 'Payees and categories', 'Overview']) {
    await page.getByRole('navigation', { name: 'Expenses' }).getByRole('link', { name }).click();
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    await sound(page);
  }
});

test('from the first check-in to the salary', async ({ page, browser, browserName }) => {
  test.setTimeout(240_000);
  const { rosa: join } = await start(page, browser);
  await expect(page.getByText('Nobody checks in here yet')).toBeVisible();
  await sound(page);

  // ---- Who takes part, and where the branch is.
  await teamPage(page, 'People');
  await page.getByRole('button', { name: /^Edit Rosa/ }).click();
  await sound(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByText('Several times a day')).toBeVisible();
  await sound(page);
  await teamPage(page, 'Rules');
  await sound(page);
  await openTab(page, 'Branch locations');
  await page.getByRole('button', { name: /^Edit / }).first().click();
  await page.getByLabel('Latitude').fill('40.7128');
  await page.getByLabel('Longitude').fill('-74.0060');
  await sound(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await sound(page);
  await openTab(page, 'Kinds of leave');
  await expect(page.getByRole('row', { name: /Annual leave/ })).toBeVisible();
  await sound(page);
  await teamPage(page, 'Who is here');

  // ---- She is asked right after signing in. The page of the owner follows by itself.
  const rosa = await join();
  await at(rosa.context(), 40.7129);
  await checkIn(rosa, browserName === 'chromium');
  await expect(page.getByRole('listitem').filter({ hasText: 'Here now' })).toContainText('1');
  await page.getByRole('button', { name: /^Photo and place of Rosa/ }).click();
  const facts = page.getByRole('dialog', { name: /^Rosa/ });
  await expect(facts.getByText(/At the branch \(\d m\)/)).toBeVisible();
  await expect(facts.getByRole('img', { name: 'Picture taken at the check-in' })).toHaveCount(browserName === 'chromium' ? 1 : 0);
  await sound(page);

  // ---- A manager corrects it, and she sees who did and why.
  await facts.getByRole('button', { name: 'Correct' }).click();
  const correct = page.getByRole('dialog', { name: 'Correct' });
  await sound(page);
  await correct.getByRole('button', { name: 'Save' }).click();
  await expect(correct.locator('.error').first()).toBeVisible();
  await correct.getByRole('button', { name: 'Cancel' }).click();
  // Every day counts until somebody rejects it.
  await facts.getByRole('button', { name: 'Reject this day' }).click();
  const reject = page.getByRole('dialog', { name: 'Reject this day' });
  await reject.getByLabel('Reason').fill('Not at the clinic');
  await sound(page);
  await reject.getByRole('button', { name: 'Reject this day' }).click();
  await expect(facts.getByText('This day does not count for attendance or salary.')).toBeVisible();
  await sound(page);
  await facts.getByRole('button', { name: 'Accept this day again' }).click();
  await expect(facts.getByRole('button', { name: 'Reject this day' })).toBeVisible();
  await facts.getByRole('button', { name: 'Close' }).click();

  // ---- Out from far away: written down as such.
  await rosa.context().setGeolocation({ latitude: 40.75, longitude: -74.006, accuracy: 10 });
  await rosa.getByRole('banner').getByRole('button', { name: /^Check out/ }).click();
  const out = rosa.getByRole('dialog', { name: 'Check out' });
  await expect(out.getByText('Location found')).toBeVisible();
  await out.getByRole('textbox').fill('Home visit');
  await out.getByRole('button', { name: 'Check out' }).click();
  await expect(rosa.getByRole('banner').getByRole('button', { name: 'Check in' })).toBeVisible();

  // ---- Her own time: calendar, a day, a request for leave.
  await openFromMenu(rosa, 'My time');
  await heading(rosa, 'My time');
  await expect(rosa.getByText('You are checked out').first()).toBeVisible();
  await sound(rosa);
  await rosa.locator('[aria-current="date"]').click();
  await expect(rosa.getByRole('dialog')).toContainText(/Away from the branch \(\d+ m\)/);
  await sound(rosa);
  await rosa.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await openTab(rosa, 'Holidays');
  await sound(rosa);
  await openTab(rosa, 'Leave');
  const day = inDays(40), nextYear = day.getUTCFullYear() > new Date().getUTCFullYear();
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  await rosa.getByRole('button', { name: 'Ask for leave' }).click();
  const ask = rosa.getByRole('dialog', { name: 'Ask for leave' });
  await ask.getByLabel('Kind of leave').selectOption({ label: 'Annual leave' });
  await ask.getByLabel('First day').fill(iso(day));
  await ask.getByLabel('Last day').fill(iso(day));
  await ask.getByLabel('Note').fill('A wedding');
  await sound(rosa);
  await ask.getByRole('button', { name: 'Send request' }).click();
  await saved(rosa);
  if (nextYear) await rosa.getByRole('tabpanel').getByRole('button', { name: 'Later' }).click();
  await expect(rosa.getByRole('row', { name: /A wedding/ })).toContainText('Waiting for an answer');
  await sound(rosa);

  // ---- Answered, and seen.
  await page.getByRole('link', { name: 'Answer them' }).click();
  await heading(page, 'Leave');
  await expect(page.getByText('A wedding')).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: /^Approve: Rosa/ }).click();
  await saved(page);
  await expect(page.getByText('No requests are waiting.')).toBeVisible();
  await rosa.reload();
  await openTab(rosa, 'Leave');
  if (nextYear) await rosa.getByRole('tabpanel').getByRole('button', { name: 'Later' }).click();
  await expect(rosa.getByRole('row', { name: /A wedding/ })).toContainText('Approved');

  // ---- A holiday, the month, and the person.
  await teamPage(page, 'Holidays');
  await page.getByRole('button', { name: 'Add holiday' }).click();
  const holiday = page.getByRole('dialog', { name: 'Add holiday' });
  await holiday.getByLabel('Day').fill(iso(inDays(60)));
  await holiday.getByLabel('Name').fill('Founders day');
  await sound(page);
  await holiday.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  if (inDays(60).getUTCFullYear() > new Date().getUTCFullYear()) await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('heading', { name: 'Founders day' })).toBeVisible();
  await sound(page);
  await teamPage(page, 'Month');
  await expect(page.getByRole('row', { name: /^Rosa/ })).toBeVisible();
  await sound(page);
  await page.getByRole('region').getByRole('link', { name: /^Rosa/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Rosa/ })).toBeVisible();
  await sound(page);
  for (const tab of ['Check-ins', /^Leave \d{4}/]) {
    await page.getByRole('tab', { name: tab }).click();
    await sound(page);
  }

  // ---- By the day, so that the sum is the same on every date: 100, with 25 bonus and 5 taken off.
  await teamPage(page, 'Salaries');
  await page.getByRole('button', { name: /^Set salary: Rosa/ }).click();
  const pay = page.getByRole('dialog', { name: /^Salary of Rosa/ });
  await pay.getByLabel('Paid by').selectOption({ label: 'Hour' });
  await pay.getByLabel('Amount for each').fill('60');
  await pay.getByRole('button', { name: 'Add addition' }).click();
  await pay.getByLabel('Name').fill('Bus');
  await pay.getByRole('group', { name: 'Added every month' }).getByLabel('Amount').fill('75');
  await sound(page);
  await pay.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.getByRole('button', { name: /^Open Rosa/ }).click();
  await sound(page);
  await page.getByRole('button', { name: 'Bonus, deduction or advance' }).click();
  const extra = page.getByRole('dialog', { name: /^This month only/ });
  await extra.getByLabel('Amount').fill('25');
  await sound(page);
  await extra.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await expect(page.getByRole('row', { name: /^Rosa/ }).first()).toContainText(/\$10[0-9]\.\d\d/); // and the minutes of this test
  await sound(page);
  await page.getByRole('button', { name: 'Approve salaries' }).click();
  await sound(page);
  await page.getByRole('dialog', { name: 'Approve salaries' }).getByRole('button', { name: 'Approve salaries' }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await sound(page);
  await page.getByRole('dialog', { name: 'Mark as paid' }).getByRole('button', { name: 'Mark as paid' }).click();
  await saved(page);
  await expect(page.getByRole('button', { name: 'Mark as paid' })).toBeHidden();
  await sound(page);

  await rosa.reload();
  await openTab(rosa, 'Payslips');
  await sound(rosa);
  await rosa.getByRole('link', { name: /^Open / }).click();
  await expect(rosa.getByRole('heading', { level: 1, name: /^Payslip / })).toBeVisible();
  await expect(rosa.getByRole('row', { name: /Bonus/ })).toContainText('$25.00');
  await sound(rosa);
  await openFromMenu(page, 'Expenses');
  await expect(page.getByRole('row', { name: /^Salaries/ })).toContainText('Paid');
  await rosa.context().close();

  // ---- The report: everybody, then her days.
  await openFromMenu(page, 'Reports');
  await openPage(page, 'Reports', 'Attendance');
  await heading(page, 'Attendance');
  await expect(page.getByRole('row', { name: /^Rosa/ })).toBeVisible();
  await sound(page);
  await page.getByLabel('Person').selectOption({ label: 'Rosa Reception' });
  await expect(page.getByRole('columnheader', { name: 'Late by' })).toBeAttached();
  await sound(page);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save as CSV' }).click();
  expect((await file).suggestedFilename()).toMatch(/^team-attendance-.*\.csv$/);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText(/ · Rosa Reception$/)).toBeVisible();
});

// On paper: the clinic, the days, the branch and the numbers. No menus, fields or buttons.
test('a printed report has only its data', async ({ page }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page, 'multi_branch');
  await openClinicFor(run);
  await modules(run, 'expenses', 'attendance', 'payroll');
  await page.setViewportSize({ width: 718, height: 1000 }); // A4 between its margins
  for (const at of ['revenue', 'outstanding', 'profit', 'appointments', 'patients', 'trends', 'branches', 'attendance', 'stock', 'expiry', 'movement', 'purchases', 'prescriptions', 'pharmacy', 'controlled'].map((r) => `/reports/${r}`).concat('/billing/collections', '/expenses/report')) {
    await page.emulateMedia({ media: 'screen' });
    await page.goto(at);
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.getByText(new RegExp(`^Test ${run} · `))).toBeVisible();
    expect(await page.locator('.rc-table').evaluateAll((all) => all.filter((x) => x.getBoundingClientRect().right > innerWidth + 1).length), `${at}: every column is on the page`).toBe(0);
    await expect(page.locator('input:visible, select:visible, button:visible, nav:visible, header:visible'), at).toHaveCount(0);
  }
});
