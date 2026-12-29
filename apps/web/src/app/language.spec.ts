import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PERMISSIONS } from '@rivecore/contracts';
import { ACTION_LABEL as CONSOLE } from './platform/labels';
import { ACTION_LABEL as CLINIC } from './staff/activity/actions';

/** Every key used in a template or route exists in a language file, and no key is left over. Names of object properties, permissions and events are not texts. */
it('has a text for every key', () => {
  const root = resolve(import.meta.dirname, '../../../..');
  const read = (pattern: string) => globSync(pattern, { cwd: root }).map((f) => readFileSync(resolve(root, f), 'utf8'));
  const known = [...read('apps/web/src/app/**/en.json'), ...read('libs/web/*/src/en.json')].flatMap((s) => Object.keys(JSON.parse(s)));
  const code = [...read('apps/web/src/app/**/*.{ts,html}'), ...read('libs/web/*/src/lib/**/*.{ts,html}')].join('\n');
  const used = new Set([...code.matchAll(/'((?:app|auth|status|error|staff|portal|platform|site|paper)\.[\w.]+)'(?!:)/g)].map((m) => m[1]));
  [...PERMISSIONS, 'portal.changed'].forEach((p) => used.delete(p)); // the second is an event
  expect([...used].filter((k) => !known.includes(k))).toEqual([]);
  expect(known.filter((k) => !used.has(k))).toEqual([]);
});

/** Angular drops a space that stands alone between two tags: "Ana SilvaMother". Write &ngsp; there. */
it('keeps the space between two pieces of text', () => {
  const root = resolve(import.meta.dirname, '../../../..'), tag = '(?:strong|span|a|b|em|small|time)';
  const lost = new RegExp(`(?:</${tag}>|[^}{]\\}|[^{]\\{) +<${tag}[ >].*`, 'g');
  const found = globSync(['apps/web/src/app/**/*.{ts,html}', 'libs/web/*/src/lib/**/*.{ts,html}'], { cwd: root }).flatMap((f) => [...readFileSync(resolve(root, f), 'utf8').matchAll(lost)].map((m) => `${f}: ${m[0].slice(0, 80)}`));
  expect(found).toEqual([]);
});

/** Every action the database writes to a log has a name for people, in the clinic's log and in the console's. */
it('names every action in the logs', () => {
  const root = resolve(import.meta.dirname, '../../../..');
  const lines = globSync('db/functions/*.sql', { cwd: root }).flatMap((f) => readFileSync(resolve(root, f), 'utf8').split('\n'));
  const codes = (call: RegExp) => [...new Set(lines.filter((l) => call.test(l)).flatMap((l) => [...l.matchAll(/'([a-z_]+\.[a-z_]*[a-z])'/g)].map((m) => m[1])))].sort();
  const clinic = codes(/core\.audit\(|auth\.log\(/), console = codes(/auth\.platform_(log|note)\(/);
  expect([clinic.length > 80, console.length > 15]).toEqual([true, true]);
  expect(clinic.filter((c) => !(c in CLINIC))).toEqual([]);
  // What the console does to one clinic is in that clinic's log too.
  const both = codes(/auth\.platform_log\(.*(p_tenant|p_id|g\.tenant_id|v_id)\)/).filter((c) => /^(clinic|support)\./.test(c));
  expect(both.filter((c) => !(c in CLINIC))).toEqual([]);
  expect(console.filter((c) => !(c in CONSOLE))).toEqual([]);
});
