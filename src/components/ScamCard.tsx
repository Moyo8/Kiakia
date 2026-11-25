import { SCAM_ADVICE, type ScamResult } from '../scam';
import { Icon } from './Icon';

const TITLES = {
  high: 'This looks like a scam',
  medium: 'Be careful: this has warning signs of a scam',
  low: 'One thing to double-check',
} as const;

/** Scam check results. Computed by rules on this device; shown before anything is sent. */
export function ScamCard({ result, compact = false }: { result: ScamResult; compact?: boolean }) {
  if (result.level === 'none') return null;
  const level = result.level;
  return (
    <section className={`scam scam-${level}`} aria-live="polite">
      <h3>
        <Icon name="alert" /> {TITLES[level]}
      </h3>
      {!compact && (
        <ul>
          {result.signs.map((s) => (
            <li key={s.id}>
              {s.label} <q className="evidence">{s.evidence}</q>
            </li>
          ))}
        </ul>
      )}
      {compact && <p className="small">{result.signs.map((s) => s.label.split('.')[0]).join(' · ')}</p>}
      {level !== 'low' && <p className="advice">{SCAM_ADVICE}</p>}
      <p className="muted small">Checked on this device by Kiakia’s rules, before anything was sent.</p>
    </section>
  );
}
