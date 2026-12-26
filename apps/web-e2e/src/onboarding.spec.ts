import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { sound } from './helpers';

const PASSWORD = 'copper lantern drift';
const MAIL = process.env['MAIL_URL'] ?? 'http://localhost:8027';

/** What the authenticator app shows. */
function codeFor(secret: string): string {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The link in the newest email to this address, as a path. */
async function linkMailedTo(email: string, subject: string): Promise<string> {
  let link = '';
  await expect(async () => {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subject}"`)}`)).json();
    expect(messages.length).toBeGreaterThan(0);
    const { Text } = await (await fetch(`${MAIL}/api/v1/message/${messages[0].ID}`)).json();
    link = /https?:\/\/[^/\s]+(\/\S*#[\w-]+)/.exec(Text)?.[1] ?? '';
    expect(link).not.toBe('');
  }).toPass({ timeout: 15_000 });
  return link;
}
const signIn = async (page: Page, email: string, password: string) => {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
};
/** On a phone the navigation is behind the menu button. */
const openFromMenu = async (page: Page, link: string) => {
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('link', { name: link }).click();
};

/** Always runs in CI. On a developer's machine PLATFORM_TWO_STEP may be off. */
const setUpTwoStep = async (admin: Page) => {
  const setup = admin.getByRole('heading', { name: 'Set up two-step sign-in' });
  await expect(setup.or(admin.getByRole('heading', { level: 1, name: 'Overview' }))).toBeVisible();
  if (!process.env['CI'] && !(await setup.isVisible())) return;
  await expect(setup).toBeVisible();
  await sound(admin);
  await admin.getByText("Can't scan?").click();
  const secret = await admin.locator('rc-totp-setup code').innerText();
  await admin.getByLabel('Code').fill(codeFor(secret));
  await admin.getByRole('button', { name: 'Continue' }).click();
  await expect(admin.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(10);
  await sound(admin);
  await admin.getByRole('button', { name: 'I have saved them' }).click();
};

// Journeys 1 (first half) and 9 of docs 6.10.
test('a Super Admin adds a clinic, its owner gets in, and suspension closes it at once', async ({ page: admin, browser }) => {
  test.setTimeout(120_000);
  const run = randomUUID().slice(0, 8);
  const clinic = `Smile Dental ${run}`, owner = `olive-${run}@example.test`;

  // ---- The first Super Admin comes from the command line and must set up two-step sign-in.
  const out = execFileSync('node', ['tools/platform/create-admin.mjs', '--email', `root-${run}@team.rivecore.test`, '--name', 'Rita Root'], { cwd: workspaceRoot, encoding: 'utf8' });
  await admin.goto(new URL(/https?:\S+/.exec(out)?.[0] as string).href.replace(/^https?:\/\/[^/]+/, ''));
  await expect(admin.getByRole('heading', { name: 'Welcome to RiveCoreHealth' })).toBeVisible();
  await admin.getByLabel('New password').fill('short');
  await admin.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(admin.getByLabel('New password')).toBeFocused();
  await expect(admin.getByText('Use at least 12 characters.')).toBeVisible();
  await sound(admin);
  await admin.getByLabel('New password').fill(PASSWORD);
  await admin.getByRole('button', { name: 'Save and sign in' }).click();
  await setUpTwoStep(admin);
  await expect(admin.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  // The session survives a reload.
  await admin.reload();
  await expect(admin.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  // ---- Onboarding.
  await admin.goto('/platform/clinics/new');
  await admin.getByRole('button', { name: 'Add clinic and invite owner' }).click();
  await expect(admin.getByLabel('Clinic name')).toBeFocused();
  await admin.getByLabel('Clinic name').fill(clinic);
  await expect(admin.getByLabel('Web address')).toHaveValue(`smile-dental-${run}`);
  await admin.getByLabel('Web address').fill(`test-${run}`);
  await admin.getByLabel('Dental').check();
  await admin.getByRole('combobox', { name: 'Plan' }).selectOption('starter');
  await expect(admin.getByText('This plan does not include the module for: Dental.')).toBeVisible();
  await sound(admin);
  await admin.getByRole('combobox', { name: 'Plan' }).selectOption('clinic');
  await admin.getByRole('combobox', { name: 'Look' }).selectOption('forest');
  await admin.getByLabel('Currency').selectOption('USD');
  await admin.getByLabel('Full name').fill('Olive Owner');
  await admin.getByLabel('Email').fill(owner);
  await admin.getByRole('button', { name: 'Add clinic and invite owner' }).click();
  await expect(admin.getByRole('heading', { level: 1, name: clinic })).toBeVisible();
  await expect(admin.getByText(`Invitation sent to ${owner}`)).toBeVisible();
  await sound(admin);

  // ---- The owner accepts, on their own device.
  const device = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await device.newPage();
  await page.goto(await linkMailedTo(owner, 'You are invited'));
  await expect(page.getByRole('heading', { name: `Welcome to ${clinic}` })).toBeVisible();
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: `${clinic} is ready to set up` })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'forest');
  await sound(page);
  await page.getByRole('link', { name: 'My account: Olive Owner' }).click();
  await expect(page.getByText('This device')).toBeVisible();
  await sound(page);
  // The staff session opens nothing in the Super Admin console.
  await page.goto('/platform');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();

  // ---- Suspension reaches the owner's open app, and opens again.
  await admin.getByRole('button', { name: 'Set to Suspended' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Set to Suspended' }).click();
  await expect(dialog.getByText('Please fill this in.')).toBeVisible();
  await sound(admin);
  await dialog.getByLabel('Reason').fill('Not paid');
  await dialog.getByRole('button', { name: 'Set to Suspended' }).click();
  await expect(admin.getByText('Reason given: Not paid')).toBeVisible();
  await page.getByRole('link', { name: 'My account: Olive Owner' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: "This clinic's account is suspended" })).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  await admin.getByRole('button', { name: 'Set to Active' }).click();
  await dialog.getByLabel('Reason').fill('Paid');
  await dialog.getByRole('button', { name: 'Set to Active' }).click();
  await expect(admin.getByText('Status is now Active')).toBeVisible();

  // ---- A forgotten password.
  await signIn(page, owner, 'not my password');
  await expect(page.getByText('Incorrect email or password')).toBeVisible();
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  await page.getByLabel('Email').fill(owner);
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByText('If this address has an account')).toBeVisible();
  const reset = await linkMailedTo(owner, 'Choose a new password');
  await page.goto(reset);
  await page.getByLabel('New password').fill('velvet anchor maple');
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await device.close();

  // ---- The rest of the console.
  for (const [link, heading] of [['Clinics', 'Clinics'], ['Plans', 'Plans'], ['Platform team', 'Platform team'], ['Activity', 'Activity']]) {
    await openFromMenu(admin, link);
    await expect(admin.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(admin.getByRole('table').getByRole('row').nth(1)).toBeVisible();
    await sound(admin);
  }
});

test('an old link and a page that needs sign-in explain themselves', async ({ page }) => {
  await page.goto(`/set-password#${'x'.repeat(43)}`);
  await expect(page.getByText('This link has expired or was already used.')).toBeVisible();
  await sound(page);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login\?returnUrl=%2Faccount$/);
});
