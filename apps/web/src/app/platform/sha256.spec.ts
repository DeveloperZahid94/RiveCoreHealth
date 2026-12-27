import { Blob as NodeBlob } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { sha256 } from './sha256';

it.each([0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 4 * 1024 * 1024 + 77])('agrees with the server for %i bytes', async (size) => {
  const bytes = randomBytes(size);
  expect(await sha256(new NodeBlob([bytes]) as unknown as Blob)).toBe(createHash('sha256').update(bytes).digest('hex'));
});
