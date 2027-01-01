import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('the bare address is the website of one clinic for visitors, and the work area for staff', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug } = await openPortal(run);
  // What the web server does with its setting HOME_CLINIC.
  const serve = async (p: typeof page) => p.route((url) => url.pathname === '/' || url.pathname === '/login', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replace('name="rc-home" content=""', `name="rc-home" content="${slug}"`) });
  });
  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  await serve(visitor);
  await visitor.goto('/');
  await heading(visitor, 'A better smile begins here.');
  await expect(visitor).toHaveURL(new RegExp(`/c/${slug}$`));
  await visitor.getByRole('link', { name: 'For clinic staff' }).click();
  await heading(visitor, 'Sign in');
  await expect(visitor).toHaveURL(/\/login$/);
  await sound(visitor);
  await visitor.getByRole('link', { name: /See the website/ }).click();
  await heading(visitor, 'A better smile begins here.');

  await serve(page);
  await page.goto('/');
  await heading(page, 'Today');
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

test('the clinic shows photos and videos of its work, and visitors choose light or dark', async ({ page, browser }) => {
  test.slow();
  const run = await newClinic(page);
  await openClinicFor(run);
  const { slug } = await openPortal(run);
  const picture = (name: string) => ({ name: `${name}.webp`, mimeType: 'image/webp', buffer: readFileSync(join(__dirname, `../../web/public/c/site/${name}.webp`)) });
  await page.goto('/settings/website');
  await openTab(page, 'Our work');
  await expect(page.getByText('Nothing here yet.')).toBeVisible();
  const add = page.getByLabel('Add photos or videos');
  await add.setInputFiles({ name: 'notes.mp4', mimeType: 'video/mp4', buffer: Buffer.from('This is not a video at all.') });
  await expect(page.getByRole('alert')).toBeVisible();
  await add.setInputFiles([picture('smile'), picture('scan')]);
  await expect(page.getByLabel('What it shows')).toHaveCount(2);
  await add.setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: readFileSync(join(__dirname, 'clip.mp4')) });
  await expect(page.getByLabel('What it shows')).toHaveCount(3);
  await page.getByLabel('What it shows').nth(0).fill('Whitening in one visit');
  await page.getByLabel('What it shows').nth(1).fill('Our scanner');
  await page.getByLabel('What it shows').nth(2).fill('A look around');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Show A look around earlier' }).click();
  await sound(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);

  const visitor = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage(), errors: string[] = [];
  visitor.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await visitor.goto(`/c/${slug}`);
  await heading(visitor, 'A better smile begins here.');
  const work = visitor.locator('rc-site-work');
  await work.scrollIntoViewIfNeeded();
  await expect(work.locator('.tile')).toHaveCount(3);
  await expect(work.locator('.tile').nth(1)).toHaveAccessibleName(/A look around/);
  await sound(visitor);
  await work.getByRole('button', { name: 'Videos' }).click();
  await expect(work.locator('.tile')).toHaveCount(1);
  await work.getByRole('button', { name: 'All', exact: true }).click();
  await work.getByRole('button', { name: /Whitening in one visit/ }).click();
  const viewer = visitor.getByRole('dialog', { name: 'Our work, enlarged' });
  await expect(viewer.getByRole('img', { name: 'Whitening in one visit' })).toBeVisible();
  await sound(visitor);
  await visitor.keyboard.press('ArrowRight');
  await expect(viewer.locator('video')).toHaveAttribute('src', /pictures/);
  await viewer.getByRole('button', { name: 'Next' }).click();
  await expect(viewer.getByRole('img', { name: 'Our scanner' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toBeHidden();
  await expect(visitor.getByRole('heading', { name: 'Good care starts with listening' })).toBeAttached();

  // Dark stays on this device: also after a new start, when booking and when signing in. Every look has its own dark colours.
  const scheme = (mode: string) => expect(visitor.locator('rc-portal-frame')).toHaveCSS('color-scheme', mode);
  await visitor.getByRole('button', { name: 'Dark colours' }).click();
  await scheme('dark');
  for (const look of ['mint', 'rose', 'midnight', 'pearl']) {
    await visitor.locator('rc-portal-frame').evaluate((frame, l) => frame.setAttribute('data-look', l), look);
    await sound(visitor);
  }
  for (const next of ['book', 'login']) {
    await visitor.goto(`/c/${slug}/${next}`);
    await scheme('dark');
    await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();
    await sound(visitor);
  }
  await visitor.getByRole('button', { name: 'Light colours' }).click();
  await expect(visitor.locator('html')).toHaveCSS('color-scheme', 'light');
  await sound(visitor);
  expect(errors.filter((e) => !/media|video/i.test(e))).toEqual([]);

  // Taken off the page again.
  await page.getByRole('button', { name: 'Take off the page: Our scanner' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await saved(page);
  const other = await (await browser.newContext({ ...test.info().project.use, storageState: undefined })).newPage();
  await other.goto(`/c/${slug}`);
  await expect(other.locator('rc-site-work .tile')).toHaveCount(2);
});

test('the clinic area is as good in the dark', async ({ page }, info) => {
  test.slow();
  await openClinicFor(await newClinic(page));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (info.project.name === 'mobile-chrome') await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Dark colours' }).click();
  for (const path of ['/', '/appointments', '/patients', '/billing', '/pharmacy', '/inventory', '/reports', '/settings', '/settings/website', '/settings/prescriptions', '/settings/poster', '/account', '/help']) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await sound(page);
    });
  }
});
