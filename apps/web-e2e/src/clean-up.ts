import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import { removeTestData } from '../../../tools/db/test-data.mjs';

/** After all browsers are done: removes the clinics and people the journeys created. */
export default async () => {
  const env = join(workspaceRoot, '.env');
  if (existsSync(env)) process.loadEnvFile(env);
  await removeTestData(process.env['DATABASE_MIGRATION_URL'] as string);
};
