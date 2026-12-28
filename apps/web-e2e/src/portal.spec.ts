import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { accessible, codeMailedTo, heading, joinAs, newClinic, noSideScroll, openClinicFor, openPortal, saved, sound } from './helpers';

const TIME = /^\d\d:\d\d$/;
/** Choose the last one: the first can pass while the test is on its way to it. */
const times = (page: Page) => page.getByRole('button', { name: TIME });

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
  await p.getByRole('radio', { name: new RegExp(service) }).check();
  await p.getByRole('button', { name: 'Next' }).click();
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
  await p.getByRole('radio', { name: new RegExp(services[0]) }).check();
  await sound(p);
  await p.getByRole('button', { name: 'Next' }).click();
  await expect(times(p).first()).toBeVisible();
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
  await expect(p.getByText('Is everything right?')).toBeVisible();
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
