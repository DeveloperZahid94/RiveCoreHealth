import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { heading, newAdmin, newClinic, openClinicFor, openPortal, openTab, saved, sound } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** The website of a dental clinic (docs 5.11): what visitors see, what the clinic chooses, what the platform offers. */
test('visitors find their way on the website', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug, services } = await openPortal(run, { prices: true });
  const errors: string[] = [];
  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  visitor.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await visitor.goto(`/c/${slug}`);
  await heading(visitor, 'A better smile begins here.');
  for (const name of ['Dental services', 'Precision technology', 'Smile transformation', 'Find us']) await expect(visitor.getByRole('heading', { name })).toBeAttached();
  await sound(visitor);

  // Search, before and after, and the picture's own controls
  await visitor.getByRole('button', { name: 'Find a treatment' }).click();
  await visitor.getByRole('searchbox', { name: 'Find a treatment' }).fill(services[0]);
  await expect(visitor.getByRole('heading', { name: services[0], exact: true })).toBeVisible();
  await visitor.getByRole('slider').fill('20');
  await expect(visitor.locator('.compare')).toHaveAttribute('style', /20%/);
  await sound(visitor);
  await visitor.setViewportSize({ width: 320, height: 640 }); // 400% zoom
  await visitor.getByRole('button', { name: 'Menu' }).click();
  await sound(visitor);
  await visitor.getByRole('navigation').getByRole('link', { name: 'Sign in' }).first().click();
  await heading(visitor, 'Sign in');
  await sound(visitor);
  await visitor.goto(`/c/${slug}`);
  await visitor.getByRole('link', { name: `Book: ${services[0]}` }).click();
  await expect(visitor.getByText('Step 2 of 4:')).toBeVisible(); // the service is chosen already
  await expect(visitor.getByText(services[0], { exact: true }).last()).toBeAttached();
  expect(errors).toEqual([]);
});

test('the 3D scenes start, and leaving them leaves nothing behind', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Drawn by the processor here, which is slow; once is enough.');
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug } = await openPortal(run);
  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage(), errors: string[] = [];
  visitor.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await visitor.addInitScript(() => sessionStorage.setItem('rc-3d', 'always'));
  await visitor.goto(`/c/${slug}`);
  await expect(visitor.locator('rc-scene.live').first()).toBeVisible({ timeout: 40_000 });
  await visitor.getByRole('navigation').getByRole('link', { name: 'Sign in' }).first().click();
  await expect(visitor.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('the clinic chooses a template and writes its own words', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug } = await openPortal(run);
  await page.goto('/settings/website');
  await heading(page, 'Website');
  await expect(page.getByRole('radio', { name: /Signature Dental/ })).toBeChecked();
  await sound(page);
  await page.getByRole('radio', { name: /Midnight Dental/ }).check();
  await openTab(page, 'Pictures');
  await page.getByLabel('Add pictures').first().setInputFiles({ name: 'desk.png', mimeType: 'image/png', buffer: PNG });
  await page.getByLabel('What the picture shows').fill('Our front desk');
  await sound(page);
  await openTab(page, 'Content');
  const part = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Edit First screen' }).click();
  await part.getByLabel('Headline').fill('Smile, Springfield');
  await sound(page);
  await part.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('switch', { name: 'Show Team' }).uncheck();
  await page.getByRole('button', { name: 'Text with a picture' }).click();
  await part.getByLabel('Heading').fill('Come and see us');
  await part.getByRole('button', { name: 'Choose a picture' }).click();
  await page.getByRole('button', { name: 'Choose picture Our front desk' }).click();
  await sound(page);
  await part.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Move Come and see us up' }).click();
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);

  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  await visitor.goto(`/c/${slug}`);
  await heading(visitor, 'Smile, Springfield');
  await expect(visitor.locator('rc-portal-frame')).toHaveAttribute('data-look', 'midnight');
  await expect(visitor.getByRole('heading', { name: 'Our team' })).toHaveCount(0);
  await expect(visitor.getByRole('heading', { name: 'Come and see us' })).toBeAttached();
  await visitor.getByRole('img', { name: 'Our front desk' }).scrollIntoViewIfNeeded();
  await expect(visitor.getByRole('img', { name: 'Our front desk' })).toBeVisible();
  // The logo of the application leads there too.
  await expect(page.getByRole('link', { name: /RiveCoreHealth.*website/ })).toHaveAttribute('href', `/c/${slug}`);
  await sound(visitor);
  await visitor.goto(`/c/${slug}/book`);
  await expect(visitor.getByText('Step 1 of 4:')).toBeVisible();
  await sound(visitor); // booking wears the same colours

  await openTab(page, 'Design and colours');
  await page.getByRole('radio', { name: /Simple/ }).check();
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  const other = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  await other.goto(`/c/${slug}`);
  await heading(other, 'Smile, Springfield');
  await expect(other.locator('rc-scene')).toHaveCount(0);
  await sound(other);
});

test('the platform makes a template and gives it to a clinic', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug } = await openPortal(run);
  const { admin } = await newAdmin(browser, page, run);
  await admin.goto('/platform/templates');
  await heading(admin, 'Website templates');
  await expect(admin.getByRole('heading', { name: 'Fresh Dental' })).toBeVisible();
  await sound(admin);
  await admin.getByRole('button', { name: 'Copy Fresh Dental' }).click();
  const code = `test_${run.replace(/\d/g, (d) => 'ghijklmnop'[+d])}`;
  await admin.getByLabel('Code').fill(code);
  await admin.getByLabel('Template name').fill(`Test ${run}`);
  await admin.getByLabel('Headline').fill('Only for you');
  await admin.getByLabel('Clinics can choose this template').uncheck();
  await sound(admin);
  await admin.getByRole('button', { name: 'Save' }).click();
  await saved(admin);

  await admin.goto('/platform/clinics');
  await admin.getByLabel('Search by name').fill(run);
  await admin.getByRole('link', { name: `Test ${run}` }).click();
  await openTab(admin, 'Profile and website');
  await admin.getByLabel('Template', { exact: true }).selectOption(code);
  await admin.getByRole('button', { name: 'Give this template' }).click();
  await saved(admin);
  await expect(admin.getByLabel('Template', { exact: true })).toHaveValue(code);
  await sound(admin);
  await page.goto(`/c/${slug}`);
  await heading(page, 'Only for you');

  // The platform writes the website for the clinic.
  await admin.getByRole('link', { name: 'Edit the website' }).click();
  await openTab(admin, 'Content');
  await admin.getByRole('button', { name: 'Edit First screen' }).click();
  await admin.getByRole('dialog').getByLabel('Headline').fill('Written for you');
  await admin.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await sound(admin);
  await admin.getByRole('button', { name: 'Save' }).click();
  await saved(admin);
  // This visitor's browser keeps the old one for a minute; somebody new sees it at once.
  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  await visitor.goto(`/c/${slug}`);
  await heading(visitor, 'Written for you');
});

test('the clinic prints a poster with the code of its website', async ({ page }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  await page.goto('/settings/poster');
  await heading(page, 'QR poster');
  await expect(page.getByText('The code leads to a page that is not open yet.')).toBeVisible();
  const { slug } = await openPortal(run);
  await page.goto('/settings/website');
  await page.getByRole('main').getByRole('link', { name: 'QR poster' }).last().click();
  await heading(page, 'QR poster');
  const poster = page.getByRole('img', { name: new RegExp(`opens .*/c/${slug}$`) });
  await expect(poster).toBeVisible();
  await expect(page.getByText('The code leads to a page that is not open yet.')).toHaveCount(0);
  const before = await poster.getAttribute('src');
  await page.getByLabel('Headline').fill('Scan me for a brighter smile');
  await page.getByText('Violet', { exact: true }).click();
  await expect(poster).not.toHaveAttribute('src', before ?? '');
  await sound(page);
  const saves = async (button: string, name: string, start: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
    expect(file.suggestedFilename()).toBe(name);
    expect(readFileSync(await file.path()).toString('latin1').slice(0, start.length)).toBe(start);
  };
  await saves('Download poster (PDF)', `poster-${slug}.pdf`, '%PDF-1.4');
  await saves('Download only the code', `qr-${slug}.png`, '\x89PNG');
});

test('the clinic chooses the colour of its prescriptions, and the poster starts with it', async ({ page }) => {
  test.slow();
  await openClinicFor(await newClinic(page));
  await page.goto('/settings/prescriptions');
  await heading(page, 'Prescription design');
  await page.getByText('Forest', { exact: true }).click();
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  await page.goto('/settings/poster');
  await expect(page.getByRole('radio', { name: 'Forest' })).toBeChecked();
});
