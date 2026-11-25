import { describe, expect, it } from 'vitest';
import { checkScam } from './scam';
import { SAMPLES } from './samples';

describe('scam check', () => {
  it('flags the fake CBN BVN notice as high risk with the right signs', () => {
    const r = checkScam(SAMPLES.find((s) => s.id === 'bvn')!.text);
    expect(r.level).toBe('high');
    const ids = r.signs.map((s) => s.id);
    for (const id of ['secrets', 'advance-fee', 'threat', 'free-mail', 'personal-account', 'chat-only', 'secrecy', 'short-link'])
      expect(ids, id).toContain(id);
  });

  it('does not cry wolf on the genuine sample letters', () => {
    for (const s of SAMPLES.filter((s) => s.id !== 'bvn')) {
      const r = checkScam(s.text);
      expect(['none', 'low'], `${s.id}: ${r.signs.map((x) => x.id)}`).toContain(r.level);
    }
  });

  it('catches gift cards and crypto on their own', () => {
    expect(checkScam('Pay the release charge with iTunes gift cards today.').level).toBe('high');
    expect(checkScam('Send 0.02 BTC to this wallet address to claim your inheritance').level).toBe('high');
  });

  it('flags a government body using a non-.gov.ng domain', () => {
    const r = checkScam('EFCC notice: verify your case at https://efcc-verify.com/case now.');
    expect(r.signs.map((s) => s.id)).toContain('gov-domain');
    expect(checkScam('See https://www.efcc.gov.ng/report for details from the EFCC.').signs.map((s) => s.id)).not.toContain('gov-domain');
  });
});
