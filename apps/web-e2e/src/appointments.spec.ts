import { expect, type Page, test } from '@playwright/test';
import { heading, linkMailedTo, newClinic, openClinic, openFromMenu, openPage, PASSWORD, saved, sendReminder, sound } from './helpers';

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Appointments' }).getByRole('link', { name }).click();
const panel = (page: Page) => page.getByRole('region', { name: 'Appointment', exact: true });

// The exit of Phase 4 on the screen: register, book, move, remind, check in, see.
test('a day at the front desk', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const run = await newClinic(page);
  const device = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), reducedMotion: 'reduce' });
  const rosa = await device.newPage();
  await rosa.goto(await openClinic(run));
  await rosa.getByLabel('New password').fill(PASSWORD);
  await rosa.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(rosa.getByRole('heading', { name: 'No appointments today' })).toBeVisible();
  await sound(rosa);

  // ---- Somebody new calls: registered in the middle of the booking.
  await rosa.getByRole('main').getByRole('link', { name: 'Book appointment' }).click();
  await heading(rosa, 'New appointment');
  await rosa.getByRole('link', { name: 'Register a new patient' }).click();
  await rosa.getByLabel('Full name').fill('Maria Lopez');
  await rosa.getByLabel('Sex').selectOption('Female');
  await rosa.getByLabel('Date of birth').fill('1990-05-01');
  await rosa.getByLabel('Phone').first().fill('+1 555 010 2030');
  await rosa.getByLabel('Email').fill(`maria-${run}@example.test`);
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await heading(rosa, 'New appointment');
  await expect(rosa.getByText('Maria Lopez')).toBeVisible();
  await rosa.getByRole('button', { name: 'Book appointment' }).click();
  await expect(rosa.getByText('Choose a time.')).toBeVisible();
  await rosa.getByLabel('Service').selectOption({ index: 1 });
  const times = rosa.getByRole('group', { name: 'Dr Dana Dentist' });
  await times.getByRole('button').nth(1).click();
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Book appointment' }).click();
  await expect(panel(rosa).getByRole('heading', { name: 'Maria Lopez' })).toBeVisible();
  await expect(panel(rosa).getByText('Booked', { exact: true }).first()).toBeVisible();
  await rosa.getByRole('button', { name: 'Dismiss' }).last().click();
  await sound(rosa);

  // ---- The owner has the calendar open and sees what happens at the desk without reloading.
  await openFromMenu(page, 'Appointments');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('button', { name: /Maria Lopez/ })).toContainText('Booked');
  await sound(page);

  // ---- Moved; the patient gets a reminder and says yes. Opening the link alone confirms nothing.
  await panel(rosa).getByRole('button', { name: 'Move', exact: true }).click();
  await panel(rosa).getByRole('group', { name: 'Dr Dana Dentist' }).getByRole('button').first().click();
  await sound(rosa);
  await panel(rosa).getByRole('button', { name: 'Move to this time' }).click();
  await saved(rosa);
  await sendReminder(run);
  const visitor = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), reducedMotion: 'reduce' });
  const maria = await visitor.newPage();
  await maria.goto(await linkMailedTo(`maria-${run}@example.test`, 'Reminder: your appointment'));
  await expect(maria.getByRole('button', { name: 'I will come' })).toBeVisible();
  await sound(maria);
  await expect(panel(rosa).getByText('Booked', { exact: true }).first()).toBeVisible();
  await maria.getByRole('button', { name: 'I will come' }).click();
  await expect(maria.getByText('Thank you.')).toBeVisible();
  await expect(panel(rosa).getByText('Confirmed', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Maria Lopez/ })).toContainText('Confirmed');
  await maria.goto('/visit#wrong');
  await maria.reload(); // only the part after # changed
  await expect(maria.getByText('This link does not work.')).toBeVisible();
  await visitor.close();

  // ---- She arrives, and somebody without an appointment too.
  await panel(rosa).getByRole('button', { name: 'Check in' }).click();
  await expect(rosa.getByText('Token 1 for Maria Lopez')).toBeVisible();
  await rosa.getByRole('dialog', { name: 'Prepare: Maria Lopez' }).getByRole('button', { name: 'Later' }).click();
  await rosa.getByRole('button', { name: 'Dismiss' }).last().click();
  await expect(page.getByRole('button', { name: /Maria Lopez/ })).toContainText('Arrived');
  await tab(rosa, 'Queue');
  await rosa.getByRole('link', { name: 'Walk-in' }).click();
  await rosa.getByRole('link', { name: 'Register a new patient' }).click();
  await rosa.getByLabel('Full name').fill('Omar Hassan');
  await rosa.getByLabel('Sex').selectOption('Male');
  await rosa.getByLabel('Date of birth').fill('1958-11-23');
  await rosa.getByLabel('Phone').first().fill('+1 555 010 4040');
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await heading(rosa, 'Walk-in');
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Give a token' }).click();
  await expect(rosa.getByText('Token 2 for Omar Hassan')).toBeVisible();
  await rosa.getByRole('dialog', { name: 'Prepare: Omar Hassan' }).getByRole('button', { name: 'Later' }).click();
  await rosa.getByRole('button', { name: 'Dismiss' }).last().click();

  // ---- The queue moves on one screen and is seen on the other.
  await tab(page, 'Queue');
  await expect(page.getByRole('region', { name: 'Waiting' }).getByRole('listitem')).toHaveCount(2);
  await rosa.getByRole('button', { name: 'Call next patient' }).click();
  await expect(rosa.getByRole('status').getByText('Token 1: Maria Lopez')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Called' }).getByText('Maria Lopez')).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Send in: Maria Lopez' }).click();
  await expect(rosa.getByRole('region', { name: 'With the practitioner' }).getByText('Maria Lopez')).toBeVisible();
  await page.getByRole('button', { name: 'Is finished: Maria Lopez' }).click();
  await expect(rosa.getByRole('region', { name: 'Finished' }).getByText('Maria Lopez')).toBeVisible();

  // ---- No email address: on the list to call. Then she is called, and it is over.
  await rosa.goto('/patients');
  await rosa.getByRole('link', { name: /Omar Hassan/ }).click();
  await rosa.getByRole('main').getByRole('link', { name: 'Appointments' }).click();
  await rosa.getByRole('link', { name: 'Book appointment' }).click();
  await rosa.getByLabel('Service').selectOption({ index: 1 });
  await times.getByRole('button').nth(2).click();
  await rosa.getByRole('button', { name: 'Book appointment' }).click();
  await expect(panel(rosa).getByRole('heading', { name: 'Omar Hassan' })).toBeVisible();
  await tab(rosa, 'To remind');
  await expect(rosa.getByRole('row', { name: /Omar Hassan/ })).toContainText('No email address');
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Will come: Omar Hassan' }).click();
  await expect(rosa.getByRole('heading', { name: 'Nobody to call' })).toBeVisible();

  // ---- A recall is planned on the record, found on its list, and cancelled with a reason.
  await rosa.goto('/patients');
  await rosa.getByRole('link', { name: /Omar Hassan/ }).click();
  await rosa.getByRole('main').getByRole('link', { name: 'Appointments' }).click();
  await rosa.getByRole('button', { name: 'Plan a recall' }).click();
  const dialog = rosa.getByRole('dialog');
  await dialog.getByLabel('Reason').fill('Yearly check-up');
  await sound(rosa);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await saved(rosa);
  await expect(rosa.getByText('Yearly check-up', { exact: true })).toBeVisible();
  await sound(rosa);
  await rosa.getByRole('region', { name: 'Planned' }).getByRole('link').click();
  await panel(rosa).getByRole('button', { name: 'Cancel appointment' }).click();
  await panel(rosa).getByRole('button', { name: 'Cancel appointment now' }).click();
  await expect(panel(rosa).getByText('Please fill this in.')).toBeVisible();
  await panel(rosa).getByLabel('Reason').fill('Patient asked');
  await panel(rosa).getByRole('button', { name: 'Cancel appointment now' }).click();
  await saved(rosa);
  await expect(panel(rosa).getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await tab(rosa, 'Recalls');
  await rosa.getByLabel('Due until').selectOption('Within a year');
  await expect(rosa.getByRole('row', { name: /Omar Hassan/ })).toContainText('Yearly check-up');
  await sound(rosa);
  await rosa.goto('/appointments/day-sheet');
  await expect(rosa.getByRole('row', { name: /Maria Lopez/ })).toBeVisible();
  await sound(rosa);
  await rosa.goto('/');
  await expect(rosa.getByRole('link', { name: /1\s*Arrived/ })).toBeVisible();
  await sound(rosa);
  await device.close();
});

test('the calendar by day, week and room, a taken time, and the booking settings', async ({ page }) => {
  test.setTimeout(120_000);
  const run = await newClinic(page);
  await openClinic(run);
  await page.goto('/patients/new?next=book');
  await page.getByLabel('Full name').fill('Nora Okafor');
  await page.getByLabel('Sex').selectOption('Female');
  await page.getByLabel('Date of birth').fill('2001-12-05');
  await page.getByLabel('Phone').first().fill('+1 555 010 7070');
  await page.getByRole('button', { name: 'Register patient' }).click();

  // ---- A time that is not offered can be typed. A second visit at the same time needs a decision.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const book = async () => {
    await page.getByLabel('Service').selectOption({ index: 1 });
    await page.getByText('Another time').click();
    await page.getByRole('textbox', { name: 'Date' }).fill(tomorrow);
    await page.getByRole('textbox', { name: 'Time' }).fill('10:00');
    await page.getByRole('button', { name: 'Book appointment' }).click();
  };
  await book();
  await expect(panel(page).getByRole('heading', { name: 'Nora Okafor' })).toBeVisible();
  await panel(page).getByRole('link', { name: 'Open patient record' }).click();
  await expect(page.getByText(/^Next appointment: .*10:00/)).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Appointments' }).click();
  await page.getByRole('link', { name: 'Book appointment' }).click();
  await book();
  await expect(page.getByRole('button', { name: 'Book it anyway' })).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Book it anyway' }).click();
  await expect(panel(page).getByText('Double-booked')).toBeVisible();

  // ---- Every view shows both, side by side.
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  for (const view of ['Day', 'Week']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.getByRole('button', { name: /10:00 Nora Okafor/ })).toHaveCount(2);
    await sound(page);
  }
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await page.getByLabel('By room').check();
  await expect(page.getByRole('heading', { name: 'Chair 1' })).toBeVisible();
  await page.getByLabel('By room').uncheck();
  await expect(page.getByRole('heading', { name: 'Dr Dana Dentist' })).toBeVisible();

  // ---- With the mouse: drag to another time, and it asks first.
  if (test.info().project.name !== 'mobile-chrome') {
    const block = page.getByRole('button', { name: /10:00 Nora Okafor/ }).first();
    await block.scrollIntoViewIfNeeded();
    await block.dragTo(page.locator('.col').first(), { sourcePosition: { x: 20, y: 5 }, targetPosition: { x: 20, y: 11 * 144 + 5 } });
    const ask = page.getByRole('dialog', { name: 'Move appointment' });
    await expect(ask.getByText(/Move Nora Okafor to .* 11:00/)).toBeVisible();
    await ask.getByRole('button', { name: 'Move' }).click();
    await saved(page);
    await expect(page.getByRole('button', { name: /11:00 Nora Okafor/ })).toHaveCount(1);
  }

  await openFromMenu(page, 'Settings');
  await openPage(page, 'Settings', 'Booking');
  await heading(page, 'Booking');
  await page.getByLabel('Times are offered every').selectOption('30 min');
  await page.getByLabel('2 days before').check();
  await page.getByLabel(/^After the day ends/).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.reload();
  await expect(page.getByLabel('2 days before')).toBeChecked();
  await sound(page);
});
