import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { workspaceRoot } from '@nx/devkit';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { addPatients, addPrescription, addTestClinic, addVisitToBill, finishVisit, giveModules, openTestClinic, openTestPortal, remindNow, writePrescription } from '../../../tools/db/test-data.mjs';

export const PASSWORD = 'copper lantern drift';
const MAIL = process.env['MAIL_URL'] ?? 'http://localhost:8027';
const SHOTS = process.env['SHOTS'];
let shot = 0;

/** The bars that stay in sight cover what is scrolled half under them. axe would call that a small target, although scrolling shows it whole. */
const barsStay = (page: Page, stay: boolean) =>
  page.evaluate((s) => document.querySelectorAll<HTMLElement>('rc-shell > header, .rc-thumb-bar, rc-portal-frame .dock').forEach((bar) => (bar.style.position = s ? '' : 'static')), stay);
export const accessible = async (page: Page) => {
  await barsStay(page, false);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  await barsStay(page, true);
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
};
export const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
/** A finished screen: accessible and no wider than the window. With SHOTS=<folder> it also saves a picture to look at. */
/** On a computer everything in a dialog is visible at once. */
const dialogFits = async (page: Page) => {
  if ((page.viewportSize()?.width ?? 0) < 1200) return;
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('dialog[open] .body')].map((b) => b.scrollHeight - b.clientHeight).filter((hidden) => hidden > 1))).toEqual([]);
};
export const sound = async (page: Page) => {
  await dialogFits(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${test.info().title.slice(0, 24).replace(/\W+/g, '-')}-${String(++shot).padStart(2, '0')}.png`, fullPage: true });
  await accessible(page);
  await noSideScroll(page);
};
/** The link in the newest email to this address, as a path. */
export async function linkMailedTo(email: string, subject: string): Promise<string> {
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
/** An email with this subject arrived; who it says it is from. */
export async function mailed(email: string, subject: string): Promise<string> {
  let from = '';
  await expect(async () => {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subject}"`)}`)).json();
    expect(messages.length).toBeGreaterThan(0);
    from = messages[0].From.Address;
  }).toPass({ timeout: 25_000 });
  return from;
}
/** On a phone the navigation is behind the menu button. */
export const openFromMenu = async (page: Page, link: string) => {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('link', { name: link }).click();
};
/** One part of a page with tabs. */
export const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
/** Another page of Settings or Reports: beside the page, or on a small screen behind the button that says where you are. */
export const openPage = async (page: Page, section: 'Settings' | 'Reports', name: string) => {
  const nav = page.getByRole('navigation', { name: section });
  const button = nav.getByRole('button');
  await expect(nav).toBeVisible();
  // The first page of the section may still be opening, which closes the list again.
  await expect(async () => {
    if ((await button.isVisible()) && (await button.getAttribute('aria-expanded')) === 'false') await button.click();
    await nav.getByRole('link', { name, exact: true }).click({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
};
/** The menu of Settings or Reports shows which page is open. */
export const pageIsMarked = async (page: Page, section: 'Settings' | 'Reports', name: string) => {
  const nav = page.getByRole('navigation', { name: section });
  const button = nav.getByRole('button');
  await expect(nav).toBeVisible();
  if (await button.isVisible()) await expect(button).toContainText(name);
  else {
    await expect(nav.getByRole('link', { name })).toBeInViewport({ ratio: 1 });
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
  }
};

const env = join(workspaceRoot, '.env');
if (existsSync(env)) process.loadEnvFile(env);

/** A new clinic, with its owner signed in. */
export const newClinic = async (page: Page, planCode?: string) => {
  const run = randomUUID().slice(0, 8);
  const token = await addTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, { run, planCode });
  await page.goto(`/set-password#${token}`);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: `Set up Test ${run}` })).toBeVisible();
  return run;
};
/** The same clinic, ready to work, with the links that sign its people in. */
export const openClinicFor = (run: string) => openTestClinic(process.env['DATABASE_MIGRATION_URL'] as string, run);
/** What the Super Admin switches on for one clinic. */
export const modules = (run: string, ...features: string[]) => giveModules(process.env['DATABASE_MIGRATION_URL'] as string, run, ...features);
/** Only the receptionist's. */
export const openClinic = async (run: string) => `/set-password#${(await openClinicFor(run)).receptionist}`;
export const sendReminder = (run: string) => remindNow(process.env['DATABASE_MIGRATION_URL'] as string, run);
/** Somebody finished a visit and comes to pay. */
export const visitToBill = (run: string, name: string) => addVisitToBill(process.env['DATABASE_MIGRATION_URL'] as string, run, name);
/** Enough patients for a list with pages: Listed 001, Listed 002 and so on. */
export const manyPatients = (run: string, count: number) => addPatients(process.env['DATABASE_MIGRATION_URL'] as string, run, count);
/** Somebody comes to the pharmacy with a prescription. */
export const prescriptionToDispense = (run: string, name: string) => addPrescription(process.env['DATABASE_MIGRATION_URL'] as string, run, name);
/** A doctor prescribes something for a patient who is there already. */
export const prescribe = (run: string, name: string) => writePrescription(process.env['DATABASE_MIGRATION_URL'] as string, run, name);
/** Signs a colleague in, in a browser of their own. */
export const joinAs = async (browser: Browser, page: Page, token: string) => {
  const other = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), reducedMotion: 'reduce' })).newPage();
  await other.goto(`/set-password#${token}`);
  await other.getByLabel('New password').fill(PASSWORD);
  await other.getByRole('button', { name: 'Save and sign in' }).click();
  await heading(other, 'Today');
  return other;
};
export const heading = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
export const saved = async (page: Page) => {
  await expect(page.getByText('Saved', { exact: true }).last()).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).last().click();
};

/** The clinic's patient portal, open for two of its services. */
export const openPortal = (run: string, settings: object = {}) => openTestPortal(process.env['DATABASE_MIGRATION_URL'] as string, run, settings);
/** The six digits in the newest code sent to this address, after `before` earlier ones. */
export async function codeMailedTo(email: string, before = 0): Promise<string> {
  let code = '';
  await expect(async () => {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"code"`)}`)).json();
    expect(messages.length).toBeGreaterThan(before);
    const { Text } = await (await fetch(`${MAIL}/api/v1/message/${messages[0].ID}`)).json();
    code = (/\b(\d{3}) (\d{3})\b/.exec(Text) ?? []).slice(1).join('');
    expect(code).toHaveLength(6);
  }).toPass({ timeout: 15_000 });
  return code;
}

/** What the authenticator app shows. */
function codeFor(secret: string): string {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Always runs in CI. On a developer's machine PLATFORM_TWO_STEP may be off. Gives the next code when one is asked for; '' without two-step sign-in. */
export const setUpTwoStep = async (admin: Page) => {
  const setup = admin.getByRole('heading', { name: 'Set up two-step sign-in' });
  await expect(setup.or(admin.getByRole('heading', { level: 1, name: 'Overview' }))).toBeVisible();
  if (!process.env['CI'] && !(await setup.isVisible())) return async () => '';
  await expect(setup).toBeVisible();
  await sound(admin);
  await admin.getByText("Can't scan?").click();
  const secret = await admin.locator('rc-totp-setup code').innerText();
  let last = codeFor(secret);
  await admin.getByLabel('Code').fill(last);
  await admin.getByRole('button', { name: 'Continue' }).click();
  await expect(admin.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveCount(10);
  await sound(admin);
  await admin.getByRole('button', { name: 'I have saved them' }).click();
  // Each code works once: wait for the next one.
  return async () => {
    await expect.poll(() => codeFor(secret), { timeout: 35_000 }).not.toBe(last);
    return (last = codeFor(secret));
  };
};
/** A Super Admin of their own, signed in, and what gives their next code. */
export const newAdmin = async (browser: Browser, page: Page, run: string) => {
  const out = execFileSync('node', ['tools/platform/create-admin.mjs', '--email', `root-${run}@team.rivecore.test`, '--name', 'Rita Root'], { cwd: workspaceRoot, encoding: 'utf8' });
  const admin = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: page.viewportSize(), reducedMotion: 'reduce' })).newPage();
  await admin.goto(new URL(/https?:\S+/.exec(out)?.[0] as string).href.replace(/^https?:\/\/[^/]+/, ''));
  await admin.getByLabel('New password').fill(PASSWORD);
  await admin.getByRole('button', { name: 'Save and sign in' }).click();
  const nextCode = await setUpTwoStep(admin);
  await heading(admin, 'Overview');
  return { admin, nextCode };
};
/** The visit that was booked last is over; its id. */
export const visitDone = (run: string) => finishVisit(process.env['DATABASE_MIGRATION_URL'] as string, run);
