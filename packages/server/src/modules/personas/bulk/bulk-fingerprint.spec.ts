import { describe, expect, it } from 'bun:test';
import { bulkFingerprint } from './bulk-fingerprint';

describe('bulkFingerprint', () => {
  it('не зависит от порядка входа', () => {
    expect(bulkFingerprint(['b', 'a', 'c'])).toBe(bulkFingerprint(['c', 'b', 'a']));
  });

  it('меняется вместе с составом', () => {
    expect(bulkFingerprint(['a', 'b'])).not.toBe(bulkFingerprint(['a', 'b', 'c']));
  });

  it('sha256 в hex', () => {
    expect(bulkFingerprint([])).toMatch(/^[0-9a-f]{64}$/);
  });
});
