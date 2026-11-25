import { InferenceSource } from 'firebase/ai';
import type { DeadlineState } from '../App';
import { toIcs, type Deadline } from '../deadlines';
import { Icon } from './Icon';

const STATUS_TEXT: Record<Deadline['status'], string> = {
  overdue: 'Overdue',
  urgent: 'Act now',
  soon: 'Soon',
  later: 'Later',
};

const toInputDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function downloadIcs(items: Deadline[]) {
  const url = URL.createObjectURL(new Blob([toIcs(items)], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kiakia-deadlines.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

interface Props {
  state: DeadlineState;
  items: Deadline[];
  received: Date;
  onReceived: (d: Date) => void;
  onFind: () => void;
}

export function Deadlines({ state, items, received, onReceived, onFind }: Props) {
  const usesReceived = state.rules.some((r) => !/\[[A-Z]+_\d+\]/.test(r.from) && r.unit !== 'none');
  return (
    <section className="deadlines" aria-labelledby="deadlines-title">
      <header>
        <h3 id="deadlines-title">
          <Icon name="calendar" /> Deadlines
        </h3>
        {state.state === 'done' && state.source && (
          <span className={`badge ${state.source === InferenceSource.ON_DEVICE ? 'badge-device' : 'badge-cloud'}`}>
            Rules read {state.source === InferenceSource.ON_DEVICE ? 'on this device' : 'in the cloud (redacted)'} ·
            dates worked out on this device
          </span>
        )}
      </header>

      {state.state === 'idle' && (
        <button className="secondary" onClick={onFind}>
          <Icon name="calendar" /> Find deadlines and set reminders
        </button>
      )}
      {state.state === 'loading' && <p className="muted small">Looking for deadlines…</p>}
      {state.state === 'error' && (
        <p className="error small">
          {state.error}{' '}
          <button className="link small" onClick={onFind}>
            Try again
          </button>
        </p>
      )}
      {state.state === 'done' && items.length === 0 && <p className="muted small">No deadlines found in this letter.</p>}

      {items.length > 0 && (
        <>
          <ul className="deadline-list">
            {items.map((d, i) => (
              <li key={i} className={`deadline d-${d.status}`}>
                <div className="when">
                  <span className="status">{STATUS_TEXT[d.status]}</span>
                  <strong>
                    {d.due.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                  </strong>
                  <span className="small">
                    {d.daysLeft < 0
                      ? `${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'} ago`
                      : d.daysLeft === 0
                        ? 'today'
                        : `in ${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'}`}
                  </span>
                </div>
                <div>
                  <p className="action">{d.action}</p>
                  <p className="muted small">{d.how}</p>
                  {d.caveat && <p className="notice small">{d.caveat}</p>}
                </div>
              </li>
            ))}
          </ul>
          <div className="deadline-tools">
            {usesReceived && (
              <label className="field small">
                <span>I received it on</span>
                <input
                  type="date"
                  value={toInputDate(received)}
                  max={toInputDate(new Date())}
                  onChange={(e) => {
                    const [y, m, d] = e.target.value.split('-').map(Number);
                    if (y && m && d) onReceived(new Date(y, m - 1, d));
                  }}
                />
              </label>
            )}
            <button className="secondary" onClick={() => downloadIcs(items)}>
              <Icon name="calendar" /> Add to my calendar
            </button>
          </div>
          <p className="muted small">
            The AI only saw placeholders like [DATE_1]. Kiakia did the date maths on your device. The calendar file is
            made here too, with reminders 3 days and 1 day before.
          </p>
        </>
      )}
    </section>
  );
}
