/**
 * Deadlines, computed on this device.
 *
 * The AI only reads the rule from the (redacted) letter, e.g. "appeal within 180 days of
 * [DATE_1]". Kiakia's code then looks up what [DATE_1] really is in the local vault and
 * does the date maths. The cloud never sees your dates, and the arithmetic is exact.
 */

export type DeadlineUnit = 'days' | 'business_days' | 'weeks' | 'months' | 'none';

/** What the model extracts. Dates appear only as placeholder tokens. */
export interface DeadlineRule {
  action: string;
  /** A date token like "[DATE_1]", or "received" (counts from when you got the letter). */
  from: string;
  amount: number;
  unit: DeadlineUnit;
  /** A token for an exact due date, when the letter states one. */
  due: string;
}

export const DEADLINE_SCHEMA = {
  type: 'object',
  properties: {
    deadlines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          from: { type: 'string' },
          amount: { type: 'integer' },
          unit: { type: 'string', enum: ['days', 'business_days', 'weeks', 'months', 'none'] },
          due: { type: 'string' },
        },
        required: ['action', 'from', 'amount', 'unit', 'due'],
      },
    },
  },
  required: ['deadlines'],
};

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export interface ParsedDate {
  date: Date;
  /** Day and month could be swapped (e.g. 03/04/2026); we assumed day-first. */
  ambiguous: boolean;
}

/** Parse the date formats letters use. Day-first for ambiguous numbers (as in Nigeria and the UK). */
export function parseDate(text: string): ParsedDate | null {
  const t = text.trim().replace(/(\d)(st|nd|rd|th)\b/gi, '$1').replace(/,/g, ' ').replace(/\s+/g, ' ');
  const mk = (y: number, m: number, d: number): Date | null => {
    const dt = new Date(y, m, d);
    return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null;
  };
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const d = mk(+m[1], +m[2] - 1, +m[3]);
    return d && { date: d, ambiguous: false };
  }
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    let [a, b, y] = [+m[1], +m[2], +m[3]];
    if (y < 100) y += 2000;
    if (a > 12 && b <= 12) return wrap(mk(y, b - 1, a), false);
    if (b > 12 && a <= 12) return wrap(mk(y, a - 1, b), false);
    return wrap(mk(y, b - 1, a), a !== b);
  }
  const month = (s: string) => MONTHS.findIndex((n) => n.startsWith(s.toLowerCase().slice(0, 3)));
  m = t.match(/^(\d{1,2}) ([A-Za-z]+)\.? (\d{4})$/);
  if (m && month(m[2]) >= 0) return wrap(mk(+m[3], month(m[2]), +m[1]), false);
  m = t.match(/^([A-Za-z]+)\.? (\d{1,2}) (\d{4})$/);
  if (m && month(m[1]) >= 0) return wrap(mk(+m[3], month(m[1]), +m[2]), false);
  return null;
}
const wrap = (d: Date | null, ambiguous: boolean): ParsedDate | null => (d ? { date: d, ambiguous } : null);

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export function addPeriod(from: Date, amount: number, unit: DeadlineUnit): Date {
  const d = startOfDay(from);
  switch (unit) {
    case 'days':
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + amount);
    case 'weeks':
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * amount);
    case 'months': {
      const target = new Date(d.getFullYear(), d.getMonth() + amount, 1);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
      return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last));
    }
    case 'business_days': {
      let left = amount;
      const out = new Date(d);
      while (left > 0) {
        out.setDate(out.getDate() + 1);
        if (out.getDay() !== 0 && out.getDay() !== 6) left--;
      }
      return out;
    }
    default:
      return d;
  }
}

export interface Deadline {
  action: string;
  due: Date;
  daysLeft: number;
  status: 'overdue' | 'urgent' | 'soon' | 'later';
  /** Plain-language explanation of the calculation. */
  how: string;
  /** Something the user should double-check. */
  caveat?: string;
}

const fmt = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const UNIT_TEXT: Record<DeadlineUnit, string> = {
  days: 'days',
  business_days: 'working days',
  weeks: 'weeks',
  months: 'months',
  none: '',
};

/**
 * Turn extracted rules into real dates using the local vault. `resolve` maps a token like
 * "[DATE_1]" to its real text (vault.rehydrate). `received` is when the user got the letter.
 */
export function computeDeadlines(
  rules: DeadlineRule[],
  resolve: (token: string) => string,
  received: Date,
  today = new Date(),
): Deadline[] {
  const out: Deadline[] = [];
  for (const r of rules) {
    if (!r.action?.trim()) continue;
    let due: Date | null = null;
    let how = '';
    let caveat: string | undefined;

    const exact = r.due && /\[[A-Z]+_\d+\]/.test(r.due) ? parseDate(resolve(r.due)) : null;
    if (exact) {
      due = exact.date;
      how = `The letter gives this date directly.`;
      if (exact.ambiguous) caveat = 'Day and month could be the other way round. Check the letter.';
    } else if (r.unit !== 'none' && r.amount > 0) {
      let anchor: Date | null = null;
      let anchorText = '';
      if (/\[[A-Z]+_\d+\]/.test(r.from)) {
        const p = parseDate(resolve(r.from));
        if (p) {
          anchor = p.date;
          anchorText = `the date on the letter (${fmt(p.date)})`;
          if (p.ambiguous) caveat = 'Day and month in the letter’s date could be the other way round. Check it.';
        }
      }
      if (!anchor) {
        anchor = received;
        anchorText = `the day you received it (${fmt(received)}; change it above if that’s wrong)`;
      }
      due = addPeriod(anchor, r.amount, r.unit);
      const unit = r.amount === 1 ? UNIT_TEXT[r.unit].replace(/s$/, '') : UNIT_TEXT[r.unit];
      how = `${r.amount} ${unit} after ${anchorText}.`;
      if (r.unit === 'business_days')
        how += ' Weekends are skipped. Public holidays aren’t, so this is the earliest, safest date.';
    }
    if (!due) continue;
    const daysLeft = Math.round((startOfDay(due).getTime() - startOfDay(today).getTime()) / DAY);
    out.push({
      action: r.action.trim(),
      due,
      daysLeft,
      status: daysLeft < 0 ? 'overdue' : daysLeft <= 3 ? 'urgent' : daysLeft <= 14 ? 'soon' : 'later',
      how,
      caveat,
    });
  }
  return out.sort((a, b) => a.due.getTime() - b.due.getTime());
}

/** An iCalendar file with reminders 3 days and 1 day before, built on this device. */
export function toIcs(deadlines: Deadline[], now = new Date()): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const ymd = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = deadlines.map((d, i) => {
    const end = new Date(d.due.getFullYear(), d.due.getMonth(), d.due.getDate() + 1);
    return [
      'BEGIN:VEVENT',
      `UID:kiakia-${stamp}-${i}@kiakia.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(d.due)}`,
      `DTEND;VALUE=DATE:${ymd(end)}`,
      `SUMMARY:${esc(d.action)}`,
      `DESCRIPTION:${esc(`${d.how}${d.caveat ? ' ' + d.caveat : ''} Created by Kiakia on your device.`)}`,
      'BEGIN:VALARM',
      'TRIGGER:-P3D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc('In 3 days: ' + d.action)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc('Tomorrow: ' + d.action)}`,
      'END:VALARM',
      'END:VEVENT',
    ].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kiakia//Deadlines//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR', ''].join(
    '\r\n',
  );
}
