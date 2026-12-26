import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

export const PASSWORD = 'copper lantern drift';
const MAIL = process.env['MAIL_URL'] ?? 'http://localhost:8027';
const SHOTS = process.env['SHOTS'];
let shot = 0;

export const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
};
export const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
/** A finished screen: accessible and no wider than the window. With SHOTS=<folder> it also saves a picture to look at. */
export const sound = async (page: Page) => {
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
/** On a phone the navigation is behind the menu button. */
export const openFromMenu = async (page: Page, link: string) => {
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('link', { name: link }).click();
};
