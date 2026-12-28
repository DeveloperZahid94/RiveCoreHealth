// Small pictures of the website templates for the settings pages (docs 5.11): real pages, photographed.
//   node tools/models/make-previews.mjs [address of a clinic with a website]      `npm run dev` and `npm run demo` first
// Names: preview-<look>.webp and preview-simple.webp. A new look: add it to SITE_LOOKS, looks.scss and LOOKS below.
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { resolve } from 'node:path';

const LOOKS = ['pearl', 'midnight', 'mint', 'rose'];
const page = process.argv[2] ?? 'http://localhost:4300/c/demo', slug = page.split('/').pop(), out = resolve(import.meta.dirname, '../../apps/web/public/c/site');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=default', '--ignore-gpu-blocklist'] });
for (const name of [...LOOKS, 'simple']) {
  const tab = await browser.newPage({ viewport: { width: 1200, height: 750 } });
  await tab.addInitScript(() => sessionStorage.setItem('rc-3d', 'always'));
  await tab.route(`**/public/clinics/${slug}`, async (route) => {
    const answer = await route.fetch(), clinic = await answer.json();
    clinic.name = 'Your clinic';
    clinic.site = { ...clinic.site, design: name === 'simple' ? 'simple' : 'smile', look: name === 'simple' ? 'pearl' : name };
    if (name === 'simple') clinic.site.texts = {};
    await route.fulfill({ json: clinic });
  });
  await tab.goto(page);
  await tab.getByRole('heading', { level: 1 }).waitFor();
  await tab.waitForTimeout(4500); // the scene opens the tooth
  await sharp(await tab.screenshot()).resize(480).webp({ quality: 78 }).toFile(`${out}/preview-${name}.webp`);
  await tab.close();
}
await browser.close();
