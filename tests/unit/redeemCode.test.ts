import { beforeEach, describe, expect, it, vi } from 'vitest';

// What the server function redeem_plan_code answers next.
let answer: unknown = null;

vi.mock('../../src/lib/supabase', () => ({
  supabase: { rpc: async () => ({ data: answer, error: null }) },
}));

import { redeemCode } from '../../src/lib/coach';

describe('redeemCode', () => {
  beforeEach(() => {
    answer = null;
  });

  it('passes on how many tries are left after a wrong code', async () => {
    answer = { error: 'not_found', left: 2 };
    expect(await redeemCode('SB-NOPE00')).toMatchObject({ ok: false, error: 'not_found', left: 2 });
  });

  it('passes on the wait after too many wrong codes', async () => {
    answer = { error: 'too_many', minutes: 42 };
    expect(await redeemCode('SB-NOPE00')).toMatchObject({ ok: false, error: 'too_many', minutes: 42 });
  });

  it('treats an unknown error as failed and ignores numbers that are not numbers', async () => {
    answer = { error: 'weird', left: 'x' };
    const res = await redeemCode('SB-NOPE00');
    expect(res).toMatchObject({ ok: false, error: 'failed' });
    expect(res.ok === false && res.left).toBeUndefined();
  });
});
