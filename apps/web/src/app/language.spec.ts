import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PERMISSIONS } from '@rivecore/contracts';

/** Every key used in a template or route exists in a language file, and no key is left over. Names of object properties and permissions are not texts. */
it('has a text for every key', () => {
  const root = resolve(import.meta.dirname, '../../../..');
  const read = (pattern: string) => globSync(pattern, { cwd: root }).map((f) => readFileSync(resolve(root, f), 'utf8'));
  const known = [...read('apps/web/src/app/**/en.json'), ...read('libs/web/*/src/en.json')].flatMap((s) => Object.keys(JSON.parse(s)));
  const code = [...read('apps/web/src/app/**/*.{ts,html}'), ...read('libs/web/*/src/lib/**/*.{ts,html}')].join('\n');
  const used = new Set([...code.matchAll(/'((?:app|auth|status|error|staff|portal|platform)\.[\w.]+)'(?!:)/g)].map((m) => m[1]));
  PERMISSIONS.forEach((p) => used.delete(p));
  expect([...used].filter((k) => !known.includes(k))).toEqual([]);
  expect(known.filter((k) => !used.has(k))).toEqual([]);
});
