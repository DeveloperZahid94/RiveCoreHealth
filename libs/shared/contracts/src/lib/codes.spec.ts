import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { branchInputSchema, FEATURES, PERMISSIONS } from '../index';

const seed = readFileSync(resolve(import.meta.dirname, '../../../../../db/seed/R__10_reference_data.sql'), 'utf8');
const seeded = (table: string) => {
  const block = seed.split(`INSERT INTO ${table} (`)[1].split('ON CONFLICT')[0];
  return [...block.matchAll(/^\s+\('([^']+)'/gm)].map((m) => m[1]).sort();
};

it('has the same permission and module codes as the database', () => {
  expect(seeded('core.permissions')).toEqual([...PERMISSIONS].sort());
  expect(seeded('core.features')).toEqual([...FEATURES].sort());
});

it('strips unknown keys and turns blanks into null (rule A-2)', () => {
  expect(branchInputSchema.parse({ name: ' Main ', timezone: 'UTC', phone: ' ', email: '', tenantId: 'x' })).toEqual({
    name: 'Main', timezone: 'UTC', phone: null, email: null, address: null,
  });
});
