import { createHash } from 'node:crypto';

/** sha256 от отсортированных id через запятую, hex. От порядка входа не зависит. */
export function bulkFingerprint(ids: readonly string[]): string {
  return createHash('sha256').update([...ids].sort().join(',')).digest('hex');
}
