import { readFileSync } from 'node:fs';
import { type Browser, type BrowserContextOptions, type Download, expect, type Page, test } from '@playwright/test';
import { accessible, codeMailedTo, heading, joinAs, newClinic, noSideScroll, openClinicFor, openPortal, prescribe, saved, sound } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TIME = /^\d\d:\d\d$/;
/** Choose the last one: the first can pass while the test is on its way to it. */
const times = (page: Page) => page.getByRole('button', { name: TIME });

/** Everything to choose from is in sight (docs 5.3). */
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);

/** A clinic with an open portal, and a patient's own browser on its page. */
async function start(page: Page, browser: Browser, settings: object = {}, options: BrowserContextOptions = {}) {
  const run = await newClinic(page);
  const people = await openClinicFor(run);
  const { slug, services } = await openPortal(run, settings);
  const patient = await (await browser.newContext({ ...test.info().project.use, storageState: undefined, ...options })).newPage();
  return { run, people, slug, services, patient, email: `patient-${run}@example.test` };
}
async function chooseService(p: Page, slug: string, service: string) {
  await p.goto(`/c/${slug}/book`);
  await p.getByRole('button', { name: new RegExp(service) }).click();
  await expect(times(p).first()).toBeVisible();
}
async function enterCode(p: Page, email: string, before = 0) {
  await p.getByLabel('Email').fill(email);
  await expect(async () => {
    await p.getByRole('button', { name: 'Send me a code' }).click();
    await expect(p.getByLabel('Code')).toBeVisible({ timeout: 2000 }); // two codes need 30 seconds between them
  }).toPass({ timeout: 40_000 });
  await p.getByLabel('Code').fill(await codeMailedTo(email, before));
  await p.getByRole('button', { name: 'Continue' }).click();
}
async function fillIn(p: Page, name: string) {
  await p.getByLabel('Your full name').fill(name);
  await p.getByLabel('Date of birth').fill('1990-05-12');
  await p.getByLabel('Sex').selectOption('female');
  await p.getByLabel('Phone').fill('+1 555 0142');
  await p.getByRole('button', { name: 'Save and continue' }).click();
}
/** Whoever books is not a patient here. */
async function describeChild(p: Page, name: string) {
  await p.getByLabel('Who is the patient?').selectOption('child');
  await p.getByLabel('Full name of the patient').fill(name);
  await p.getByLabel('Date of birth').fill('2020-03-04');
  await p.getByLabel('Sex').selectOption('male');
  await p.getByLabel('Your full name').fill('Nora Portal');
  await p.getByLabel('Phone').fill('+1 555 0142');
  await sound(p);
  await p.getByRole('button', { name: 'Save and continue' }).click();
}

test('a new patient books, moves and cancels online', async ({ page, browser }) => {
  test.slow();
  const { slug, services, patient: p, email } = await start(page, browser, { cancelHours: 0 });
  await p.goto(`/c/${slug}`);
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(p.getByText('Please come ten minutes early.')).toBeVisible();
  await sound(p);

  // What and when
  await p.getByRole('link', { name: 'Book an appointment' }).first().click();
  await expect(p.getByText('Step 1 of 4:')).toBeVisible();
  await fits(p);
  await sound(p);
  await p.getByRole('button', { name: new RegExp(services[0]) }).click();
  await expect(times(p).first()).toBeVisible();
  await fits(p);
  await sound(p);
  await times(p).last().click();

  // Who: no account before this
  await expect(p.getByText('Kept for you:')).toBeVisible();
  await sound(p);
  await enterCode(p, email);
  await expect(p.getByLabel('Your full name')).toBeVisible();
  await sound(p);
  // The phone's back button goes one step back, and nothing is lost.
  await p.goBack();
  await expect(p.getByText('Step 2 of 4:')).toBeVisible();
  await p.goForward();
  await fillIn(p, 'Nora Portal');

  // Confirm
  await expect(p.getByText('Step 4 of 4:')).toBeVisible();
  await fits(p);
  await p.getByRole('button', { name: 'Add a note' }).click();
  await p.getByLabel('Note for the clinic').fill('First visit');
  await sound(p);
  await p.getByRole('button', { name: 'Book now' }).click();
  await heading(p, 'Your appointment is booked');
  await sound(p);
  const calendar = p.waitForEvent('download');
  await p.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await calendar).suggestedFilename()).toBe('appointment.ics');

  // Another time
  await p.getByRole('link', { name: 'See my visits' }).click();
  await heading(p, 'My visits');
  await expect(p.getByText('Nora Portal')).toBeVisible();
  await sound(p);
  await p.getByRole('link', { name: 'Change the time' }).click();
  await heading(p, 'Change the time');
  await p.getByRole('button', { name: 'Later days' }).click();
  await expect(times(p).first()).toBeVisible();
  await sound(p);
  await times(p).last().click();
  await p.getByRole('button', { name: 'Change to this time' }).click();
  await heading(p, 'My visits');
  await expect(p.getByText('The time is changed.')).toBeVisible();
  await p.getByRole('button', { name: 'Cancel the visit' }).click();
  await sound(p);
  await p.getByRole('button', { name: 'Yes, cancel' }).click();
  await expect(p.getByText('No visit planned')).toBeVisible();

  // Their own record, made just now, is theirs to see.
  await p.getByRole('link', { name: 'Records' }).click();
  await expect(p.getByText('No prescriptions')).toBeVisible();
  await sound(p);
});

test('somebody books for a child, and a lost time loses nothing else', async ({ page, browser }) => {
  test.slow();
  // In Safari a page with a service worker does not see the answer this test makes up below.
  const { slug, services, patient: p, email } = await start(page, browser, {}, { serviceWorkers: 'block' });
  await p.clock.install();
  await chooseService(p, slug, services[0]);
  // Another person was faster. That only one can get a time is tested at the database.
  const wanted = await times(p).last().innerText();
  await p.route('**/hold', (route) => route.fulfill({ status: 409, json: { error: { code: 'slot_taken', message: 'Somebody else has just taken this time. Please choose another.', requestId: 'test' } } }), { times: 1 });
  await p.getByRole('button', { name: wanted, exact: true }).click();
  await expect(p.getByRole('alert')).toContainText('just taken');
  await expect(p.getByText('Step 2 of 4:')).toBeVisible();
  await times(p).last().click();
  await expect(p.getByText('Kept for you:')).toBeVisible();

  // Five minutes are over while the patient looks for their email.
  // A minute before that they can ask for more time.
  await p.clock.fastForward('04:10');
  await p.getByRole('button', { name: 'Keep it five minutes longer' }).click();
  await expect(p.getByText(/Kept for you: [45]:/)).toBeVisible();
  await p.clock.fastForward('05:05');
  await expect(p.getByText('Step 2 of 4:')).toBeVisible();
  await expect(p.getByRole('alert')).toContainText('five minutes');
  await sound(p);
  await times(p).last().click();
  await enterCode(p, email);
  await describeChild(p, 'Lilo Portal');
  await p.getByRole('button', { name: 'Book now' }).click();
  await heading(p, 'Your appointment is booked');
  await expect(p.getByText('Lilo Portal')).toBeVisible();
});

test('a patient keeps the prescription and X-ray of a visit', async ({ page, browser }) => {
  test.slow();
  const { run, slug, services, patient: p, email, people } = await start(page, browser);
  await chooseService(p, slug, services[0]);
  await times(p).last().click();
  await enterCode(p, email);
  await fillIn(p, 'Nora Portal');
  await p.getByRole('button', { name: 'Book now' }).click();
  await heading(p, 'Your appointment is booked');
  await prescribe(run, 'Nora Portal');

  // Reception adds two files, one of them for the clinic only.
  const desk = await joinAs(browser, page, people.receptionist), box = desk.getByRole('dialog');
  await desk.goto('/patients');
  await desk.getByRole('searchbox').first().fill('Nora');
  await desk.getByRole('link', { name: /Nora Portal/ }).first().click();
  await desk.getByRole('link', { name: 'Documents' }).click();
  for (const [name, share] of [['Plan for the insurance', true], ['Only for the clinic', false]] as const) {
    await desk.getByRole('button', { name: 'Add document' }).click();
    await box.getByLabel('File').setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: PNG });
    await box.getByLabel('Category').selectOption('insurance');
    if (share) await box.getByLabel('The patient can see and download it online').check();
    await sound(desk);
    await box.getByRole('button', { name: 'Save' }).click();
    await saved(desk);
  }

  // Right on "My page", because the code is still fresh.
  await p.goto(`/c/${slug}/overview`);
  await heading(p, 'Hello Nora');
  await expect(p.getByText('Paracetamol 500 mg')).toBeVisible();
  await expect(p.getByText('Plan for the insurance')).toBeVisible();
  await expect(p.getByText('Only for the clinic')).toHaveCount(0);
  await sound(p);
  const keep = async (name: RegExp) => (await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name }).click()]))[0];
  const nameOf = (file: Download) => file.suggestedFilename().replaceAll('_', ' '); // Safari's engine on Linux writes each space as _
  const rx = await keep(/^Download Prescription/);
  expect(nameOf(rx)).toMatch(/^Prescription RX-\d+\.pdf$/);
  expect(readFileSync(await rx.path()).subarray(0, 8).toString()).toBe('%PDF-1.4');
  expect(nameOf(await keep(/^Download Plan/))).toBe('Plan for the insurance.png');
  await p.getByRole('button', { name: 'View Plan for the insurance' }).click();
  await expect(p.getByRole('img', { name: 'Plan for the insurance' })).toBeVisible();
  await sound(p);
  await p.getByRole('button', { name: 'Close' }).click();

  // The visit has a page of its own.
  await p.getByRole('link', { name: 'Details and changes' }).click();
  await heading(p, services[0]);
  await expect(p.getByRole('heading', { name: 'From this visit' })).toBeVisible();
  await sound(p);
  await p.getByRole('link', { name: 'Records' }).click();
  await p.getByRole('link', { name: /^View the prescription/ }).click();
  await heading(p, 'Prescription RX-00001');
  await sound(p);
  expect(nameOf(await keep(/^Download PDF$/))).toBe('Prescription RX-00001.pdf');

  // Signed in with one patient: from the time straight to the last step, and back to the patient with a tap.
  await chooseService(p, slug, services[0]);
  await times(p).last().click();
  await expect(p.getByText('Step 4 of 4:')).toBeVisible();
  await expect(p.getByRole('definition').filter({ hasText: 'Nora Portal' })).toBeVisible();
  await p.getByRole('list', { name: 'Steps of the booking' }).getByRole('button', { name: /Patient/ }).click();
  await expect(p.getByText('Step 3 of 4:')).toBeVisible();
  await expect(p.getByRole('button', { name: 'Somebody else' })).toBeVisible();
  await sound(p);
});

test('the clinic answers a request and opens the record', async ({ page, browser }) => {
  test.slow();
  const { slug, services, patient: p, email, people } = await start(page, browser, { approval: true, prices: true });
  await chooseService(p, slug, services[0]);
  await times(p).last().click();
  await enterCode(p, email);
  await describeChild(p, 'Rita Request');
  await p.getByRole('button', { name: 'Send the request' }).click();
  await heading(p, 'Your request is with the clinic');
  await p.getByRole('link', { name: 'Records' }).click();
  await expect(p.getByText('Not open yet')).toBeVisible();
  await sound(p);

  const desk = await joinAs(browser, page, people.receptionist);
  await desk.getByRole('link', { name: 'Open', exact: true }).first().click();
  await heading(desk, 'From the patient portal');
  await expect(desk.getByRole('heading', { name: 'Requests to answer' })).toBeVisible();
  await sound(desk);
  await desk.getByRole('button', { name: 'Accept: Rita Request' }).click();
  await saved(desk);
  await desk.getByRole('button', { name: 'Identity checked: Rita Request' }).click();
  await sound(desk);
  await desk.getByRole('dialog').getByRole('button', { name: 'Identity checked' }).click();
  await saved(desk);
  await expect(desk.getByText('Nothing is waiting')).toBeVisible();

  await p.getByRole('link', { name: 'My visits' }).click();
  await expect(p.getByText('Booked', { exact: true })).toBeVisible();
  await p.getByRole('link', { name: 'Records' }).click();
  await expect(p.getByText('No prescriptions')).toBeVisible();
  await sound(p);
  await p.getByRole('link', { name: 'My details' }).click();
  await expect(p.getByLabel('Phone')).toHaveValue('+1 555 0142');
  await sound(p);

  // A returning patient needs only a code.
  await p.getByRole('button', { name: 'Sign out', exact: true }).click();
  await heading(p, 'Sign in');
  await accessible(p);
  await enterCode(p, email, 1);
  await heading(p, 'Hello Nora');
  await sound(p);
  await p.getByRole('link', { name: 'My visits' }).first().click();
  await heading(p, 'My visits');
  await expect(p.getByText('Rita Request')).toBeVisible();
});

test('the clinic sets up its portal and the waiting-room screen', async ({ page, browser }) => {
  const { people } = await start(page, browser);
  await page.goto('/settings/portal');
  await heading(page, 'Patient portal');
  await sound(page);
  await page.getByLabel('Shortest notice, in hours').fill('4');
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);

  const desk = await joinAs(browser, page, people.receptionist);
  await desk.goto('/appointments/queue');
  await desk.getByRole('button', { name: 'Waiting-room screen' }).click();
  await desk.getByRole('button', { name: 'Create an address' }).click();
  const address = await desk.getByLabel('Address').inputValue();
  await sound(desk);
  const screen = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
  await screen.goto(new URL(address).pathname + new URL(address).hash);
  await expect(screen.getByText('Please wait')).toBeVisible();
  await noSideScroll(screen);
  await accessible(screen);
});
