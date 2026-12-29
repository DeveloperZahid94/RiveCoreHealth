import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { branchInputSchema, FEATURES, MODULES, PERMISSIONS, ROLES, scheduleInputSchema, serviceInputSchema, SITE_SECTIONS, siteSections } from '../index';

const seed = readFileSync(resolve(import.meta.dirname, '../../../../../db/seed/R__10_reference_data.sql'), 'utf8');
const seeded = (table: string) => {
  const block = seed.split(`INSERT INTO ${table} (`)[1].split('ON CONFLICT')[0];
  return [...block.matchAll(/^\s+\('([^']+)'/gm)].map((m) => m[1]).sort();
};

it('has the same permission, role and module codes as the database', () => {
  expect(seeded('core.permissions')).toEqual([...PERMISSIONS].sort());
  expect(seeded('core.roles')).toEqual([...ROLES].sort());
  expect(seeded('core.modules')).toEqual([...MODULES].sort());
  expect(seeded('core.features')).toEqual([...FEATURES].sort());
});

it('keeps the order of a website, and puts new parts where the design has them', () => {
  const ids = (...args: Parameters<typeof siteSections>) => siteSections(...args).map((s) => s.id);
  expect(ids([], [])).toEqual([...SITE_SECTIONS]);
  const saved = [{ id: 'team', on: false }, { id: 'own-a', on: true }, { id: 'treatments', on: true }, { id: 'gone', on: true }, { id: 'team', on: true }];
  expect(siteSections(saved, [{ id: 'own-a' }], ['treatments', 'change', 'team'])).toEqual([{ id: 'team', on: false }, { id: 'own-a', on: true }, { id: 'treatments', on: true }, { id: 'change', on: true }]);
  expect(ids([{ id: 'team', on: true }], [{ id: 'own-b' }], ['treatments', 'team'])).toEqual(['treatments', 'team', 'own-b']);
});

it('strips unknown keys and turns blanks into null (rule A-2)', () => {
  expect(branchInputSchema.parse({ name: ' Main ', timezone: 'UTC', phone: ' ', email: '', tenantId: 'x' })).toEqual({
    name: 'Main', timezone: 'UTC', phone: null, email: null, address: null,
  });
});

it('takes money as text and times in the right order', () => {
  const service = { name: 'Filling', category: 'Restorative', durationMin: 30, price: '80.5', taxRateId: null, portalBookable: false };
  expect(serviceInputSchema.parse(service).price).toBe('80.5');
  expect(serviceInputSchema.parse({ ...service, price: '' }).price).toBeNull();
  for (const price of [80.5, '80.555', '-1', '1e3']) expect(serviceInputSchema.safeParse({ ...service, price }).success).toBe(false);
  const week = (from: string, to: string) => scheduleInputSchema.safeParse({ version: 1, branchId: crypto.randomUUID(), week: [{ weekday: 1, from, to, roomId: null }] });
  expect(week('09:00', '17:00').success).toBe(true);
  expect(week('17:00', '09:00').error?.issues[0].path).toEqual(['week', 0, 'to']);
  expect(week('9:00', '17:00').success).toBe(false);
});
