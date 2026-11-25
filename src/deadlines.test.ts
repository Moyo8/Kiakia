import { describe, expect, it } from 'vitest';
import { addPeriod, computeDeadlines, parseDate, toIcs } from './deadlines';

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;

describe('parseDate', () => {
  it('reads the formats letters use', () => {
    expect(iso(parseDate('November 3, 2026')!.date)).toBe('2026-11-03');
    expect(iso(parseDate('21 November 2026')!.date)).toBe('2026-11-21');
    expect(iso(parseDate('21st Nov. 2026')!.date)).toBe('2026-11-21');
    expect(iso(parseDate('14/11/2026')!.date)).toBe('2026-11-14');
    expect(iso(parseDate('03/14/1985')!.date)).toBe('1985-03-14');
    expect(iso(parseDate('2026-11-14')!.date)).toBe('2026-11-14');
  });
  it('assumes day-first for ambiguous numbers and says so', () => {
    const p = parseDate('03/04/2026')!;
    expect(iso(p.date)).toBe('2026-04-03');
    expect(p.ambiguous).toBe(true);
    expect(parseDate('31/02/2026')).toBeNull();
  });
});

describe('addPeriod', () => {
  it('handles days, months at month end and working days', () => {
    expect(iso(addPeriod(d(2026, 11, 3), 180, 'days'))).toBe('2027-05-02');
    expect(iso(addPeriod(d(2026, 1, 31), 1, 'months'))).toBe('2026-02-28');
    // Tue 10 Nov 2026 + 3 working days = Fri 13 Nov; Fri + 3 = Wed
    expect(iso(addPeriod(d(2026, 11, 10), 3, 'business_days'))).toBe('2026-11-13');
    expect(iso(addPeriod(d(2026, 11, 13), 3, 'business_days'))).toBe('2026-11-18');
  });
});

describe('computeDeadlines', () => {
  const vault: Record<string, string> = { '[DATE_1]': 'November 3, 2026', '[DATE_2]': '05/12/2026' };
  const resolve = (t: string) => vault[t] ?? t;
  const today = d(2026, 11, 25);

  it('computes from a token the cloud never saw, and from the day received', () => {
    const out = computeDeadlines(
      [
        { action: 'Send the appeal', from: '[DATE_1]', amount: 180, unit: 'days', due: '' },
        { action: 'Pay or move out', from: 'received', amount: 3, unit: 'business_days', due: '' },
        { action: 'Bring the form', from: '', amount: 0, unit: 'none', due: '[DATE_2]' },
      ],
      resolve,
      d(2026, 11, 24),
      today,
    );
    expect(out.map((x) => `${x.action}:${iso(x.due)}:${x.status}`)).toEqual([
      'Pay or move out:2026-11-27:urgent',
      'Bring the form:2026-12-05:soon',
      'Send the appeal:2027-05-02:later',
    ]);
    expect(out[2].how).toContain('180 days after the date on the letter');
  });

  it('builds a calendar file with two reminders per deadline', () => {
    const ics = toIcs(computeDeadlines([{ action: 'Appeal, by letter; signed', from: '[DATE_1]', amount: 1, unit: 'months', due: '' }], resolve, today, today));
    expect(ics).toContain('DTSTART;VALUE=DATE:20261203');
    expect(ics).toContain(String.raw`SUMMARY:Appeal\, by letter\; signed`);
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
  });
});
