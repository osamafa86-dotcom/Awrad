import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

describe('account helpers copy', () => {
  test('the edge copy is byte-identical to the domain source', () => {
    const domain = readFileSync(new URL('../../../packages/domain/src/account.ts', import.meta.url));
    const copy = readFileSync(new URL('./account.ts', import.meta.url));
    expect(
      copy.equals(domain),
      'drifted: copy packages/domain/src/account.ts to supabase/functions/_shared/account.ts',
    ).toBe(true);
  });
});
