/**
 * Takes the still pictures of the 3D scenes: node tools/models/make-pictures.mjs [folder for tests]
 * They are what a visitor sees before the 3D has loaded, and all that is shown without WebGL or with reduced motion.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = resolve(import.meta.dirname, '../..'), site = join(root, 'apps/web/public/c/site'), out = process.argv[2] ?? site, only = process.argv[3]?.split(',');
const code = (await build({ stdin: { contents: "export { Stage } from './stage';", resolveDir: join(root, 'apps/web/src/app/portal/site'), loader: 'ts' }, bundle: true, format: 'esm', write: false, target: 'es2022' })).outputFiles[0].text;
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/') return res.setHeader('content-type', 'text/html').end('<canvas></canvas>');
  if (path === '/stage.js') return res.setHeader('content-type', 'text/javascript').end(code);
  try { res.end(readFileSync(join(site, path.replace('/c/site/', '')))); } catch { res.writeHead(404).end(); }
}).listen(0);
await new Promise((r) => server.once('listening', r));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=default', '--ignore-gpu-blocklist'] });
// scene, file, moment in seconds, width, height, how yellow the teeth are
const shots = [['hero', 'hero', 6, 1120, 1000], ['scan', 'scan', 3, 1100, 840], ['tooth', 'tooth', 0, 360, 420], ['open', 'open', 0, 360, 420], ['implant', 'implant', 0, 360, 420], ['pair', 'pair', 0, 420, 420], ['smile', 'smile', 0, 1200, 680], ['smile', 'smile-before', 0, 1200, 680, 1]];
if (only) shots.push(['hero', 'hero-0', 0, 1120, 1000], ['hero', 'hero-2', 2.4, 1120, 1000], ['scan', 'scan-0', 0.5, 1100, 840], ['scan', 'scan-5', 5.5, 1100, 840], ['scan', 'scan-8', 7.9, 1100, 840], ['scan', 'scan-12', 12, 1100, 840]);
const take = async ([scene, file, t, w, h, yellow = 0]) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|Automatic fallback/.test(m.text()) && console.log(file, m.text().slice(0, 600)));
  await page.goto(`http://localhost:${server.address().port}/`);
  const url = await page.evaluate(async ([scene, t, w, h, yellow]) => {
    const canvas = document.querySelector('canvas'); canvas.style.cssText = `width:${w}px;height:${h}px`;
    const { Stage } = await import('/stage.js'), s = new Stage(canvas, scene, '#a5835a');
    await s.load(); s.shade(yellow); s.draw(t); s.draw(t);
    return canvas.toDataURL('image/png');
  }, [scene, t, w, h, yellow]);
  await sharp(Buffer.from(url.split(',')[1], 'base64')).webp({ quality: 70, alphaQuality: 70 }).toFile(join(out, `${file}.webp`));
  await page.close();
};
const todo = shots.filter((s) => !only || only.includes(s[1]) || only[0] === 'all');
for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(take));
await browser.close(); server.close();
