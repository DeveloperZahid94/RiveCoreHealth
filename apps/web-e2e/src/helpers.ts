import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
};
export const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
/** A finished screen: accessible and no wider than the window. */
export const sound = async (page: Page) => {
  await accessible(page);
  await noSideScroll(page);
};
