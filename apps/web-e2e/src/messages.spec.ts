import { expect, test } from '@playwright/test';
import { codeMailedTo, heading, joinAs, mailed, newAdmin, newClinic, openClinicFor, openFromMenu, openTab, saved, sound } from './helpers';

// What a clinic sends with, set in the console; and staff who sign in with a code by email.
test('the Super Admin sets up email and WhatsApp for a clinic; staff sign in with a code', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const run = await newClinic(page), { admin } = await newAdmin(browser, page, run);
  await openFromMenu(admin, 'Clinics');
  await admin.getByLabel('Search by name').fill(`Test ${run}`);
  await admin.getByRole('link', { name: `Test ${run}` }).click();
  await openTab(admin, 'Messages');
  const mail = admin.getByRole('region', { name: 'Email', exact: true }), whatsapp = admin.getByRole('region', { name: 'WhatsApp', exact: true });
  await expect(mail.getByText('On', { exact: true })).toBeVisible();
  await expect(whatsapp.getByText('Off', { exact: true })).toBeVisible();
  await sound(admin);

  // ---- A service needs its key; the key is not shown again.
  await mail.getByLabel('Service').selectOption({ label: 'Brevo' });
  await mail.getByLabel('Sender address').fill('hello@smile.test');
  await mail.getByRole('button', { name: 'Save email settings' }).click();
  await expect(mail.getByText('Enter the key or password of this service')).toBeVisible();
  await mail.getByLabel('API key').fill('a-key-of-brevo-9876');
  await mail.getByRole('button', { name: 'Save email settings' }).click();
  await saved(admin);
  await expect(mail.getByText('Saved, ends in 9876.', { exact: false })).toBeVisible();
  await expect(mail.getByLabel('API key')).toHaveValue('');
  // ---- An own mail server, here the one that catches everything; and a test through it.
  await mail.getByLabel('Service').selectOption({ label: 'Other (SMTP)' });
  await mail.getByLabel('Server').fill('localhost');
  await mail.getByLabel('Port').fill(new URL(process.env['SMTP_URL'] ?? 'smtp://localhost:1027').port);
  await mail.getByLabel('Password', { exact: false }).last().fill('no matter');
  await mail.getByRole('button', { name: 'Save email settings' }).click();
  await saved(admin);
  await expect(mail.getByText('Saved. Leave empty to keep it.')).toBeVisible();
  await mail.getByRole('button', { name: 'Send a test' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Send a test email' });
  await dialog.getByLabel('To').fill(`rita-${run}@example.test`);
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByText('The service took the message.', { exact: false })).toBeVisible();
  await sound(admin);
  await dialog.getByRole('button', { name: 'Close' }).last().click();

  // ---- WhatsApp says next to the field what is wrong.
  await whatsapp.getByLabel('Send the same messages by WhatsApp').check();
  await whatsapp.getByLabel('Phone number ID').fill('+1 555');
  await whatsapp.getByLabel('Permanent access token').fill('a-token-of-meta-5432');
  await whatsapp.getByLabel('Country code').fill('91');
  await whatsapp.getByLabel('Booked').fill('visit_booked');
  await whatsapp.getByRole('button', { name: 'Save WhatsApp settings' }).click();
  await expect(whatsapp.getByText('The phone number ID has digits only.', { exact: false })).toBeVisible();
  await whatsapp.getByLabel('Phone number ID').fill('123456789012');
  await whatsapp.getByRole('button', { name: 'Save WhatsApp settings' }).click();
  await saved(admin);
  await expect(whatsapp.getByText('On', { exact: true })).toBeVisible();
  await sound(admin);

  // ---- The clinic can now ask patients whether they agree. Booked and confirmed: an email each, from the clinic's address.
  const rosa = await joinAs(browser, page, (await openClinicFor(run)).receptionist), maria = `maria-${run}@example.test`;
  await rosa.getByRole('main').getByRole('link', { name: 'Book appointment' }).click();
  await heading(rosa, 'New appointment');
  await rosa.getByRole('link', { name: 'Register a new patient' }).click();
  await rosa.getByLabel('Full name').fill('Maria Lopez');
  await rosa.getByLabel('Sex').selectOption('Female');
  await rosa.getByLabel('Date of birth').fill('1990-05-01');
  await rosa.getByLabel('Phone').first().fill('98765 43210');
  await rosa.getByLabel('Email').fill(maria);
  const agreed = rosa.getByLabel('Agreed to messages by WhatsApp on this number');
  await expect(agreed).not.toBeChecked();
  await agreed.check();
  await sound(rosa);
  await rosa.getByRole('button', { name: 'Register patient' }).click();
  await heading(rosa, 'New appointment');
  await rosa.getByLabel('Service').selectOption({ index: 1 });
  await rosa.getByRole('group', { name: 'Dr Dana Dentist' }).getByRole('button').nth(1).click();
  await rosa.getByRole('button', { name: 'Book appointment' }).click();
  expect(await mailed(maria, 'Your appointment is booked')).toBe('hello@smile.test');
  await rosa.getByRole('button', { name: 'Confirmed by phone' }).click();
  expect(await mailed(maria, 'Your appointment is confirmed')).toBe('hello@smile.test');
  const email = `owner-${run}@example.test`;

  // ---- A code by email instead of the password, from the clinic's own mail server.
  const other = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize() })).newPage();
  await other.goto('/login');
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Email me a code instead' }).click();
  await heading(other, 'Sign in with a code');
  await sound(other);
  await expect(other.getByLabel('Email')).toHaveValue(email);
  await other.getByRole('button', { name: 'Email me a code' }).click();
  await expect(other.getByRole('button', { name: /^New code in \d+ s$/ })).toBeDisabled();
  await other.getByLabel('Code').fill('000000');
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other.getByText('This code is not right, or it is too old.', { exact: false }).first()).toBeVisible();
  await sound(other);
  await other.getByLabel('Code').fill(await codeMailedTo(email));
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other).toHaveURL(/\/(start)?$/);
});
