import { fromMinor, toMinor } from './money';

interface PickBatch { id: string; quantity: string; state: 'ok' | 'near' | 'expired' }

/**
 * Which batches a quantity comes from, as the database picks them (I-4): earliest expiry first, never an
 * expired one, or only the chosen one. `batches` come in that order. Null when there is not enough.
 */
export function pickBatches<B extends PickBatch>(batches: readonly B[], batchId: string | null, quantity: string): { batch: B; quantity: string }[] | null {
  const picked: { batch: B; quantity: string }[] = [];
  let left = toMinor(quantity);
  for (const batch of batches) {
    if (left <= 0) break;
    if (batch.state === 'expired' || (batchId && batch.id !== batchId)) continue;
    const some = Math.min(left, toMinor(batch.quantity));
    if (some > 0) picked.push({ batch, quantity: fromMinor(some) });
    left -= some;
  }
  return left > 0 ? null : picked;
}
