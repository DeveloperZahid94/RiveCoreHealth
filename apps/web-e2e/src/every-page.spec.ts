import { expect, test } from '@playwright/test';
import { modules, newClinic, openClinicFor, sound, visitToBill } from './helpers';

/**
 * An owner who treats nobody opens every page there is a link to, at 400% zoom (320 pixels, WCAG 1.4.10).
 * Each page loads without a problem, has its main heading, is accessible and does not scroll sideways.
 */
// In two halves that run side by side. A page is in one of them, wherever the link to it was found.
const inOffice = (path: string) => /^\/(settings|reports|team|expenses|my|help)/.test(path);
for (const office of [false, true]) test(`every page opens for the owner, also at 400% zoom: ${office ? 'the office' : 'patients and stock'}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'The window is made small here; once is enough.');
  test.setTimeout(240_000);
  const run = await newClinic(page, 'multi_branch');
  await openClinicFor(run);
  await visitToBill(run, 'Ada Stone');
  await modules(run, 'expenses', 'attendance', 'payroll');
  await page.setViewportSize({ width: 320, height: 640 });

  const kind = (path: string) => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/[?#].*/, '');
  const seen = new Set<string>(), next = office ? ['/expenses', '/my', '/team', '/reports', '/settings', '/help'] : ['/', '/patients', '/appointments', '/billing', '/pharmacy', '/inventory'];
  for (let path = next.shift(); path; path = next.shift()) {
    if (seen.has(kind(path)) || inOffice(path) !== office) continue;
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
  expect([...seen]).toEqual(expect.arrayContaining(office ? ['/settings/import', '/team/salaries', '/expenses/repeating', '/reports/revenue'] : ['/visits/:id', '/patients/:id/visits', '/billing/invoices']));
});
