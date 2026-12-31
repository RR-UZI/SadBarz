import { describe, expect, it } from 'vitest';

import { appleNameData, usesApple } from '../../src/lib/appleAuth';

describe('the name Apple shares', () => {
  it('keeps the full name and its parts', () => {
    expect(appleNameData({ givenName: ' Uziel ', familyName: 'Cornejo' })).toEqual({ name: 'Uziel Cornejo', full_name: 'Uziel Cornejo', given_name: 'Uziel', family_name: 'Cornejo' });
  });

  it('works with only a first name, or a nickname', () => {
    expect(appleNameData({ givenName: 'Uzi', familyName: null })).toEqual({ name: 'Uzi', full_name: 'Uzi', given_name: 'Uzi' });
    expect(appleNameData({ nickname: 'Uzi' })?.name).toBe('Uzi');
  });

  it('is nothing when no name was shared (every sign in after the first)', () => {
    expect(appleNameData(null)).toBeNull();
    expect(appleNameData({ givenName: null, familyName: '  ' })).toBeNull();
  });
});

describe('accounts with Apple', () => {
  it('reads the providers Supabase keeps', () => {
    expect(usesApple({ provider: 'apple', providers: ['apple'] })).toBe(true);
    expect(usesApple({ provider: 'email', providers: ['email', 'apple'] })).toBe(true);
    expect(usesApple({ provider: 'google', providers: ['google'] })).toBe(false);
    expect(usesApple(undefined)).toBe(false);
  });
});
