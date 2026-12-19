import { describe, expect, it } from 'vitest';

import { holdsNullCharacter } from './null-characters';

describe('holdsNullCharacter (security review of Phase 4, L1)', () => {
  it('finds U+0000 in a string, a nested value, an array or a key', () => {
    expect(holdsNullCharacter('a\u0000b')).toBe(true);
    expect(holdsNullCharacter({ note: 'no\u0000ice' })).toBe(true);
    expect(holdsNullCharacter({ decisions: [{ reason: 'x' }, { reason: '\u0000' }] })).toBe(true);
    expect(holdsNullCharacter({ name: { ['en\u0000']: 'Hummus' } })).toBe(true);
    // A parsed query string is a record without Object's prototype.
    const query = Object.create(Object.create(null) as object) as Record<string, string>;
    query.q = 'a\u0000b';
    expect(holdsNullCharacter(query)).toBe(true);
  });

  it('lets everything else through: other control characters, Arabic, numbers, nothing', () => {
    expect(holdsNullCharacter({ note: 'no ice\n\u0007', name: { ar: 'حمص' } })).toBe(false);
    expect(holdsNullCharacter({ quantity: 2, optionIds: [], note: null })).toBe(false);
    expect(holdsNullCharacter(undefined)).toBe(false);
    expect(holdsNullCharacter('')).toBe(false);
  });

  it('leaves buffers to their routes and stops at a depth no request reaches', () => {
    expect(holdsNullCharacter(Buffer.from([0, 1, 2]))).toBe(false);
    let deep: unknown = 'a\u0000';
    for (let level = 0; level < 100; level += 1) deep = [deep];
    expect(holdsNullCharacter(deep)).toBe(false);
  });
});
