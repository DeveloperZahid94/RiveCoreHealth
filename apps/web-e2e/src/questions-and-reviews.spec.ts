import { type Browser, expect, type Page, test } from '@playwright/test';
import { codeMailedTo, heading, newClinic, openClinicFor, openPage, openPortal, saved, sound, visitDone } from './helpers';

// A mistake shows at once, not after the whole time of the test.
test.use({ actionTimeout: 15_000 });

const TIME = /^\d\d:\d\d$/;
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
const visitor = async (browser: Browser) => (await browser.newContext({ ...test.info().project.use, storageState: undefined, serviceWorkers: 'block' })).newPage();

test('a clinic asks its own questions, and shows a review after it allowed it', async ({ page, browser }) => {
  test.setTimeout(200_000);
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug, services } = await openPortal(run), email = `patient-${run}@example.test`;

  // ---- The clinic adds a step.
  await page.goto('/settings');
  await openPage(page, 'Settings', 'Booking questions');
  await heading(page, 'Booking questions');
  await sound(page);
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Please check the marked fields.')).toBeVisible();
  await page.getByLabel('Name of the step').fill('Your visit');
  const questions = page.getByRole('group', { name: /^Step: (Your visit|New step)$/ }).getByRole('listitem');
  await questions.first().getByLabel('Question').fill('Is it your first visit?');
  await questions.first().getByLabel('Answer', { exact: true }).selectOption({ label: 'Yes or no' });
  await questions.first().getByLabel('Must be answered').check();
  await page.getByRole('button', { name: 'Add question' }).click();
  await questions.nth(1).getByLabel('Question').fill('Which language do you prefer?');
  await questions.nth(1).getByLabel('Answer', { exact: true }).selectOption({ label: 'One from a list' });
  await questions.nth(1).getByLabel('Answers to choose from').fill('English\nSpanish');
  await expect(page.getByRole('list', { name: 'Steps of the booking' })).toContainText('Your visit');
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.reload();
  await page.getByRole('list', { name: 'Steps of the booking' }).getByRole('button', { name: 'Your visit' }).click();
  await expect(questions.nth(1).getByLabel('Question')).toHaveValue('Which language do you prefer?');

  // ---- A patient answers them.
  const p = await visitor(browser);
  await p.goto(`/c/${slug}/book`);
  await expect(p.getByText('Step 1 of 5:')).toBeVisible();
  await sound(p);
  await p.getByRole('button', { name: new RegExp(services[0]) }).click();
  await p.getByRole('button', { name: TIME }).last().click();
  await p.getByLabel('Email').fill(email);
  await p.getByRole('button', { name: 'Send me a code' }).click();
  await p.getByLabel('Code').fill(await codeMailedTo(email));
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByLabel('Your full name').fill('Nora Portal');
  await p.getByLabel('Date of birth').fill('1990-05-12');
  await p.getByLabel('Sex').selectOption('female');
  await p.getByLabel('Phone').fill('+1 555 0142');
  await p.getByRole('button', { name: 'Save and continue' }).click();
  await heading(p, 'Step 4 of 5: Your visit');
  await fits(p);
  await p.getByRole('button', { name: 'Next' }).click();
  await expect(p.getByText('Please fill this in.')).toBeVisible();
  await sound(p);
  await p.getByRole('group', { name: 'Is it your first visit?' }).getByRole('button', { name: 'Yes' }).click();
  await p.getByRole('button', { name: 'Spanish' }).click();
  await p.getByRole('button', { name: 'Next' }).click();
  await expect(p.getByText('Step 5 of 5:')).toBeVisible();
  await expect(p.getByText('Which language do you prefer?')).toBeVisible();
  await fits(p);
  await sound(p);
  await p.getByRole('button', { name: 'Book now' }).click();
  await heading(p, 'Your appointment is booked');

  // ---- After the visit the patient writes a review.
  await p.goto(`/c/${slug}/visits/${await visitDone(run)}`);
  await expect(p.getByRole('heading', { name: 'How was your visit?' })).toBeVisible();
  await p.getByRole('button', { name: 'Send review' }).click();
  await expect(p.getByText('Please choose the stars.')).toBeVisible();
  await p.getByRole('radio', { name: '5 stars' }).check({ force: true });
  await p.getByLabel('What would you tell others?').fill('Kind people, and no waiting.');
  await p.getByLabel('Show my first name').check();
  await sound(p);
  await p.getByRole('button', { name: 'Send review' }).click();
  await expect(p.getByText('The clinic looks at your review before it appears.')).toBeVisible();
  await sound(p);

  // ---- The clinic allows it, and only then it is on the website.
  await page.goto('/');
  await expect(page.getByText('Reviews to look at: 1')).toBeVisible();
  await page.getByRole('link', { name: 'Open reviews' }).click();
  await expect(page.getByText('Kind people, and no waiting.')).toBeVisible();
  await sound(page);
  const site = await visitor(browser);
  await site.goto(`/c/${slug}`);
  await expect(site.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(site.getByText('Kind people, and no waiting.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Put on the website' }).click();
  const dialog = page.getByRole('dialog', { name: 'Put on the website' });
  await dialog.getByLabel('Your answer').fill('Thank you!');
  await sound(page);
  await dialog.getByRole('button', { name: 'Put on the website' }).click();
  await saved(page);
  await expect(page.getByRole('listitem').getByText('On the website', { exact: true })).toBeVisible();
  const later = await visitor(browser);
  await later.goto(`/c/${slug}`);
  const review = later.getByRole('listitem').filter({ hasText: 'Kind people, and no waiting.' });
  await expect(review).toContainText('Nora P.');
  await expect(review).toContainText('Thank you!');
  await sound(later);
});

test('a clinic rewrites and removes the steps and questions that are there from the start', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug, services } = await openPortal(run), email = `patient-${run}@example.test`;
  await page.goto('/settings/questions');
  const flow = page.getByRole('list', { name: 'Steps of the booking' }), step = (name: string) => flow.getByRole('button', { name: new RegExp(`\\b${name}`) });

  // Other words, one question less, and one that has to stay.
  await step('Patient').click();
  await expect(page.getByRole('group', { name: 'Step: Patient' })).toBeVisible(); // or the words go to the step that was open
  await page.getByLabel('Name of the step').fill('You');
  await page.getByLabel('Heading on the page').fill('Tell us about yourself');
  await page.getByLabel('Question: name').fill('Name on your ID card');
  await page.getByRole('button', { name: 'Remove: Sex' }).click();
  await expect(page.getByRole('button', { name: 'Put back: Sex' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Remove: / })).toHaveCount(0);
  await sound(page);
  await step('Confirm').click();
  await page.getByRole('button', { name: 'Remove: Note for the clinic' }).click();
  // The whole step "Service".
  await step('Service').click();
  await sound(page);
  await page.getByRole('button', { name: 'Remove step' }).click();
  await step('Time').click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Please check the marked fields.')).toBeVisible();
  await page.getByLabel('Service for every online booking').selectOption({ label: services[0] }); // it opened the step with the gap
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);

  const p = await visitor(browser);
  await p.goto(`/c/${slug}/book`);
  await heading(p, 'Step 1 of 3: When?');
  await expect(p.getByRole('button', { name: 'Back' })).toHaveCount(0);
  await expect(p.getByText(services[0], { exact: true })).toBeVisible();
  await sound(p);
  await p.getByRole('button', { name: TIME }).last().click();
  await heading(p, 'Step 2 of 3: Tell us about yourself');
  await p.getByLabel('Email').fill(email);
  await p.getByRole('button', { name: 'Send me a code' }).click();
  await p.getByLabel('Code').fill(await codeMailedTo(email));
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByLabel('Name on your ID card').fill('Nora Patient');
  await p.getByLabel('Date of birth').fill('1990-05-01');
  await p.getByLabel('Phone').fill('+1 555 010 2030');
  await expect(p.getByLabel('Sex')).toHaveCount(0);
  await fits(p);
  await sound(p);
  await p.getByRole('button', { name: 'Save and continue' }).click();
  await heading(p, 'Step 3 of 3: Check and book');
  await expect(p.getByRole('button', { name: 'Add a note' })).toHaveCount(0);
  await p.getByRole('button', { name: 'Book now' }).click();
  await heading(p, 'Your appointment is booked');

  // And all of it back.
  await page.getByRole('button', { name: 'Back to standard' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  const other = await visitor(browser);
  await other.goto(`/c/${slug}/book`);
  await heading(other, 'Step 1 of 4: What do you need?');
});
