import { expect, test } from '@playwright/test';
import { newClinic, openClinicFor, sound, visitToBill } from './helpers';

/**
 * An owner who treats nobody opens every page there is a link to, at 400% zoom (320 pixels, WCAG 1.4.10).
 * Each page loads without a problem, has its main heading, is accessible and does not scroll sideways.
 */
test('every page opens for the owner, also at 400% zoom', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'The window is made small here; once is enough.');
  test.setTimeout(240_000);
  const run = await newClinic(page, 'multi_branch');
  await openClinicFor(run);
  await visitToBill(run, 'Ada Stone');
  await page.setViewportSize({ width: 320, height: 640 });

  const kind = (path: string) => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/[?#].*/, '');
  const seen = new Set<string>(), next = ['/', '/patients', '/appointments', '/billing', '/pharmacy', '/inventory', '/reports', '/settings', '/help'];
  for (let path = next.shift(); path; path = next.shift()) {
    if (seen.has(kind(path))) continue;
    seen.add(kind(path));
    await test.step(path, async () => {
      await page.goto(path); // as somebody who kept the address
      await expect(page.getByRole('heading', { level: 1 }), path).toHaveCount(1);
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await expect(page.getByText('Try again'), path).toHaveCount(0);
      await expect(page.getByText('Page not found'), path).toHaveCount(0);
      await sound(page);
      seen.add(kind(new URL(page.url()).pathname));
      next.push(...(await page.locator('a[href^="/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href') as string))).filter((to) => !to.startsWith('/c/')));
    });
  }
  expect([...seen]).toEqual(expect.arrayContaining(['/visits/:id', '/patients/:id/visits', '/billing/invoices', '/settings/import']));
});
